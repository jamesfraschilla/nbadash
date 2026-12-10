import test from "node:test";
import assert from "node:assert/strict";
import { createPreferenceSync } from "./rotationPreferenceSync.js";
import { mergeSeasonSchedules, createRefreshingScheduleLoader } from "./scheduleFreshness.js";
import { orderActualLineup, actualStintGeometry } from "./actualLineupLayout.js";
import { createRequestLimiter } from "./minutesArchive.js";
import { loadArchivedMinutes, validArchivedMinutes } from "../supabase/functions/_shared/minutesArchive.js";
import { fetchOfficialNbaSchedule } from "../supabase/functions/_shared/nbaSchedule.js";
const game = (gameId, date = "2026-12-10", status = 1) => ({ gameId, gameDate: date, gameStatus: status, homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 } });
const fixture = () => ({ gameId: "0022601208", gameStatus: 3, homeTeam: { teamId: 1610612764 }, awayTeam: { teamId: 1610612752 },
  periods: [{ period: 1, stints: [{ plusMinus: 2, playersHome: [1,2,3,4,5].map(personId => ({ personId })), playersAway: [6,7,8,9,10].map(personId => ({ personId })) }] }] });

test("published schedules replace TBD assignments and retain verified results", () => {
  const previous = [game("cup"), { ...game("final", "2026-12-06", 3), homeTeam: { teamId: 1, score: 100 } }];
  const merged = mergeSeasonSchedules(previous, [{ ...game("cup", "2026-12-11"), awayTeam: { teamId: 3 } }, game("new"), game("final", "2026-12-06")]);
  assert.equal(merged.length, 3); assert.equal(merged.find(g => g.gameId === "cup").awayTeam.teamId, 3);
  assert.equal(merged.find(g => g.gameId === "cup").gameDate, "2026-12-11"); assert.equal(merged.find(g => g.gameId === "final").homeTeam.score, 100);
});
test("in-memory schedules expire, requests deduplicate, and failures preserve existing fixtures", async () => {
  let now = 0, calls = 0;
  const load = createRefreshingScheduleLoader({ now: () => now, ttl: 100, load: async () => { calls++; if (calls === 3) throw new Error("offline"); return [game(String(calls))]; } });
  await Promise.all([load("season"), load("season")]); assert.equal(calls, 1);
  now = 101; assert.equal((await load("season")).length, 2);
  now = 202; assert.equal((await load("season")).length, 2); assert.equal(calls, 3);
});
test("blocked CDN falls back to verified keyed NBA schedule and preserves season identity", async () => {
  const requests = [];
  const payload = await fetchOfficialNbaSchedule("2026-27", "server-secret", async (url, options) => {
    requests.push([String(url), options.headers]);
    return String(url).includes("cdn.nba") ? new Response("blocked", { status: 403 }) : Response.json({ leagueSchedule: { seasonYear: "2026-27", gameDates: [{ games: [{ gameId: "0022601218" }] }] } });
  });
  assert.equal(payload.leagueSchedule.gameDates[0].games[0].gameId, "0022601218");
  assert.equal(requests[0][1]["X-NBA-Api-Key"], undefined); assert.equal(requests[1][1]["X-NBA-Api-Key"], "server-secret");
  await assert.rejects(fetchOfficialNbaSchedule("2026-27", "key", async () => Response.json({ leagueSchedule: { seasonYear: "2025-26", gameDates: [] } })), /mismatch/);
});
test("actual lineup ordering follows scripted IDs and uses guard-to-center positions when no script matches", () => {
  const actual = [{ personId: 5, position: "C" }, { personId: 3, position: "SF" }, { personId: 1, position: "PG" }, { personId: 4, position: "PF" }, { personId: 2, position: "SG" }];
  assert.deepEqual(orderActualLineup(actual).map(p => p.personId), [1,2,3,4,5]);
  const scriptedPlayers = actual.map(p => ({ ...p, name: `P${p.personId}`, display: `Alias${p.personId}` }));
  assert.deepEqual(orderActualLineup(actual, { scriptedPlayers, scriptedRow: ["Alias2", "Alias1", "Alias3", "Alias4", "Alias5"] }).map(p => p.personId), [2,1,3,4,5]);
  assert.equal(actualStintGeometry({ start: 360, end: 300 }, 12).top, 50);
  assert.ok(Math.abs(actualStintGeometry({ start: 360, end: 300 }, 12).height - 100/12) < 1e-10);
  assert.deepEqual(actualStintGeometry({ start: 150, end: 0 }, 5), { top: 50, height: 50 });
});
test("history request concurrency is globally bounded and failures release slots", async () => {
  const limit = createRequestLimiter(4); let active = 0, peak = 0;
  const outcomes = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => limit(async () => {
    peak = Math.max(peak, ++active); await new Promise(resolve => setTimeout(resolve, 1)); active--; if (i === 2) throw new Error("unavailable"); return i;
  })));
  assert.equal(peak, 4); assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 19);
});
test("shared archive refreshes stale games, preserves verified data on source failure, and rejects wrong game/team", async () => {
  const data = fixture(); assert.equal(validArchivedMinutes(data, data.gameId), true);
  assert.equal(validArchivedMinutes(data, "0022601218"), false);
  const bad = structuredClone(data); bad.homeTeam.teamId = bad.awayTeam.teamId; assert.equal(validArchivedMinutes(bad, data.gameId), false);
  const cached = { payload: data, game_date: "2026-12-06", checked_at: "2026-12-06T00:00:00Z" };
  let writes = 0;
  const store = { read: async () => cached, write: async () => { writes++; return true; } };
  const now = () => Date.parse("2026-12-10T12:00:00Z");
  const stale = await loadArchivedMinutes(data.gameId, { store, now, load: async () => { throw new Error("offline"); } });
  assert.equal(stale._archive.stale, true); assert.equal(writes, 0);
  const refreshed = await loadArchivedMinutes(data.gameId, { store, now, load: async () => ({ minutes: data, game: data }) });
  assert.equal(refreshed._archive.persisted, true); assert.equal(writes, 1);
});
function preferences(overrides = {}) {
  let local = null, op = 0;
  return createPreferenceSync({ userId: "a", read: () => local, write: value => { local = value; }, uuid: () => String(++op), load: async () => [],
    save: async (user, section, action) => ({ collapsed: action.collapsed, revision: action.baseRevision + 1 }), ...overrides });
}
test("failed preference saves stay queued and retry after connectivity returns", async () => {
  let offline = true, calls = 0;
  const prefs = preferences({ save: async (user, section, action) => { calls++; if (offline) throw new Error("offline"); return { collapsed: action.collapsed, revision: 1 }; } });
  prefs.toggle("depth"); await prefs.sync(); assert.equal(prefs.getSnapshot().depth, true); assert.match(prefs.getSnapshot().error, /retry/);
  offline = false; await prefs.sync(); assert.equal(calls, 2); assert.equal(prefs.getSnapshot().depth, true); assert.equal(prefs.getSnapshot().error, "");
});
test("same-field conflicts preserve the newer server value; other fields sync independently", async () => {
  const prefs = preferences({ save: async (user, section) => section === "depth" ? { collapsed: false, revision: 4, conflict: true } : { collapsed: true, revision: 2, conflict: false } });
  prefs.toggle("depth"); prefs.toggle("restrictions"); await prefs.sync();
  assert.equal(prefs.getSnapshot().depth, false); assert.equal(prefs.getSnapshot().restrictions, true); assert.match(prefs.getSnapshot().error, /another device/);
});
test("newer clicks during a save are rebased and not lost", async () => {
  let finish; let calls = 0;
  const prefs = preferences({ save: async (user, section, action) => {
    if (++calls === 1) await new Promise(resolve => { finish = resolve; });
    return { collapsed: action.collapsed, revision: action.baseRevision + 1 };
  } });
  prefs.toggle("depth"); await new Promise(resolve => setTimeout(resolve, 0));
  prefs.toggle("depth"); finish(); await prefs.sync(); assert.equal(calls, 2); assert.equal(prefs.getSnapshot().depth, false);
});

test("archive REST requests explicitly select public without depending on the API default schema", async () => {
  const { createMinutesArchiveStore } = await import("../supabase/functions/_shared/minutesArchive.js");
  const requests = [];
  const store = createMinutesArchiveStore("https://fixture.supabase.co", "service-secret", async (url, options) => {
    requests.push(options);
    return options.method === "POST" ? new Response(null, { status: 204 }) : Response.json([]);
  });
  await store.read("0022601208");
  await store.write(fixture(), { gameId: "0022601208", gameDate: "2026-12-06" });
  assert.equal(requests[0].headers["Accept-Profile"], "public");
  assert.equal(requests[1].headers["Content-Profile"], "public");
});

test("successful minimal archive insert responses can be 201 with an empty body", async () => {
  const { createMinutesArchiveStore } = await import("../supabase/functions/_shared/minutesArchive.js");
  const store = createMinutesArchiveStore("https://fixture.supabase.co", "service-secret", async () => new Response(null, { status: 201 }));
  assert.equal(await store.write(fixture(), { gameId: "0022601208", gameDate: "2026-12-06" }), true);
});
