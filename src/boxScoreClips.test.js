import test from "node:test";
import assert from "node:assert/strict";
import { buildBoxScoreClipIndex, buildTeamStatClipIndex, buildTeamBoxScoreClipIndex, boxScoreClipClock, openBoxScoreClip } from "./boxScoreClips.js";
import { aggregateSegmentStats } from "./segmentStats.js";

const event = (id, clock, actionType, extra = {}) => ({ actionNumber: id, orderNumber: id, period: 1, clock,
  actionType, personId: 1, teamId: 10, possession: 10, timeActual: `2026-12-11T00:01:${String(id).padStart(2, "0")}Z`, ...extra });
const fixture = (actions) => ({ gameId: "0022601218", homeTeam: { teamId: 20 }, awayTeam: { teamId: 10 },
  gameStatus: 3, period: 4, playByPlayActions: actions });

test("player rebounds exclude team rebounds, distinguish offensive boards and respect halves/overtime", () => {
  const g = fixture([
    event(1, "10:00", "rebound", { subType: "offensive" }),
    event(2, "9:00", "rebound", { subType: "defensive" }),
    event(3, "8:00", "rebound", { personId: 0 }),
    event(4, "7:00", "rebound", { personId: 2 }),
    event(5, "6:00", "rebound", { period: 3 }),
    event(6, "4:00", "rebound", { period: 5 }),
  ]);
  assert.equal(buildBoxScoreClipIndex(g).get("1:REB").length, 4);
  assert.equal(buildBoxScoreClipIndex(g).get("1:OREB").length, 1);
  assert.equal(buildBoxScoreClipIndex(g, "first-half").get("1:REB").length, 2);
  assert.equal(buildBoxScoreClipIndex(g, "q4").has("1:REB"), false);
  assert.match(boxScoreClipClock(g.playByPlayActions[5]), /^OT/);
  assert.equal(boxScoreClipClock({ period: 1, clock: "PT01M09.25S" }), "Q1 1:09.25");
});

test("secondary IDs identify assists, steals and blocks without duplicate auxiliary events", () => {
  const g = fixture([
    event(1, "10:00", "3pt", { shotResult: "Made", assistPersonId: 2 }),
    event(2, "10:00", "assist", { personId: 2 }),
    event(3, "9:00", "turnover", { stealPersonId: 2 }),
    event(4, "9:00", "steal", { personId: 2, teamId: 20 }),
    event(5, "8:00", "2pt", { shotResult: "Missed", blockPersonId: 2 }),
    event(6, "8:00", "block", { personId: 2, teamId: 20 }),
  ]);
  const index = buildBoxScoreClipIndex(g);
  for (const stat of ["AST", "STL", "BLK"]) assert.equal(index.get(`2:${stat}`).length, 1);
  assert.equal(index.has("1:AST"), false);
  assert.equal(index.get("1:PTS").reduce((s, e) => s + e.points, 0), 3);
});

test("all shooting attempts are available, with made/missed filters and canonical rim zones", () => {
  const g = fixture([
    event(1, "10:00", "2pt", { shotResult: "Made", shotDistance: 4 }),
    event(2, "9:00", "2pt", { shotResult: "Missed", shotDistance: 5 }),
    event(3, "8:00", "2pt", { shotResult: "Missed" }),
    event(4, "7:00", "3pt", { shotResult: "Missed" }),
    event(5, "6:00", "freethrow", { shotResult: "Made" }),
  ]);
  const index = buildBoxScoreClipIndex(g);
  assert.equal(index.get("1:FG").length, 4);
  assert.equal(index.get("1:RIM").length, 1);
  assert.equal(index.get("1:MID").length, 1);
  assert.equal(index.get("1:FG").filter(e => e.category === "made").length, 1);
  assert.equal(index.get("1:FT").length, 1);
});

test("missing clip timing stays unavailable, and events stay in game chronology", () => {
  const g = fixture([event(1, "9:00", "rebound", { orderNumber: 1, timeActual: null }), event(2, "11:00", "rebound", { orderNumber: 999 })]);
  const entries = buildBoxScoreClipIndex(g).get("1:REB");
  assert.equal(entries[0].action.actionNumber, 2);
  assert.equal(entries[1].url, null);
});

