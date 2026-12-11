import test from "node:test";
import assert from "node:assert/strict";
import { aggregateSegmentStats, computeKills, countPossessionsByTeam, countOutcomePossessionsByTeam } from "./segmentStats.js";

test("outcome-based trial ignores empty changes and counts actual shots, turnovers and free throws", () => {
  const actions = [
    { period: 1, clock: "PT12M00S", possession: 1, teamId: 1, actionType: "substitution" },
    { period: 1, clock: "PT11M30S", possession: 2, teamId: 2, actionType: "2pt" },
    { period: 1, clock: "PT11M00S", possession: 1, teamId: 1, actionType: "turnover" },
    { period: 1, clock: "PT10M30S", possession: 2, teamId: 2, actionType: "freethrow" },
  ];
  assert.deepEqual(countOutcomePossessionsByTeam(actions, "all", 2, 1), { homePossessions: 2, awayPossessions: 1 });
});

test("outcome possession count excludes heaves and held balls at a completed period", () => {
  const actions = [
    { period: 3, clock: "PT00M06S", possession: 2, teamId: 2, actionType: "rebound", subType: "defensive" },
    { period: 3, clock: "PT00M00.4S", possession: 2, teamId: 2, actionType: "heave" },
    { period: 3, clock: "PT00M00S", possession: 2, actionType: "period", subType: "end" },
    { period: 4, clock: "PT12M00S", possession: 1, teamId: 1, actionType: "substitution" },
    { period: 4, clock: "PT00M25S", possession: 1, teamId: 1, actionType: "rebound", subType: "defensive" },
    { period: 4, clock: "PT00M00S", possession: 1, actionType: "period", subType: "end" },
  ];
  assert.deepEqual(countOutcomePossessionsByTeam(actions, "all", 1, 2), { homePossessions: 0, awayPossessions: 0 });
  assert.deepEqual(countOutcomePossessionsByTeam(actions.slice(0, -1), "q4", 1, 2), { homePossessions: 0, awayPossessions: 0 });
});

const AWAY = {
  teamId: 1,
  teamTricode: "AWY",
};

const HOME = {
  teamId: 2,
  teamTricode: "HME",
};

test("score resets and misplaced cumulative scores cannot inflate a made shot", () => {
  const actions = [
    { period: 1, clock: "PT12M00S", actionType: "period", subType: "start", scoreHome: "0", scoreAway: "0" },
    { period: 1, clock: "PT11M00S", teamId: 2, actionType: "2pt", shotResult: "Made", scoreHome: "2", scoreAway: "0" },
    { period: 1, clock: "PT10M00S", teamId: 1, actionType: "freethrow", shotResult: "Made", scoreHome: "21", scoreAway: "26" },
    { period: 1, clock: "PT09M00S", teamId: 2, actionType: "3pt", shotResult: "Made", scoreHome: "5", scoreAway: "0" },
    { period: 1, clock: "PT00M00S", actionType: "status", subType: "finalbox", scoreHome: "0", scoreAway: "0" },
    { period: 1, clock: "PT00M00S", actionType: "period", subType: "end", scoreHome: "5", scoreAway: "1" },
  ];
  const result = aggregateSegmentStats({ actions, segment: "all", homeTeam: HOME, awayTeam: AWAY,
    basePlayers: [], minutesData: null, currentPeriod: 1, currentClock: "0:00", isLive: false });
  assert.equal(result.teamTotals[2].points, 5);
  assert.equal(result.teamTotals[1].points, 1);
});

test("explicit charging fouls count as live charges drawn within offensive fouls drawn", () => {
  const actions = [
    { period: 1, clock: "PT11M00S", teamId: 1, actionType: "foul", subType: "offensive", description: "Offensive Charge Foul" },
    { period: 1, clock: "PT10M00S", teamId: 1, actionType: "foul", subType: "offensive", description: "OFF.Foul" },
  ];
  const result = aggregateSegmentStats({ actions, segment: "all", homeTeam: HOME, awayTeam: AWAY,
    basePlayers: [], minutesData: null, currentPeriod: 1, currentClock: "0:00", isLive: true });
  assert.equal(result.teamTotals[2].chargesDrawn, 1);
  assert.equal(result.teamTotals[2].offensiveFoulsDrawn, 2);
});

