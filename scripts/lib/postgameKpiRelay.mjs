import { hustleSnapshot } from '../../supabase/functions/game-metadata/nbaHustleCache.js';
// Reuse our authenticated NBA adapter when a hosted worker cannot reach public
// Stats. Force an upstream recheck; never relay XML or manually entered values.
export async function relayPostgameKpis(game, root, key, fetcher = fetch) {
  try {
    const r = await fetcher(root.replace(/\/$/, '') + '/functions/v1/game-metadata', { method: 'POST',
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ primaryGameId: String(game.gameId), refreshNbaKpis: true }), redirect: 'error', signal: AbortSignal.timeout(45000) });
    const remote = r.ok ? (await r.json())?.game : null;
    if (!remote || remote.feedAvailability?.source !== 'nba-api' || hustleSnapshot(remote) !== hustleSnapshot(game)) return null;
    const hustle = {}, assists = {};
    for (const side of ['home', 'away']) {
      const box = remote.boxScore?.[side], source = remote.nbaHustle?.sources?.[side];
      if (['nba-league-hustle', 'nba-hustle-box'].includes(source) && Number.isInteger(box?.totals?.deflections)) hustle[side] = {
        deflections: box.totals.deflections, source, players: Object.fromEntries((box.players || [])
          .filter(p => Number.isInteger(p.deflections) && p.deflections >= 0).map(p => [String(p.personId), p.deflections])),
      };
      const eligible = (box?.players || []).filter(p => p.minutes && !/^PT0M0+(?:\.0+)?S$/.test(p.minutes));
      if (eligible.length && eligible.every(p => Number.isInteger(p.secondaryAssists) && p.secondaryAssists >= 0)) assists[side] =
        Object.fromEntries(box.players.filter(p => Number.isInteger(p.secondaryAssists) && p.secondaryAssists >= 0).map(p => [String(p.personId), p.secondaryAssists]));
    }
    return { hustle, assists };
  } catch { return null; }
}
