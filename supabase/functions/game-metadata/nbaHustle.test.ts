import { assertEquals } from 'jsr:@std/assert';
import { fetchNbaHustle, applyNbaHustle } from './nbaHustle.js';
function fixture() {
  const official = (id: number) => ({ teamId: id, totals: { points: 30 }, players: [
    { personId: id * 10, minutes: 'PT30M00.00S', points: 20, secondaryAssists: 3 },
    { personId: id * 10 + 1, minutes: 'PT18M00.00S', points: 10 },
    { personId: id * 10 + 2, minutes: 'PT0M00.00S', points: 0 },
  ] });
  const team = (id: number) => ({ teamId: id, statistics: { points: 30, deflections: 6, contestedShots: 10 }, players: [
    { personId: id * 10, statistics: { points: 20, deflections: 6, contestedShots: 5 } },
    { personId: id * 10 + 1, statistics: { points: 10, deflections: 0, contestedShots: 5 } },
  ] });
  const game = { gameId: '0022601218', gameStatus: 3, homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 },
    boxScore: { home: official(1), away: official(2) }, teamStats: { home: { offensiveRating: 110 }, away: { offensiveRating: 100 } } };
  const box = { gameId: game.gameId, homeTeamId: 1, awayTeamId: 2, homeTeam: team(1), awayTeam: team(2) };
  return { game, box };
}
Deno.test('official hustle deflections reconcile player and team totals and preserve independent stats', async () => {
  const { game, box } = fixture(); const before = structuredClone(game);
  const hustle = await fetchNbaHustle(game, (url: URL, init: RequestInit) => {
    assertEquals(url.origin, 'https://stats.nba.com'); assertEquals(url.searchParams.get('GameID'), game.gameId);
    assertEquals(new Headers(init.headers).has('X-NBA-Api-Key'), false);
    return Promise.resolve(Response.json({ boxScoreHustle: box }));
  });
  const result = applyNbaHustle(game, hustle);
  assertEquals(result.boxScore.home.players[0].deflections, 6);
  assertEquals(result.boxScore.home.players[1].deflections, 0);
  assertEquals(result.boxScore.home.players[0].secondaryAssists, 3);
  assertEquals(result.teamStats.home.advancedStats.deflections, 6);
  assertEquals(result.teamStats.home.offensiveRating, 110);
  assertEquals(result.boxScore.away.totals.deflections, 6);
  assertEquals(game, before);
});
Deno.test('hustle rejects mismatched identity, partial or zero-filled coverage and contradictory sums', async () => {
  for (const mutate of [
    (b: any) => { b.homeTeamId = 99; }, (b: any) => { b.homeTeam.teamId = 99; },
    (b: any) => { b.homeTeam.statistics.points = 31; }, (b: any) => { b.homeTeam.statistics.contestedShots = 0; },
    (b: any) => { b.homeTeam.statistics.deflections = 7; }, (b: any) => { b.homeTeam.players.pop(); },
    (b: any) => { b.homeTeam.players.push(b.homeTeam.players[0]); }, (b: any) => { b.homeTeam.players[0].personId = 99; },
    (b: any) => { b.homeTeam.players[0].statistics.deflections = null; }, (b: any) => { b.homeTeam.players[0].statistics.deflections = -1; },
    (b: any) => { b.homeTeam.players[0].statistics.points = 19; },
  ]) {
    const { game, box } = fixture(); mutate(box);
    const result = await fetchNbaHustle(game, () => Promise.resolve(Response.json({ boxScoreHustle: box })));
    assertEquals(Object.hasOwn(result || {}, 'home'), false);
    assertEquals(result?.away?.deflections, 6);
  }
});
Deno.test('unavailable, wrong-game, live and segment hustle leave values unavailable', async () => {
  const { game, box } = fixture(); box.gameId = '0022601219';
  assertEquals(await fetchNbaHustle(game, () => Promise.resolve(Response.json({ boxScoreHustle: box }))), null);
  assertEquals(await fetchNbaHustle(game, () => Promise.reject(Error('timeout'))), null);
  assertEquals(await fetchNbaHustle({ ...game, gameStatus: 2 }, () => { throw Error('No live fetch'); }), null);
  assertEquals(await fetchNbaHustle({ ...game, segmentDataQuality: {} }, () => { throw Error('No segment fetch'); }), null);
  assertEquals(applyNbaHustle(game, null), game);
});

Deno.test('a reconciled omitted participant preserves verified individual deflections without inventing a team total', async () => {
  const { game, box } = fixture();
  const team = box.homeTeam;
  const omitted = team.players.pop();
  team.statistics.points -= omitted.statistics.points;
  team.statistics.deflections -= omitted.statistics.deflections;
  team.statistics.contestedShots -= omitted.statistics.contestedShots;
  const hustle = await fetchNbaHustle(game, () => Promise.resolve(Response.json({ boxScoreHustle: box })));
  assertEquals(hustle.home.complete, false);
  assertEquals(hustle.home.missingPlayerIds, [String(omitted.personId)]);
  assertEquals(hustle.home.deflections, undefined);
  const result = applyNbaHustle(game, hustle);
  assertEquals(result.boxScore.home.players[0].deflections, team.players[0].statistics.deflections);
  assertEquals(result.boxScore.home.players[1].deflections, undefined);
  assertEquals(result.boxScore.home.totals.deflections, undefined);
  assertEquals(result.teamStats.home?.advancedStats?.deflections, undefined);
});