test("late-numbered corrections retain game chronology for points, possessions and Kills", () => {
  const actions = [
    { period: 1, clock: "11:00", orderNumber: 900, possession: 1, teamId: 1, actionType: "2pt", shotResult: "Made", scoreHome: "0", scoreAway: "2" },
    { period: 1, clock: "10:00", orderNumber: 20, possession: 2, teamId: 2, actionType: "2pt", shotResult: "Made", scoreHome: "2", scoreAway: "2" },
    { period: 1, clock: "9:00", orderNumber: 30, possession: 1, teamId: 1, actionType: "2pt", shotResult: "Made", scoreHome: "2", scoreAway: "4" },
    { period: 2, clock: "11:00", orderNumber: 40, possession: 2, teamId: 2, actionType: "2pt", shotResult: "Made", scoreHome: "4", scoreAway: "4" },
  ];
  const normal = actions.map((a, i) => ({ ...a, orderNumber: i + 1 }));
  const aggregate = input => aggregateSegmentStats({ actions: input, segment: "all", homeTeam: HOME, awayTeam: AWAY,
    basePlayers: [], minutesData: null, currentPeriod: 2, currentClock: "0:00", isLive: false });
  assert.deepEqual(aggregate(actions).teamTotals, aggregate(normal).teamTotals);
  assert.deepEqual(countPossessionsByTeam(actions, "all", 2, 1), countPossessionsByTeam(normal, "all", 2, 1));
  assert.deepEqual(computeKills(actions, "all", 2, 1), computeKills(normal, "all", 2, 1));
  assert.equal(aggregate(actions).teamTotals[1].points, 4);
});

test("same team ending and starting adjacent quarters counts separate possessions; markers do not", () => {
  const actions = [
    { orderNumber: 1, period: 1, possession: HOME.teamId },
    { orderNumber: 2, period: 1, possession: 0 },
    { orderNumber: 3, period: 1, possession: HOME.teamId },
    { orderNumber: 4, period: 2, possession: HOME.teamId },
    { orderNumber: 5, period: 2, possession: AWAY.teamId },
  ];
  assert.deepEqual(countPossessionsByTeam(actions, "all", HOME.teamId, AWAY.teamId), { homePossessions: 2, awayPossessions: 1 });
});

test("qualified free throws count toward second-chance and turnover scoring without double-counting", () => {
  const actions = ["Made", "Missed", "Made"].map((shotResult, index) => ({
    actionNumber: index + 1, orderNumber: index + 1, period: 1, clock: "PT03M00.00S",
    possession: AWAY.teamId, teamId: AWAY.teamId, actionType: "freethrow", shotResult,
    personId: 101, qualifiers: ["fastbreak", "2ndchance", "fromturnover"],
  }));
  const stats = aggregateSegmentStats({ actions, segment: "all", homeTeam: HOME, awayTeam: AWAY,
    basePlayers: [], minutesData: null, currentPeriod: 1, currentClock: "PT03M00.00S", isLive: true }).teamTotals[AWAY.teamId];
  assert.equal(stats.points, 2);
  assert.equal(stats.pointsOffTurnovers, 2);
  assert.equal(stats.secondChancePoints, 2);
  assert.equal(stats.transitionPoints, 0);
});

test("Kill totals normalize team IDs, ignore marker possessions, and treat missed free throws as scoreless", () => {
  const actions = [
    { orderNumber: 1, period: 1, possession: "0", actionType: "period", subType: "start" },
    { orderNumber: 2, period: 1, possession: String(AWAY.teamId), teamId: AWAY.teamId, actionType: "turnover" },
    { orderNumber: 3, period: 1, possession: String(HOME.teamId), teamId: HOME.teamId, actionType: "2pt", shotResult: "Made" },
    { orderNumber: 4, period: 1, possession: String(AWAY.teamId), teamId: AWAY.teamId, actionType: "2pt", shotResult: "Missed" },
    { orderNumber: 5, period: 1, possession: String(HOME.teamId), teamId: HOME.teamId, actionType: "2pt", shotResult: "Made" },
    { orderNumber: 6, period: 1, possession: String(AWAY.teamId), teamId: AWAY.teamId, actionType: "freethrow", shotResult: "Missed" },
    { orderNumber: 7, period: 1, possession: String(HOME.teamId), teamId: HOME.teamId, actionType: "turnover" },
  ];

  assert.deepEqual(computeKills(actions, "all", String(HOME.teamId), String(AWAY.teamId)), {
    homeKills: 1,
    awayKills: 0,
  });
});

