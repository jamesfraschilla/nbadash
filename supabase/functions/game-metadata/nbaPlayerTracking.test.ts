import { assertEquals } from "jsr:@std/assert";
import { fetchNbaSecondaryAssists, applyNbaSecondaryAssists } from "./nbaPlayerTracking.js";

function fixture() {
  const players = [{ personId: 13, assists: 12, minutes: "35:00", assistOpportunities: 11 },
    { personId: 14, assists: 2, minutes: "10:00" }];
  const game = { gameId: "0022601218", gameStatus: 3, homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 },
    boxScore: { home: { teamId: 1, totals: { assists: 14 }, players },
      away: { teamId: 2, totals: { assists: 14 }, players: players.map(p => ({ ...p, personId: p.personId + 10 })) } } };
  const team = (teamId: number, offset = 0) => ({ teamId, statistics: { assists: 14, secondaryAssists: 3, passes: 50 },
    players: players.map((p, i) => ({ personId: p.personId + offset,
      statistics: { assists: p.assists, secondaryAssists: i === 0 ? 3 : 0, passes: 25 } })) });
  const box = { gameId: game.gameId, homeTeamId: 1, awayTeamId: 2, homeTeam: team(1), awayTeam: team(2, 10) };
  return { game, box };
}
Deno.test("official tracking HA validates identity/counts and preserves ratings/SP without mutating the box", async () => {
  const { game, box } = fixture();
  const before = structuredClone(game);
  const tracking = await fetchNbaSecondaryAssists(game, (url: URL, init: RequestInit) => {
    assertEquals(url.origin, "https://stats.nba.com");
    assertEquals(url.searchParams.get("GameID"), game.gameId);
    assertEquals(new Headers(init.headers).has("X-NBA-Api-Key"), false);
    return Promise.resolve(Response.json({ boxScorePlayerTrack: box }));
  });
  assertEquals(tracking, { home: { "13": 3, "14": 0 }, away: { "23": 3, "24": 0 } });
  const result = applyNbaSecondaryAssists(game, tracking);
  assertEquals(result.boxScore.home.players[0].secondaryAssists, 3);
  assertEquals(result.boxScore.home.players[1].secondaryAssists, 0);
  assertEquals(result.boxScore.home.players[0].assistOpportunities, 11);
  assertEquals(game, before);
});
Deno.test("tracking rejects wrong game and per-team partial, duplicate, untracked or contradictory values", async () => {
  const mutations = [
    (b: any) => { b.homeTeamId = 3; },
    (b: any) => { b.homeTeam.teamId = 3; },
    (b: any) => { b.homeTeam.statistics.assists = 15; },
    (b: any) => { b.homeTeam.statistics.passes = 0; },
    (b: any) => { b.homeTeam.players.push(b.homeTeam.players[0]); },
    (b: any) => { b.homeTeam.players.pop(); },
    (b: any) => { b.homeTeam.players[0].personId = 99; },
    (b: any) => { b.homeTeam.players[0].statistics.assists = 11; },
    (b: any) => { b.homeTeam.players[0].statistics.secondaryAssists = null; },
    (b: any) => { b.homeTeam.players[0].statistics.secondaryAssists = -1; },
    (b: any) => { b.homeTeam.players[0].statistics.secondaryAssists = 4; },
    (b: any) => { b.homeTeam.players[0].statistics.passes = 20; },
  ];
  for (const mutate of mutations) {
    const { game, box } = fixture();
    mutate(box);
    const result = await fetchNbaSecondaryAssists(game, () => Promise.resolve(Response.json({ boxScorePlayerTrack: box })));
    assertEquals(Object.hasOwn(result || {}, "home"), false);
    assertEquals(result?.away, { "23": 3, "24": 0 });
  }
  const { game, box } = fixture();
  box.gameId = "0022601219";
  assertEquals(await fetchNbaSecondaryAssists(game, () => Promise.resolve(Response.json({ boxScorePlayerTrack: box }))), null);
});
Deno.test("live games do not request tracking; outages and zero-filled feeds preserve missing HA", async () => {
  const { game, box } = fixture();
  assertEquals(await fetchNbaSecondaryAssists({ ...game, gameStatus: 2 }, () => { throw Error("Unexpected fetch"); }), null);
  assertEquals(await fetchNbaSecondaryAssists(game, () => Promise.reject(Error("timeout"))), null);
  assertEquals(await fetchNbaSecondaryAssists(game, () => Promise.resolve(new Response("", { status: 503 }))), null);
  box.homeTeam.statistics.passes = box.awayTeam.statistics.passes = 0;
  const tracking = await fetchNbaSecondaryAssists(game, () => Promise.resolve(Response.json({ boxScorePlayerTrack: box })));
  assertEquals(tracking, null);
  assertEquals(applyNbaSecondaryAssists(game, tracking), game);
});

Deno.test("HA remains independent of corrected individual traditional assists and zero-minute roster extras", async () => {
  const { game, box } = fixture();
  box.homeTeam.players[0].statistics.assists = 11;
  box.homeTeam.players[1].statistics.assists = 3;
  game.boxScore.home.players.push({ personId: 99, assists: 0, minutes: "PT0M00.00S" });
  const tracking = await fetchNbaSecondaryAssists(game, () => Promise.resolve(Response.json({ boxScorePlayerTrack: box })));
  const result = applyNbaSecondaryAssists(game, tracking);
  assertEquals(result.boxScore.home.players[0].secondaryAssists, 3);
  assertEquals(result.boxScore.home.players[0].assists, 12);
  assertEquals(Object.hasOwn(result.boxScore.home.players[2], "secondaryAssists"), false);
});
