// The modern NBA PBP omits foul locations. NBA's legacy Stats Events feed
// supplies basket-relative LocationX/Y in tenths of a foot, joined by event ID.
const number = v => v != null && String(v).trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
const clockSeconds = value => {
  const m = /^(?:PT)?(\d+)(?::|M)([\d.]+)S?$/.exec(String(value || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export function normalizeNbaShotProfileFouls(game, rows) {
  if (!Array.isArray(rows)) return [];
  const actions = new Map((game.playByPlayActions || []).map(a => [String(a.actionNumber), a]));
  const rosters = new Map(['home', 'away'].flatMap(side => (game.boxScore?.[side]?.players || [])
    .map(p => [String(p.personId), String(game[`${side}Team`]?.teamId)])));
  const unique = new Map(), conflicts = new Set();
  for (const r of rows) {
    const a = actions.get(String(r.Event_Num));
    if (String(r.Game_id) !== String(game.gameId) || !a || a.actionType !== 'foul' || a.descriptor !== 'shooting'
        || Number(r.Msg_type) !== 6 || Number(r.Action_Type) !== 2
        || Number(r.Period) !== Number(a.period) || String(r.Person_id) !== String(a.personId)
        || String(r.Team_id) !== String(a.teamId) || String(r.Person_id2) !== String(a.foulDrawnPersonId)) continue;
    const offense = rosters.get(String(a.foulDrawnPersonId));
    if (!offense || offense === String(a.teamId) || offense !== String(a.possession)) continue;
    const modernClock = clockSeconds(a.clock), legacyClock = clockSeconds(r.Game_clock);
    if (modernClock == null || legacyClock == null || Math.abs(modernClock - legacyClock) > 1) continue;
    const x = number(r.LocationX), y = number(r.LocationY);
    // (0,-80) is the legacy unset location, also present on period markers.
    if (x == null || y == null || Math.abs(x) > 250 || y < -53 || y > 900 || (x === 0 && y === -80)) continue;
    const record = { gameId: String(game.gameId), actionNum: Number(a.actionNumber), period: Number(a.period),
      teamId: Number(offense), shooterId: Number(a.foulDrawnPersonId),
      LOC_X: x, LOC_Y: y, shotDistance: Math.hypot(x, y) / 10, source: 'nba-stats-events' };
    const id = String(a.actionNumber);
    if (unique.has(id) && JSON.stringify(unique.get(id)) !== JSON.stringify(record)) conflicts.add(id);
    unique.set(id, record);
  }
  return [...unique].filter(([id]) => !conflicts.has(id)).map(([, record]) => record);
}

const cache = new Map();
export async function fetchNbaShotProfileFouls(game, apiKey, fetcher = fetch) {
  if (!apiKey || !/^\d{10}$/.test(String(game?.gameId || '')) || ![2, 3].includes(Number(game.gameStatus))) return null;
  const cacheKey = String(game.gameId), cached = cache.get(cacheKey);
  const ttl = Number(game.gameStatus) === 3 ? 300000 : 15000;
  try {
    let rows;
    if (cached && Date.now() - cached.at < ttl) rows = cached.rows;
    else {
      const url = new URL('https://api.nba.com/v0/api/stats/events');
      url.searchParams.set('gameId', cacheKey);
      const response = await fetcher(url, { headers: { 'X-NBA-Api-Key': apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(3000), redirect: 'error' });
      if (!response.ok) return null;
      rows = await response.json();
      if (!Array.isArray(rows) || rows.length > 10000 || rows.some(r => String(r.Game_id) !== cacheKey)) return null;
      if (cache.size >= 100) cache.clear();
      cache.set(cacheKey, { rows, at: Date.now() });
    }
    return { gameId: cacheKey, source: 'nba-stats-events', events: normalizeNbaShotProfileFouls(game, rows) };
  } catch { return null; }
}
