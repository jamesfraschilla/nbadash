import { nbaGameDate } from '../_shared/nbaGame.js';
const count = value => Number.isInteger(value) && value >= 0;
const minutes = value => {
  const text = String(value ?? '');
  const iso = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(text);
  if (iso) return Number(iso[1] || 0) * 60 + Number(iso[2] || 0) + Number(iso[3] || 0) / 60;
  const clock = /^(\d+):(\d{2}(?:\.\d+)?)$/.exec(text);
  return clock ? Number(clock[1]) + Number(clock[2]) / 60 : text === '' ? 0 : NaN;
};
const dateFor = game => { const date = nbaGameDate(game); return /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? `${date.slice(5, 7)}/${date.slice(8)}/${date.slice(0, 4)}` : null; };
function rows(payload, name, game) {
  const p = payload?.parameters, date = dateFor(game);
  if (!date || p?.DateFrom !== date || p?.DateTo !== date || p?.SeasonYear !== game.seasonYear
      || p?.SeasonType !== game.seasonType || p?.LeagueID !== '00' || p?.PerMode !== 'Totals') return null;
  const result = payload.resultSets?.filter(r => r.name === name);
  if (result?.length !== 1 || !Array.isArray(result[0].headers) || !Array.isArray(result[0].rowSet)
      || new Set(result[0].headers).size !== result[0].headers.length) return null;
  return result[0].rowSet.map(row => Object.fromEntries(result[0].headers.map((key, i) => [key, row[i]])));
}

// The game-specific hustle box can remain a partial upload even after final.
// Independently published daily NBA rollups are usable only when their scope,
// participant minutes, player identities and complete player/team sums agree.
export function normalizeDailyHustle(game, playerPayload, teamPayload) {
  const players = rows(playerPayload, 'HustleStatsPlayer', game), teams = rows(teamPayload, 'HustleStatsTeam', game);
  if (!players || !teams || Number(game.gameStatus) !== 3 || game.segmentDataQuality) return null;
  const result = {};
  for (const side of ['home', 'away']) {
    const teamId = String(game[`${side}Team`]?.teamId), official = game.boxScore?.[side];
    if (String(official?.teamId) !== teamId) continue;
    const ownTeams = teams.filter(r => String(r.TEAM_ID) === teamId);
    if (ownTeams.length !== 1) continue;
    const team = ownTeams[0], own = players.filter(r => String(r.TEAM_ID) === teamId);
    // One NBA game has 48 minutes (+5 per OT). Reject partial game coverage and
    // same-day multi-game aggregates instead of silently treating them as a game.
    const duration = minutes(official.totals?.minutes) / 5;
    if (!Number.isFinite(duration) || duration <= 0 || Math.abs(team.MIN - duration) > 0.01
        || !count(team.DEFLECTIONS) || !count(team.CONTESTED_SHOTS) || team.CONTESTED_SHOTS <= 0 || !own.length) continue;
    const base = new Map((official.players || []).map(p => [String(p.personId), p]));
    const values = {}; let valid = true, deflections = 0, contested = 0;
    for (const p of own) {
      const id = String(p.PLAYER_ID), b = base.get(id), played = minutes(b?.minutes);
      if (!b || Object.hasOwn(values, id) || p.G !== 1 || !Number.isFinite(p.MIN) || !Number.isFinite(played)
          || Math.abs(p.MIN - played) > 0.51 || !count(p.DEFLECTIONS) || !count(p.CONTESTED_SHOTS)) { valid = false; break; }
      values[id] = p.DEFLECTIONS; deflections += p.DEFLECTIONS; contested += p.CONTESTED_SHOTS;
    }
    const missing = [...base].filter(([id, p]) => minutes(p.minutes) > 0 && !Object.hasOwn(values, id));
    // Daily tables can omit a zero-point participant with no hustle events.
    // Keep that player's value absent for the explicit XML/omission policy;
    // the independently published full-duration team total remains verified.
    if (valid && missing.every(([, p]) => p.points === 0)
        && deflections === team.DEFLECTIONS && contested === team.CONTESTED_SHOTS) {
      result[side] = { players: values, deflections, source: 'nba-league-hustle', date: nbaGameDate(game),
        ...(missing.length ? { missingPlayerIds: missing.map(([id]) => id) } : {}) };
    }
  }
  return Object.keys(result).length ? result : null;
}

export async function fetchDailyHustle(game, fetcher = fetch) {
  const date = dateFor(game);
  if (!date || !/^00\d{8}$/.test(String(game.gameId)) || Number(game.gameStatus) !== 3
      || !/^\d{4}-\d{2}$/.test(game.seasonYear || '') || !['Regular Season', 'Playoffs'].includes(game.seasonType)) return null;
  const load = async endpoint => {
    try {
      const url = new URL('https://stats.nba.com/stats/' + endpoint);
      url.search = new URLSearchParams({ LeagueID: '00', Season: game.seasonYear, SeasonType: game.seasonType,
        DateFrom: date, DateTo: date, PerMode: 'Totals', TeamID: '0', OpponentTeamID: '0', Month: '0', PORound: '0',
        PaceAdjust: 'N', College: '', Conference: '', Country: '', Division: '', DraftPick: '', DraftYear: '', Height: '',
        Location: '', Outcome: '', PlayerExperience: '', PlayerPosition: '', SeasonSegment: '', VsConference: '', VsDivision: '', Weight: '' });
      const response = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.nba.com/',
        Origin: 'https://www.nba.com', 'x-nba-stats-origin': 'stats', 'x-nba-stats-token': 'true' }, signal: AbortSignal.timeout(4000), redirect: 'error' });
      return response.ok ? await response.json() : null;
    } catch { return null; }
  };
  const [players, teams] = await Promise.all([load('leaguehustlestatsplayer'), load('leaguehustlestatsteam')]);
  return normalizeDailyHustle(game, players, teams);
}
