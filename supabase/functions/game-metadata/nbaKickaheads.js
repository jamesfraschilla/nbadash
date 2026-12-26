import { KICKAHEAD_VERSION, validateKickaheadReport } from '../_shared/kickaheads.js';
import { fetchLiveKickaheads } from './liveKickaheads.js';

// Prefer verified coaching kickaheads from NBA raw passes. Retain the original
// provider count when custom tracking evidence is not yet available.
const count = value => Number.isInteger(value) && value >= 0;
export function normalizeNbaKickaheads(game, totalsPayload, eventsPayload) {
  if (!Array.isArray(totalsPayload?.teams)) return null;
  const rows = eventsPayload?.players;
  const eventsComplete = Array.isArray(rows) && rows.length < 5000 && eventsPayload?.meta?.rowsReturned === rows.length;
  const teams = {};
  for (const side of ['home', 'away']) {
    const id = String(game[`${side}Team`]?.teamId);
    const matches = totalsPayload.teams.filter(r => String(r.gameId) === String(game.gameId) && String(r.teamId) === id);
    if (matches.length !== 1) continue;
    const stats = matches[0].stats;
    if (!count(stats?.PASS_PITCH_AHEAD) || !count(stats?.PASS) || stats.PASS <= 0 || stats.PASS_PITCH_AHEAD > stats.PASS) continue;
    const total = stats.PASS_PITCH_AHEAD;
    let periods = null;
    if (eventsComplete) {
      const own = rows.filter(r => String(r.gameId) === String(game.gameId) && String(r.teamId) === id);
      const valid = own.every(r => Number.isInteger(r.period) && r.period >= 1 && r.period <= Number(game.period || 4)
        && r.stats?.PASS_PITCH_AHEAD === 1);
      if (valid && own.length === total) {
        periods = {};
        for (let period = 1; period <= Number(game.period || 4); period++) periods[period] = own.filter(r => r.period === period).length;
      }
    }
    teams[id] = { total, periods };
  }
  return Object.keys(teams).length ? { gameId: String(game.gameId), source: 'nba-querytool-pitch-ahead', teams } : null;
}

export async function fetchNbaKickaheads(game, apiKey, fetcher = fetch, cache = {}) {
  if (!apiKey || !/^00\d{8}$/.test(String(game?.gameId || '')) || ![2, 3].includes(Number(game.gameStatus))
      || !['Regular Season', 'Playoffs'].includes(game.seasonType) || !/^\d{4}-\d{2}$/.test(game.seasonYear || '')) return null;
  if (Number(game.gameStatus) === 2) return fetchLiveKickaheads(game, apiKey, fetcher);
  if (cache.url && cache.key) {
    try {
      const url = new URL('/rest/v1/nba_kickaheads', cache.url);
      url.search = new URLSearchParams({ game_id: 'eq.' + game.gameId, source_version: 'eq.' + KICKAHEAD_VERSION, select: 'report', limit: '1' });
      const response = await fetcher(url, { headers: { apikey: cache.key, Authorization: 'Bearer ' + cache.key },
        signal: AbortSignal.timeout(1200), redirect: 'error' });
      const report = response.ok ? (await response.json())?.[0]?.report : null;
      if (validateKickaheadReport(game, report)) return report;
    } catch { /* Preserve the official NBA fallback while custom evidence arrives. */ }
  }
  // Bridge the buzzer-to-archive interval using the same live prefix. Verified
  // final evidence above always takes precedence; old games never open a stream.
  const tip = Date.parse(game.gameTimeUTC || '');
  if (Number.isFinite(tip) && Date.now() >= tip && Date.now() - tip < 6 * 3600000) {
    const live = await fetchLiveKickaheads(game, apiKey, fetcher);
    if (live) return live;
  }
  const common = { LeagueId: '00', SeasonYear: game.seasonYear, SeasonType: game.seasonType, Grouping: 'None', GameId: game.gameId };
  const load = async (path, params) => {
    try {
      const url = new URL('https://api.nba.com/v0/api/querytool/' + path);
      url.search = new URLSearchParams({ ...common, ...params });
      const r = await fetcher(url, { headers: { 'X-NBA-Api-Key': apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(3000), redirect: 'error' });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };
  const [totals, events] = await Promise.all([
    load('game/team', { Measures: 'TWH_PASS_PITCH_AHEAD,TWH_PASS' }),
    load('event/player', { Events: 'PASS_PITCH_AHEAD', TeamGrouping: 'Y', SumScope: 'Event', PerMode: 'Totals', MaxRowsReturned: '5000' }),
  ]);
  return normalizeNbaKickaheads(game, totals, events);
}