test("seven, five, three, five, and three consecutive stops total six Kills", () => {
  const actions = [];
  let order = 0;
  for (const length of [7, 5, 3, 5, 3]) {
    for (let stop = 0; stop < length; stop++) {
      actions.push({ orderNumber: ++order, period: 1, possession: AWAY.teamId, teamId: AWAY.teamId, actionType: "turnover" });
      actions.push({ orderNumber: ++order, period: 1, possession: HOME.teamId, teamId: HOME.teamId, actionType: "2pt", shotResult: "Made" });
    }
    actions.push({ orderNumber: ++order, period: 1, possession: AWAY.teamId, teamId: AWAY.teamId, actionType: "2pt", shotResult: "Made" });
    actions.push({ orderNumber: ++order, period: 1, possession: HOME.teamId, teamId: HOME.teamId, actionType: "2pt", shotResult: "Made" });
  }
  assert.deepEqual(computeKills(actions, "all", HOME.teamId, AWAY.teamId), { homeKills: 6, awayKills: 0 });
});

test("segment rebound totals exclude NBA team and dead-ball rebound rows", () => {
  const aggregated = aggregateSegmentStats({
    gameId: "0012600035",
    actions: [
      { actionNumber: 1, orderNumber: 1, period: 3, teamId: AWAY.teamId, actionType: "rebound", subType: "offensive", personId: 101 },
      { actionNumber: 2, orderNumber: 2, period: 3, teamId: AWAY.teamId, actionType: "rebound", subType: "offensive", personId: null, description: "Wizards Rebound" },
      { actionNumber: 3, orderNumber: 3, period: 3, teamId: AWAY.teamId, actionType: "rebound", subType: "defensive", personId: 102 },
    ],
    segment: "q3",
    minutesData: null,
    homeTeam: HOME,
    awayTeam: AWAY,
    basePlayers: [],
    currentPeriod: 4,
    currentClock: "PT00M00.00S",
    isLive: false,
  });

  assert.equal(aggregated.teamTotals[AWAY.teamId].reboundsTotal, 2);
  assert.equal(aggregated.teamTotals[AWAY.teamId].reboundsOffensive, 1);
});

test("segment box-score fouls include player technicals without changing bonus rules", () => {
  const aggregated = aggregateSegmentStats({
    gameId: "0012600057",
    actions: [
      { actionNumber: 1, orderNumber: 1, period: 1, teamId: AWAY.teamId, actionType: "foul", subType: "technical", personId: 101 },
      { actionNumber: 2, orderNumber: 2, period: 1, teamId: AWAY.teamId, actionType: "foul", subType: "personal", personId: 101 },
    ],
    segment: "q1",
    minutesData: null,
    homeTeam: HOME,
    awayTeam: AWAY,
    basePlayers: [{ personId: 101, foulsPersonal: 2 }],
    currentPeriod: 2,
    currentClock: "PT12M00.00S",
    isLive: false,
  });

  assert.equal(aggregated.teamTotals[AWAY.teamId].foulsPersonal, 2);
  assert.equal(aggregated.playerMap.get(101).foulsPersonal, 2);
});

test("segment box-score fouls exclude technicals omitted from the official PF total", () => {
  const aggregated = aggregateSegmentStats({
    gameId: "0012600018",
    actions: [
      { actionNumber: 1, orderNumber: 1, period: 1, teamId: AWAY.teamId, actionType: "foul", subType: "technical", personId: 101 },
      { actionNumber: 2, orderNumber: 2, period: 1, teamId: AWAY.teamId, actionType: "foul", subType: "personal", personId: 101 },
    ],
    segment: "q1",
    minutesData: null,
    homeTeam: HOME,
    awayTeam: AWAY,
    basePlayers: [{ personId: 101, foulsPersonal: 1 }],
    currentPeriod: 2,
    currentClock: "PT12M00.00S",
    isLive: false,
  });

  assert.equal(aggregated.teamTotals[AWAY.teamId].foulsPersonal, 1);
  assert.equal(aggregated.playerMap.get(101).foulsPersonal, 1);
});

