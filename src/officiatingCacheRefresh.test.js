import test from "node:test";
import assert from "node:assert/strict";
import { OFFICIATING_CACHE_ORDER, refreshOfficiatingCaches } from "../scripts/lib/officiating-cache-refresh.mjs";

test("a timed-out category cache cannot strand the team or referee challenge summaries", async () => {
  const visited = [];
  const result = await refreshOfficiatingCaches(async (cache) => {
    visited.push(cache);
    if (cache === "nba_official_call_category_rollups_cache") throw Error("statement timeout");
  });
  assert.deepEqual(visited, OFFICIATING_CACHE_ORDER);
  assert.ok(result.refreshed.includes("nba_team_profiles_cache"));
  assert.ok(result.refreshed.includes("nba_official_profiles_cache"));
  assert.ok(result.refreshed.includes("nba_team_official_net_call_rollups_cache"));
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].error, "statement timeout");
});
test("challenge ledger refresh precedes every dependent summary and requests stay serial", async () => {
  let active = 0;
  const result = await refreshOfficiatingCaches(async () => {
    active++;
    assert.equal(active, 1);
    await Promise.resolve();
    active--;
  });
  assert.equal(result.refreshed[0], "nba_authoritative_coach_challenge_events_cache");
  assert.equal(result.refreshed.length, 7);
  assert.deepEqual(result.failures, []);
});
