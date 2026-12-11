import { assertEquals } from "jsr:@std/assert";
import { addNbaQueryPlayerRatings } from "./nbaQueryTool.js";

const game = {
  gameId: "0022600297", gameStatus: 3, seasonType: "Regular Season", seasonYear: "2026-27",
  homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 },
  boxScore: {
    home: { totals: { points: 91 }, players: [{ personId: 13, offensiveRating: 90 }] },
    away: { totals: { points: 116 }, players: [{ personId: 24, offensiveRating: 110 }] },
  },
};
const row = {
  gameId: game.gameId, teamId: 1, playerId: 13, teamScore: "91", opponentScore: "116",
  stats: { TM_POSS: 33, OPP_POSS: 31, OFF_RATING: 103, DEF_RATING: 103.2 },
};

Deno.test("Query Tool ratings use each player's offensive and defensive possession counts", async () => {
  const result = await addNbaQueryPlayerRatings(game, "key", (url: URL) => {
    assertEquals(url.pathname, "/v0/api/querytool/game/player");
    assertEquals(url.searchParams.get("TeamGrouping"), "Y");
    return Promise.resolve(Response.json({ players: [row, { ...row, teamId: 2, playerId: 24 }] }));
  });
  assertEquals(result.boxScore.home.players[0], {
    personId: 13, offensiveRating: 103, defensiveRating: 103.2, offensivePossessions: 33, defensivePossessions: 31,
  });
  assertEquals(result.boxScore.away.players, game.boxScore.away.players);
});

Deno.test("live games and zero-filled or duplicate Query Tool rows preserve the box rating", async () => {
  const live = { ...game, gameStatus: 2 };
  assertEquals(await addNbaQueryPlayerRatings(live, "key", () => { throw new Error("Unexpected request"); }), live);
  for (const players of [[{ ...row, stats: { ...row.stats, OPP_POSS: 0 } }], [row, row], []]) {
    const result = await addNbaQueryPlayerRatings(game, "key", () => Promise.resolve(Response.json({ players })));
    assertEquals(result.boxScore, game.boxScore);
  }
});

Deno.test("SP uses potential assists minus matching NBA assists independently of rating availability", async () => {
  const input = structuredClone(game);
  Object.assign(input.boxScore.home.players[0], { assists: 12 });
  const result = await addNbaQueryPlayerRatings(input, "key", (url: URL) => {
    assertEquals(url.searchParams.get("Measures")?.includes("TWH_PASS_POTENTIAL_AST"), true);
    return Promise.resolve(Response.json({ players: [{ ...row, stats: { AST: 12, PASS_POTENTIAL_AST: 23 } }] }));
  });
  assertEquals(result.boxScore.home.players[0].assistOpportunities, 11);
  assertEquals(result.boxScore.home.players[0].potentialAssists, 23);
  assertEquals(result.boxScore.home.players[0].offensiveRating, 90);
  assertEquals(Object.hasOwn(input.boxScore.home.players[0], "assistOpportunities"), false);
});

Deno.test("SP preserves a valid zero but rejects missing, contradictory, duplicate and untracked data", async () => {
  const input = structuredClone(game);
  Object.assign(input.boxScore.home.players[0], { assists: 12 });
  for (const [stats, expected] of [
    [{ AST: 12, PASS_POTENTIAL_AST: 12 }, 0],
    [{ AST: 12 }, undefined],
    [{ AST: 12, PASS_POTENTIAL_AST: null }, undefined],
    [{ AST: 12, PASS_POTENTIAL_AST: 11 }, undefined],
    [{ AST: 11, PASS_POTENTIAL_AST: 23 }, undefined],
    [{ AST: 12, PASS_POTENTIAL_AST: -1 }, undefined],
  ]) {
    const result = await addNbaQueryPlayerRatings(input, "key", () => Promise.resolve(Response.json({ players: [{ ...row, stats }] })));
    assertEquals(result.boxScore.home.players[0].assistOpportunities, expected);
  }
  const passingRow = { ...row, stats: { AST: 12, PASS_POTENTIAL_AST: 23 } };
  for (const players of [[passingRow, passingRow], [{ ...passingRow, teamScore: '92' }], [{ ...passingRow, gameId: '0022600999' }]]) {
    const result = await addNbaQueryPlayerRatings(input, "key", () => Promise.resolve(Response.json({ players })));
    assertEquals(result.boxScore.home.players[0].assistOpportunities, undefined);
  }
  Object.assign(input.boxScore.home.players[0], { assists: 0 });
  const result = await addNbaQueryPlayerRatings(input, "key", () => Promise.resolve(Response.json({ players: [{ ...row, stats: { AST: 0, PASS_POTENTIAL_AST: 0 } }] })));
  assertEquals(result.boxScore.home.players[0].assistOpportunities, undefined);
});