test("transition stats count early-clock possessions once and include free throws", () => {
  const aggregated = aggregateSegmentStats({
    gameId: "0022500001",
    actions: [
      {
        actionNumber: 1,
        orderNumber: 1,
        period: 1,
        clock: "PT11M00.00S",
        possession: AWAY.teamId,
        teamId: AWAY.teamId,
        actionType: "freethrow",
        shotResult: "Made",
        shotClock: 18,
        qualifiers: ["fastbreak"],
        personId: 101,
      },
      {
        actionNumber: 2,
        orderNumber: 2,
        period: 1,
        clock: "PT11M00.00S",
        possession: AWAY.teamId,
        teamId: AWAY.teamId,
        actionType: "freethrow",
        shotResult: "Made",
        shotClock: 18,
        qualifiers: ["fastbreak"],
        personId: 101,
      },
      {
        actionNumber: 3,
        orderNumber: 3,
        period: 1,
        clock: "PT10M45.00S",
        possession: HOME.teamId,
        teamId: HOME.teamId,
        actionType: "3pt",
        shotResult: "Made",
        shotClock: 18,
        qualifiers: ["fastbreak"],
        personId: 202,
      },
      {
        actionNumber: 4,
        orderNumber: 4,
        period: 1,
        clock: "PT10M20.00S",
        possession: AWAY.teamId,
        teamId: AWAY.teamId,
        actionType: "turnover",
        qualifiers: [],
        personId: 102,
      },
    ],
    segment: "all",
    minutesData: null,
    homeTeam: HOME,
    awayTeam: AWAY,
    basePlayers: [],
    currentPeriod: 1,
    currentClock: "PT10M20.00S",
    isLive: false,
  });

  assert.equal(aggregated.teamTotals[AWAY.teamId].transitionPoints, 2);
  assert.equal(aggregated.teamTotals[AWAY.teamId].transitionPossessions, 1);
  assert.equal(aggregated.teamTotals[HOME.teamId].transitionPoints, 3);
  assert.equal(aggregated.teamTotals[HOME.teamId].transitionPossessions, 1);
});

test("summer league segment stats credit made two-point free throws from score deltas", () => {
  const actions = [
    {
      actionNumber: 1,
      orderNumber: 1,
      period: 1,
      clock: "PT09M00.00S",
      teamId: AWAY.teamId,
      teamTricode: AWAY.teamTricode,
      actionType: "freethrow",
      subType: "1for2",
      shotResult: "Made",
      scoreAway: "2",
      scoreHome: "0",
      personId: 101,
    },
    {
      actionNumber: 2,
      orderNumber: 2,
      period: 1,
      clock: "PT00M00.00S",
      actionType: "period",
      scoreAway: "18",
      scoreHome: "27",
    },
    {
      actionNumber: 3,
      orderNumber: 3,
      period: 2,
      clock: "PT09M00.00S",
      teamId: HOME.teamId,
      teamTricode: HOME.teamTricode,
      actionType: "freethrow",
      subType: "1for2",
      shotResult: "Made",
      scoreAway: "18",
      scoreHome: "29",
      personId: 202,
    },
  ];

  const q1 = aggregateSegmentStats({
    gameId: "1522600001",
    actions,
    segment: "q1",
    minutesData: null,
    homeTeam: HOME,
    awayTeam: AWAY,
    basePlayers: [],
    currentPeriod: 4,
    currentClock: "PT00M00.00S",
    isLive: false,
  });
  assert.equal(q1.teamTotals[AWAY.teamId].points, 2);
  assert.equal(q1.playerMap.get(101).points, 2);
  assert.equal(q1.playerMap.get(101).freeThrowsMade, 1);
  assert.equal(q1.playerMap.get(101).freeThrowsAttempted, 1);

  const q2 = aggregateSegmentStats({
    gameId: "1522600001",
    actions,
    segment: "q2",
    minutesData: null,
    homeTeam: HOME,
    awayTeam: AWAY,
    basePlayers: [],
    currentPeriod: 4,
    currentClock: "PT00M00.00S",
    isLive: false,
  });
  assert.equal(q2.teamTotals[HOME.teamId].points, 2);
  assert.equal(q2.playerMap.get(202).points, 2);
});