const teamGame = () => fixture([
  event(1, "11:00", "rebound", { subType: "defensive" }),
  event(2, "10:55", "2pt", { shotResult: "Made", shotDistance: 3, description: "Driving Layup", qualifiers: ["pointsinthepaint", "fromturnover"] }),
  event(3, "10:50", "turnover", { teamId: 20, possession: 20 }),
  event(4, "10:50", "steal"),
  event(5, "10:45", "2pt", { shotResult: "Missed", description: "Cutting Layup", shotDistance: 3 }),
  event(6, "10:44", "rebound", { subType: "offensive" }),
  event(7, "10:42", "3pt", { shotResult: "Made", qualifiers: ["2ndchance", "fromturnover"] }),
  event(8, "10:42", "freethrow", { shotResult: "Made", subType: "1 of 1", qualifiers: ["2ndchance", "fromturnover"] }),
  event(9, "10:00", "foul", { subType: "offensive", teamId: 20, possession: 20, personId: 2 }),
]);
test("team play lists reconcile with existing driving/cutting/C&S/Dynamite and scoring calculations", () => {
  const g = teamGame();
  const index = buildTeamStatClipIndex(g);
  const totals = aggregateSegmentStats({ actions: g.playByPlayActions, segment: "all", homeTeam: g.homeTeam, awayTeam: g.awayTeam, basePlayers: [], minutesData: null, isLive: false }).teamTotals[10];
  for (const [stat, field] of [["driving", "drivingFGAttempted"], ["cutting", "cuttingFGAttempted"], ["catchShoot", "catchAndShoot3FGAttempted"], ["dynamite", "secondChance3FGAttempted"], ["offFouls", "offensiveFoulsDrawn"]]) {
    assert.equal(index.get(`10:${stat}`).length, totals[field], stat);
  }
  for (const stat of ["transitionPoints", "secondChancePoints", "pointsOffTurnovers", "paintPoints"]) {
    assert.equal(index.get(`10:${stat}`).reduce((s, e) => s + e.points, 0), totals[stat], stat);
  }
  assert.equal(index.get("10:forcedTurnovers").length, totals.steals + totals.offensiveFoulsDrawn);
  assert.equal(index.get("20:transitionTurnovers").length, 1);
  assert.equal(index.get("10:transitionPoints").some(e => e.action.actionNumber === 7), false); // 14-second reset
  assert.equal(buildTeamStatClipIndex(g, "q2").size, 0);
});

test("recording team clip events does not change aggregate statistics", () => {
  const g = teamGame();
  const args = { actions: g.playByPlayActions, segment: "all", homeTeam: g.homeTeam, awayTeam: g.awayTeam, basePlayers: [], minutesData: null, isLive: false };
  const events = [];
  assert.deepEqual(aggregateSegmentStats({ ...args, onStatEvent: e => events.push(e) }), aggregateSegmentStats(args));
  assert.ok(events.length > 0);
});

test("clip selection uses one named NBA tab and reopens after closure", async () => {
  let opens = 0;
  const windows = [];
  const browser = { open: (destination, name) => {
    assert.equal(name, "nba-dashboard-box-score-video");
    let w = windows.at(-1);
    if (!w || w.closed) { opens++; w = { closed: false, opener: {}, location: {}, focus() {}, close() { this.closed = true; } }; windows.push(w); }
    w.location.href = destination;
    return w;
  } };
  const url = "https://clips.nba.com/?gameNo=0022601218&inTime=19000000";
  assert.equal(await openBoxScoreClip(url, browser), true);
  assert.equal(await openBoxScoreClip(url + "&next=1", browser), true);
  assert.equal(opens, 1);
  assert.match(windows[0].location.href, /next=1/);
  windows[0].closed = true;
  assert.equal(await openBoxScoreClip(url, browser), true);
  assert.equal(opens, 2);
  windows[1].closed = true;
  assert.equal(await openBoxScoreClip(url, { open: () => null }), false);
  assert.equal(await openBoxScoreClip("https://example.com", browser), false);
  assert.equal(await openBoxScoreClip("not a url", browser), false);
});


test("team box-score totals combine teammates chronologically, without opponents or duplicate source events", () => {
  const g = fixture([
    event(1, "10:00", "rebound", { subType: "defensive" }),
    event(2, "11:00", "rebound", { personId: 2, subType: "offensive" }),
    event(3, "9:00", "rebound", { personId: 3, teamId: 20 }),
    event(4, "8:00", "rebound", { personId: 0 }),
    event(5, "7:00", "3pt", { shotResult: "Made", assistPersonId: 2 }),
    event(6, "6:00", "rebound", { personId: 2, period: 2 }),
  ]);
  g.boxScore = { away: { players: [{ personId: 1, firstName: "Alex", familyName: "Guard" }, { personId: 2, firstName: "Big", familyName: "Center" }] }, home: { players: [{ personId: 3 }] } };
  const index = buildTeamBoxScoreClipIndex(g);
  assert.deepEqual(index.get("10:REB").map(e => e.action.actionNumber), [2, 1, 6]);
  assert.equal(index.get("10:OREB").length, 1);
  assert.equal(index.get("20:REB").length, 1);
  assert.match(index.get("10:REB")[0].detail, /Big Center/);
  assert.equal(index.get("10:AST").length, 1);
  assert.equal(index.get("10:PTS").reduce((s, e) => s + e.points, 0), 3);
  assert.equal(buildTeamBoxScoreClipIndex(g, "q1").get("10:REB").length, 2);
});
