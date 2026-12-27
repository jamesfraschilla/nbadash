import { fetchDailyHustle } from './nbaHustleDaily.js';
import { fetchHustleReport } from './nbaHustleCache.js';
const count = value => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const zeroMinutes = value => /^(?:0+:)*0+(?:\.0+)?$/.test(String(value || '0')) || /^PT(?:0+H)?(?:0+M)?(?:0+(?:\.0+)?S)?$/.test(String(value));

// Optional, published postgame hustle counts. A missing feed is not zero.
async function fetchNbaHustleBox(game, fetcher = fetch) {
  if (!/^00\d{8}$/.test(game?.gameId || '') || Number(game.gameStatus) !== 3 || game.segmentDataQuality) return null;
  try {
    const response = await fetcher(new URL(`https://stats.nba.com/stats/boxscorehustlev2?GameID=${game.gameId}`), {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.nba.com/', Origin: 'https://www.nba.com', 'x-nba-stats-origin': 'stats', 'x-nba-stats-token': 'true' },
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const box = (await response.json())?.boxScoreHustle;
    if (String(box?.gameId) !== game.gameId) return null;
    const result = {};
    for (const side of ['home', 'away']) {
      const team = box[`${side}Team`], official = game.boxScore?.[side];
      const id = String(game[`${side}Team`]?.teamId);
      if (!/^[1-9]\d*$/.test(id) || String(team?.teamId) !== id || String(box[`${side}TeamId`]) !== id || String(official?.teamId) !== id
          || !count(team.statistics?.deflections) || !count(team.statistics?.points)
          || !count(team.statistics?.contestedShots) || team.statistics.contestedShots <= 0 || !Array.isArray(team.players)) continue;
      const base = new Map((official.players || []).map(p => [String(p.personId), p]));
      const players = {};
      let sum = 0, points = 0, contested = 0, valid = team.players.length > 0;
      for (const player of team.players) {
        const key = String(player.personId), stats = player.statistics;
        if (!base.has(key) || Object.hasOwn(players, key) || !count(stats?.deflections) || !count(stats?.points) || !count(stats?.contestedShots)
            || stats.points !== base.get(key).points) { valid = false; break; }
        players[key] = stats.deflections;
        sum += stats.deflections; points += stats.points; contested += stats.contestedShots;
      }
      const missing = [...base].filter(([key, p]) => !Object.hasOwn(players, key) && !(zeroMinutes(p.minutes) && p.points === 0));
      const missingPoints = missing.reduce((n, [, p]) => n + (count(p.points) ? p.points : NaN), 0);
      // A published row can be valid while a newly added participant is absent.
      // Retain verified individuals; a complete team total still requires every
      // participant. Require the omitted players to explain the entire score gap.
      if (valid && sum === team.statistics.deflections && points === team.statistics.points && contested === team.statistics.contestedShots
          && points + missingPoints === official.totals?.points) {
        result[side] = { players, ...(missing.length ? { complete: false, missingPlayerIds: missing.map(([id]) => id) } : { deflections: sum }) };
      }
    }
    return Object.keys(result).length ? result : null;
  } catch { return null; }
}
/** @returns {Promise<Record<string, any> | null>} */
export async function fetchNbaHustle(game, fetcher = fetch, cache = {}) {
  if (!/^00\d{8}$/.test(game?.gameId || '') || Number(game.gameStatus) !== 3 || game.segmentDataQuality) return null;
  const saved = await fetchHustleReport(game, cache.url, cache.key, fetcher);
  if (saved && cache.force !== true && Date.now() - Date.parse(saved.checkedAt) < 3 * 3600000) return saved.hustle;
  const [box, daily] = await Promise.all([fetchNbaHustleBox(game, fetcher), fetchDailyHustle(game, fetcher)]);
  const result = { ...box, ...saved?.hustle, ...daily };
  return Object.keys(result).length ? result : null;
}
export function applyNbaHustle(game, hustle) {
  if (!hustle) return game;
  const boxScore = { ...game.boxScore }, teamStats = { ...game.teamStats };
  for (const side of ['home', 'away']) {
    if (!hustle[side] || !boxScore[side]) continue;
    const { players, deflections } = hustle[side];
    boxScore[side] = { ...boxScore[side], totals: { ...boxScore[side].totals, ...(count(deflections) ? { deflections } : {}) }, players: boxScore[side].players.map(p => count(players[String(p.personId)]) ? { ...p, deflections: players[String(p.personId)] } : p) };
    if (count(deflections)) teamStats[side] = { ...teamStats[side], advancedStats: { ...teamStats[side]?.advancedStats, deflections } };
  }
  return { ...game, boxScore, teamStats, nbaHustle: { gameId: game.gameId,
    sources: Object.fromEntries(['home', 'away'].filter(side => hustle[side]).map(side => [side, hustle[side].source || 'nba-hustle-box'])) } };
}
