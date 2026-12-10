import { clockSeconds } from "./minutesExplorer.js";

export const rotationPreferenceKey = (userId) => `rotations:user-sections:v1:${userId || "guest"}`;
export function readRotationPreferences(value) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return { restrictions: Boolean(parsed?.restrictions), depth: Boolean(parsed?.depth) };
  } catch { return { restrictions: false, depth: false }; }
}
const playerId = (player) => String(player.personId);
const signature = (players) => players.map(playerId).sort().join(",");
export function teamLineupStints(data, teamId) {
  const side = String(data?.homeTeam?.teamId) === String(teamId) ? "Home"
    : String(data?.awayTeam?.teamId) === String(teamId) ? "Away" : null;
  if (!side) return [];
  const rows = [];
  for (const period of [...(data?.periods || [])].sort((a, b) => a.period - b.period)) {
    for (const stint of period.stints || []) {
      const start = clockSeconds(stint.startClock), end = clockSeconds(stint.endClock);
      const players = stint[`players${side}`] || [];
      if (start == null || end == null || start <= end || players.length !== 5 || new Set(players.map(playerId)).size !== 5) continue;
      const plusMinus = Number.isFinite(stint.plusMinus) ? stint.plusMinus * (side === "Home" ? 1 : -1) : null;
      const previous = rows.at(-1);
      if (previous?.period === period.period && previous.end === start && signature(previous.players) === signature(players)) {
        previous.end = end;
        previous.endClock = stint.endClock;
        previous.plusMinus = previous.plusMinus == null || plusMinus == null ? null : previous.plusMinus + plusMinus;
      } else rows.push({ period: period.period, start, end, startClock: stint.startClock, endClock: stint.endClock, players, plusMinus });
    }
  }
  return rows;
}

// Occupancy uses exact overlap with each minute, so partial minutes and overtime
// remain comparable. Plus/minus uses complete source stints, never prorated scores.
export function aggregateSubPatterns(datasets, teamId, regulationMinutes = 12) {
  const players = new Map(), buckets = new Map();
  const valid = datasets.map(data => teamLineupStints(data, teamId)).filter(rows => rows.length);
  const maxPeriod = Math.max(4, ...valid.flatMap(rows => rows.map(row => Number(row.period))));
  const rows = [];
  for (let period = 1; period <= maxPeriod; period++) {
    const minutes = period <= 4 ? regulationMinutes : 5;
    const games = valid.filter(stints => stints.some(stint => Number(stint.period) === period)).length;
    for (let minute = minutes; minute > 0; minute--) {
      const row = { period, minute, games, cells: new Map() };
      rows.push(row); buckets.set(`${period}:${minute}`, row);
    }
  }
  for (const stints of valid) for (const stint of stints) {
    for (const player of stint.players) {
      const key = playerId(player);
      if (!players.has(key)) players.set(key, { ...player, seconds: 0, plusMinus: 0 });
      const summary = players.get(key);
      summary.seconds += stint.start - stint.end;
      summary.plusMinus = summary.plusMinus == null || stint.plusMinus == null ? null : summary.plusMinus + stint.plusMinus;
      for (let minute = Math.ceil(stint.start / 60); minute > Math.floor(stint.end / 60); minute--) {
        const overlap = Math.max(0, Math.min(stint.start, minute * 60) - Math.max(stint.end, (minute - 1) * 60));
        const row = buckets.get(`${stint.period}:${minute}`);
        if (row) row.cells.set(key, (row.cells.get(key) || 0) + overlap);
      }
    }
  }
  return { rows, games: valid.length, players: [...players.values()].sort((a, b) => b.seconds - a.seconds || playerId(a).localeCompare(playerId(b))) };
}
