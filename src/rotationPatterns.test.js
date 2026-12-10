import test from "node:test";
import assert from "node:assert/strict";
import { aggregateSubPatterns, teamLineupStints, readRotationPreferences, rotationPreferenceKey } from "./rotationPatterns.js";
const players = (...ids) => ids.map(personId => ({ personId, nameI: `Player ${personId}` }));
function feed() {
  return { homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 }, periods: [{ period: 1, stints: [
    { startClock: "12:00", endClock: "11:30", playersHome: players(1,2,3,4,5), playersAway: players(11,12,13,14,15), plusMinus: 2 },
    { startClock: "11:30", endClock: "11:00", playersHome: players(1,2,3,4,5), playersAway: players(16,12,13,14,15), plusMinus: -1 },
    { startClock: "11:00", endClock: "10:30", playersHome: players(6,2,3,4,5), playersAway: players(16,12,13,14,15), plusMinus: 3 },
  ] }] };
}
test("merges unchanged team lineups, preserves substitution times and uses team-relative +/-", () => {
  const data = feed(), original = structuredClone(data);
  const home = teamLineupStints(data, 1), away = teamLineupStints(data, 2);
  assert.equal(home.length, 2); assert.equal(home[0].plusMinus, 1); assert.equal(home[0].end, 660);
  assert.equal(away.length, 2); assert.equal(away[1].plusMinus, -2);
  assert.deepEqual(teamLineupStints(data, 99), []); assert.deepEqual(data, original);
});
test("aggregates exact partial-minute occupancy and cumulative +/- across selected games", () => {
  const chart = aggregateSubPatterns([feed(), feed()], 1);
  assert.equal(chart.games, 2);
  assert.equal(chart.rows[0].cells.get("1"), 120);
  assert.equal(chart.rows[1].cells.get("6"), 60);
  assert.equal(chart.players.find(p => p.personId === 1).plusMinus, 2);
  assert.equal(chart.players.find(p => p.personId === 6).plusMinus, 6);
  assert.equal(chart.players.find(p => p.personId === 2).plusMinus, 8);
});
test("overtime denominator excludes games without that overtime; invalid intervals are excluded", () => {
  const data = feed();
  data.periods.push({ period: 5, stints: [{ startClock: "5:00", endClock: "4:00", playersHome: players(1,2,3,4,5), plusMinus: 1 }] });
  data.periods[0].stints.push({ startClock: "bad", endClock: "0:00", playersHome: players(1,2,3,4,5) });
  const chart = aggregateSubPatterns([data, feed()], 1);
  assert.equal(chart.rows.find(row => row.period === 5).games, 1);
  assert.equal(chart.rows.find(row => row.period === 5).cells.get("1"), 60);
});
test("user preferences are isolated from game identity and tolerate missing or malformed data", () => {
  assert.notEqual(rotationPreferenceKey("a"), rotationPreferenceKey("b"));
  assert.deepEqual(readRotationPreferences('{"depth":true}'), { depth: true, restrictions: false });
  assert.deepEqual(readRotationPreferences("invalid"), { depth: false, restrictions: false });
});
