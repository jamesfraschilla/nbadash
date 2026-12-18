import { classifyShotZone } from "../supabase/functions/_shared/shotZone.ts";

const finite = (v) => v != null && String(v).trim() !== "" && Number.isFinite(Number(v));
const count = (v) => Number.isFinite(v) && v >= 0 ? v : 0;

// Count opportunities, not free throws. And-ones already have an official FGA.
// Supplemental locations must join the exact NBA foul, period, shooter and team.
export function rimShootingFouls({ gameId, actions = [], teamId, locations = [] }) {
  const byId = new Map(locations.filter(r => String(r.gameId) === String(gameId))
    .map(r => [String(r.actionNum), r]));
  let rim = 0, unlocated = 0;
  const seen = new Set();
  for (const a of actions) {
    if (a.actionType !== "foul" || a.descriptor !== "shooting" || seen.has(String(a.actionNumber))) continue;
    seen.add(String(a.actionNumber));
    if (String(a.possession) !== String(teamId) || String(a.teamId) === String(teamId)) continue;
    const qualifiers = a.qualifiers || [];
    if (!qualifiers.includes("2freethrow")) continue;
    const row = byId.get(String(a.actionNumber));
    const validRow = row && Number(row.period) === Number(a.period)
      && String(row.shooterId) === String(a.foulDrawnPersonId) && String(row.teamId) === String(teamId)
      && finite(row.shotDistance) && Number(row.shotDistance) >= 0;
    const located = finite(a.shotDistance) && Number(a.shotDistance) >= 0 ? a : validRow ? row : null;
    if (!located) { unlocated++; continue; }
    if (classifyShotZone({ ...located, actionType: "2pt" }) === "rim") rim++;
  }
  return { rim, unlocated };
}

// Round the exclusive buckets together so the displayed percentages sum to
// exactly 100.0%, including distributions such as equal thirds.
function roundedDistribution(values) {
  const total = values.reduce((sum, n) => sum + n, 0);
  if (!total) return values.map(() => 0);
  const exact = values.map(n => n / total * 1000);
  const units = exact.map(Math.floor);
  const order = exact.map((n, i) => ({ i, remainder: n - units[i] })).sort((a, b) => b.remainder - a.remainder);
  for (let i = 0, remaining = 1000 - units.reduce((sum, n) => sum + n, 0); i < remaining; i++) units[order[i].i]++;
  return units.map(n => n / 10);
}

export function shotProfileMetrics(totals = {}, creating = {}, fouls = { rim: 0, unlocated: 0 }) {
  const rimAttempts = count(totals.rimFieldGoalsAttempted), midAttempts = count(totals.midFieldGoalsAttempted);
  const threeAttempts = count(totals.threePointersAttempted), sf = count(fouls.rim);
  const denominator = rimAttempts + midAttempts + threeAttempts + sf;
  const rates = roundedDistribution([rimAttempts + sf, midAttempts, threeAttempts]);
  const pair = (m, a) => `${count(m)}/${count(a)}`;
  const sfLabel = fouls.unlocated ? (sf ? `≥${sf} SF` : "SF unavailable") : `${sf} SF`;
  const rimDetail = `${pair(totals.rimFieldGoalsMade, rimAttempts)} (${sfLabel})`;
  const csMade = count(creating.catchAndShoot3FGMade), csAttempts = count(creating.catchAndShoot3FGAttempted);
  const efficiency = (m, a) => a ? count(m) / a * 100 : 0;
  return {
    rates: [...rates, denominator ? csAttempts / denominator * 100 : 0],
    efficiency: [efficiency(totals.rimFieldGoalsMade, rimAttempts), efficiency(totals.midFieldGoalsMade, midAttempts),
      efficiency(totals.threePointersMade, threeAttempts), efficiency(csMade, csAttempts)],
    details: [rimDetail, pair(totals.midFieldGoalsMade, midAttempts), pair(totals.threePointersMade, threeAttempts), pair(csMade, csAttempts)],
    denominator, unlocated: count(fouls.unlocated),
  };
}

export function shotProfileRows(away, home) {
  const format = v => `${v.toFixed(1)}%`;
  const rows = (labels, key) => labels.map((label, i) => ({ label, awayValue: away[key][i], homeValue: home[key][i],
    awayDetail: away.details[i], homeDetail: home.details[i], format }));
  return {
    profile: rows(["Rim Rate", "Mid Rate", "3P Rate", "C&S 3P Rate"], "rates"),
    efficiency: rows(["Rim FG%", "Mid FG%", "3P FG%", "C&S 3P Rate"], "efficiency"),
  };
}