test("modified free throw fallback credits one, two, and three point makes", () => {
  const aggregated = aggregateSegmentStats({
    gameId: "0022600001",
    actions: [
      {
        actionNumber: 1,
        orderNumber: 1,
        period: 1,
        clock: "PT11M00.00S",
        teamId: AWAY.teamId,
        actionType: "freethrow",
        subType: "1pt",
        shotResult: "Made",
        personId: 101,
      },
      {
        actionNumber: 2,
        orderNumber: 2,
        period: 1,
        clock: "PT10M30.00S",
        teamId: AWAY.teamId,
        actionType: "freethrow",
        description: "Player Free Throw 2PT",
        shotResult: "Made",
        personId: 102,
      },
      {
        actionNumber: 3,
        orderNumber: 3,
        period: 1,
        clock: "PT10M00.00S",
        teamId: HOME.teamId,
        actionType: "freethrow",
        descriptor: "3 point free throw",
        shotResult: "Made",
        personId: 202,
      },
    ],
    segment: "q1",
    minutesData: null,
    homeTeam: HOME,
    awayTeam: AWAY,
    basePlayers: [],
    currentPeriod: 4,
    currentClock: "PT00M00.00S",
    isLive: false,
  });

  assert.equal(aggregated.teamTotals[AWAY.teamId].points, 3);
  assert.equal(aggregated.teamTotals[AWAY.teamId].freeThrowsMade, 2);
  assert.equal(aggregated.teamTotals[HOME.teamId].points, 3);
  assert.equal(aggregated.teamTotals[HOME.teamId].freeThrowsMade, 1);
  assert.equal(aggregated.playerMap.get(101).points, 1);
  assert.equal(aggregated.playerMap.get(102).points, 2);
  assert.equal(aggregated.playerMap.get(202).points, 3);
});

test("summer league lineup timing accepts non-ISO play-by-play clocks", () => {
  const aggregated = aggregateSegmentStats({
    gameId: "1522600001",
    actions: [
      {
        actionNumber: 1,
        orderNumber: 1,
        period: 1,
        clock: "9:00",
        teamId: HOME.teamId,
        actionType: "substitution",
        subType: "out",
        personId: 201,
      },
    ],
    segment: "q1",
    minutesData: {
      periods: [
        {
          period: 1,
          stints: [
            {
              startClock: "10:00",
              endClock: "9:00",
              playersAway: [{ personId: 101 }],
              playersHome: [{ personId: 201 }],
            },
          ],
        },
      ],
    },
    homeTeam: HOME,
    awayTeam: AWAY,
    basePlayers: [],
    currentPeriod: 4,
    currentClock: "PT00M00.00S",
    isLive: false,
  });

  assert.equal(aggregated.playerMap.get(201).minutes, 60);
});

function earlyClockTotals(actions, segment = "all") {
  return aggregateSegmentStats({ actions, segment, homeTeam: HOME, awayTeam: AWAY,
    basePlayers: [], minutesData: null, currentPeriod: 2, currentClock: "0:00", isLive: true }).teamTotals;
}
const event = (clock, team, actionType, extra = {}) => ({
  period: 1, clock, possession: team, teamId: team, actionType, ...extra,
});

test("first-eight-second boundary uses 24 through 16 inclusive, regardless of fastbreak tags", () => {
  const cases = [[24, true], [16.01, true], [16, true], [15.99, false], [14, false], [0, false]];
  for (const [shotClock, included] of cases) {
    const totals = earlyClockTotals([event("10:00", 1, "3pt", { shotClock, shotResult: "Made", qualifiers: ["fastbreak"] })])[1];
    assert.equal(totals.transitionPossessions, included ? 1 : 0, `clock ${shotClock}`);
    assert.equal(totals.transitionPoints, included ? 3 : 0);
  }
  assert.equal(earlyClockTotals([event("10:00", 1, "2pt", { shotClock: "PT00M20S", shotResult: "Made" })])[1].transitionPoints, 2);
});

