export const HUSTLE_REPORT_VERSION = 1;
const count = n => Number.isInteger(n) && n >= 0;
export function hustleSnapshot(game) {
  return JSON.stringify({ gameId: String(game.gameId), status: Number(game.gameStatus), period: game.period,
    teams: ['home', 'away'].map(side => ({ id: String(game[`${side}Team`]?.teamId), points: game.boxScore?.[side]?.totals?.points,
      players: (game.boxScore?.[side]?.players || []).map(p => [p.personId, p.minutes, p.points]).sort((a, b) => a[0] - b[0]) })) });
}
function evidenceMatches(game, hustle, events) {
  if (Number(game.gameStatus) !== 3 || game.segmentDataQuality || !Array.isArray(events)
      || new Set(events.map(e => e.id)).size !== events.length) return false;
  const all = new Map(['home', 'away'].flatMap(side => (game.boxScore?.[side]?.players || []).map(p => [String(p.personId), String(game[`${side}Team`]?.teamId)])));
  if (events.some(e => e.actionType !== 'deflection' || !Number.isInteger(e.period) || e.period < 1 || e.period > game.period
      || !Number.isFinite(e.seconds) || e.seconds < 0 || e.seconds > (e.period > 4 ? 300 : 720)
      || all.get(String(e.personId)) !== String(e.teamId))) return false;
  for (const side of ['home', 'away']) {
    const teamId = String(game[`${side}Team`]?.teamId), team = hustle?.[side];
    if (!count(team?.deflections) || !team.players || !['nba-league-hustle', 'nba-hustle-box'].includes(team.source)) return false;
    const own = events.filter(e => String(e.teamId) === teamId);
    if (own.length !== team.deflections || Object.values(team.players).reduce((sum, n) => sum + (count(n) ? n : NaN), 0) !== team.deflections) return false;
    for (const [id, n] of Object.entries(team.players)) if (all.get(id) !== teamId || !count(n) || own.filter(e => String(e.personId) === id).length !== n) return false;
    if (own.some(e => !Object.hasOwn(team.players, String(e.personId)))) return false;
  }
  return true;
}
export function createHustleReport(game, hustle, events) {
  const normalized = Object.fromEntries(['home', 'away'].map(side => [side, hustle?.[side] && { ...hustle[side], source: hustle[side].source || 'nba-hustle-box' }]));
  if (!evidenceMatches(game, normalized, events)) return null;
  return { gameId: String(game.gameId), version: HUSTLE_REPORT_VERSION, source: 'nba-postgame-hustle',
    checkedAt: new Date().toISOString(), snapshot: hustleSnapshot(game), hustle: normalized, events };
}
export function validateHustleReport(game, report) {
  return Boolean(report && report.gameId === String(game.gameId) && report.version === HUSTLE_REPORT_VERSION
    && report.source === 'nba-postgame-hustle' && Number.isFinite(Date.parse(report.checkedAt))
    && report.snapshot === hustleSnapshot(game) && evidenceMatches(game, report.hustle, report.events));
}
export async function fetchHustleReport(game, url, key, fetcher = fetch) {
  if (!url || !key) return null;
  try {
    const target = new URL('/rest/v1/nba_hustle_reports', url);
    target.search = new URLSearchParams({ game_id: 'eq.' + game.gameId, source_version: 'eq.' + HUSTLE_REPORT_VERSION, select: 'report', limit: '1' });
    const r = await fetcher(target, { headers: { apikey: key, Authorization: 'Bearer ' + key, 'Accept-Profile': 'public' }, signal: AbortSignal.timeout(1200), redirect: 'error' });
    const report = r.ok ? (await r.json())?.[0]?.report : null;
    return validateHustleReport(game, report) ? report : null;
  } catch { return null; }
}