test("infer the clock after a made basket, turnover/steal and defensive rebound", () => {
  const totals = earlyClockTotals([
    event("12:00", 0, "period", { subType: "start" }),
    event("11:55", 1, "turnover"),
    event("11:55", 2, "steal"),
    event("11:52", 2, "3pt", { shotResult: "Made" }),
    event("11:44", 1, "2pt", { shotResult: "Missed" }),
    event("11:43", 2, "rebound", { subType: "defensive" }),
    event("11:34.9", 2, "2pt", { shotResult: "Made", qualifiers: ["fastbreak"] }),
  ]);
  assert.equal(totals[1].transitionPossessions, 2); // 5-second turnover and 8-second miss
  assert.equal(totals[1].transitionTurnovers, 1);
  assert.equal(totals[2].transitionPossessions, 1);
  assert.equal(totals[2].transitionPoints, 3); // 8.1-second basket excluded
});

test("14-second offensive-rebound reset cannot create another early-clock score", () => {
  const totals = earlyClockTotals([
    event("11:00", 1, "rebound", { subType: "defensive" }),
    event("10:57", 1, "2pt", { shotResult: "Missed" }),
    event("10:56", 1, "rebound", { subType: "offensive" }),
    event("10:54", 1, "2pt", { shotResult: "Made", qualifiers: ["fastbreak", "2ndchance"] }),
  ])[1];
  assert.equal(totals.transitionPossessions, 1);
  assert.equal(totals.transitionPoints, 0);
  assert.equal(totals.secondChancePoints, 2);
});

test("shooting-foul free throws inherit the early clock once, including an and-one", () => {
  const totals = earlyClockTotals([
    event("11:00", 1, "rebound", { subType: "defensive" }),
    event("10:54", 2, "foul", { possession: 1, subType: "shooting" }),
    event("10:54", 1, "freethrow", { subType: "1 of 2", shotResult: "Made" }),
    event("10:54", 1, "freethrow", { subType: "2 of 2", shotResult: "Made" }),
    event("10:49", 2, "2pt", { shotResult: "Made" }),
    event("10:49", 1, "foul", { possession: 2, subType: "shooting" }),
    event("10:49", 2, "freethrow", { subType: "1 of 1", shotResult: "Made" }),
  ]);
  assert.equal(totals[1].transitionPossessions, 1);
  assert.equal(totals[1].transitionPoints, 2);
  assert.equal(totals[2].transitionPossessions, 1);
  assert.equal(totals[2].transitionPoints, 3);
});

test("technical free throws and unknown opening time are not early-clock possessions", () => {
  const totals = earlyClockTotals([
    event("11:00", 1, "2pt", { shotResult: "Made", qualifiers: ["fastbreak"] }),
    event("10:59", 2, "freethrow", { subType: "technical", shotClock: 23, shotResult: "Made" }),
    event("10:40", 2, "2pt", { shotResult: "Missed" }),
  ]);
  assert.equal(totals[1].transitionPossessions, 0);
  assert.equal(totals[2].transitionPossessions, 0);
});

test("defensive non-shooting fouls retain 20 seconds but reset a low clock to 14", () => {
  for (const [foulClock, shotClock, expected] of [["10:56", "10:54", 1], ["10:45", "10:44", 0]]) {
    const totals = earlyClockTotals([
      event("11:00", 1, "rebound", { subType: "defensive" }),
      event(foulClock, 2, "foul", { possession: 1, subType: "personal" }),
      event(shotClock, 1, "2pt", { shotResult: "Made" }),
    ]);
    assert.equal(totals[1].transitionPossessions, expected);
  }
});

test("period and segment boundaries reset the clock even for the same team", () => {
  const actions = [
    event("0:02", 1, "2pt", { shotClock: 20, shotResult: "Missed" }),
    event("0:00", 1, "period", { subType: "end" }),
    { ...event("12:00", 1, "period", { subType: "start" }), period: 2 },
    { ...event("11:52", 1, "2pt", { shotResult: "Made" }), period: 2 },
  ];
  assert.equal(earlyClockTotals(actions)[1].transitionPossessions, 2);
  assert.equal(earlyClockTotals(actions, "q2")[1].transitionPossessions, 1);
});


test("published shot clock works without possession or game-clock fields; invalid clocks do not qualify", () => {
  const totals = earlyClockTotals([
    { period: 1, teamId: 1, actionType: "2pt", shotClock: 16, shotResult: "Made" },
    { period: 1, teamId: 2, actionType: "2pt", shotClock: 25, shotResult: "Made" },
  ]);
  assert.equal(totals[1].transitionPoints, 2);
  assert.equal(totals[2].transitionPossessions, 0);
});
