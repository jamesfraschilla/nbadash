import { assertEquals } from 'jsr:@std/assert';
import { normalizeDailyHustle, fetchDailyHustle } from './nbaHustleDaily.js';
import { fetchNbaHustle, applyNbaHustle } from './nbaHustle.js';
function fixture() {
  const game = { gameId: '0022600438', gameStatus: 3, period: 4, gameEt: '2026-12-26T13:00:00', seasonYear: '2026-27', seasonType: 'Regular Season',
    homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 }, boxScore: {
      home: { teamId: 1, totals: { minutes: 'PT240M00.00S', points: 30 }, players: [
        { personId: 11, minutes: 'PT30M00.00S', points: 20 }, { personId: 12, minutes: 'PT18M00.00S', points: 10 },
        { personId: 13, minutes: 'PT0M00.00S', points: 0 },
      ] }, away: { teamId: 2, totals: { minutes: 'PT240M00.00S' }, players: [] },
    } };
  const parameters = { LeagueID: '00', SeasonYear: '2026-27', SeasonType: 'Regular Season', PerMode: 'Totals', DateFrom: '12/26/2026', DateTo: '12/26/2026' };
  const players = { parameters, resultSets: [{ name: 'HustleStatsPlayer', headers: ['PLAYER_ID', 'TEAM_ID', 'G', 'MIN', 'DEFLECTIONS', 'CONTESTED_SHOTS'], rowSet: [[11, 1, 1, 30, 5, 6], [12, 1, 1, 18, 2, 4]] }] };
  const teams = { parameters, resultSets: [{ name: 'HustleStatsTeam', headers: ['TEAM_ID', 'MIN', 'DEFLECTIONS', 'CONTESTED_SHOTS'], rowSet: [[1, 48, 7, 10]] }] };
  return { game, players, teams };
}
Deno.test('daily NBA totals replace internally consistent but incomplete game hustle counts, including false zero', async () => {
  const { game, players, teams } = fixture();
  const box = { gameId: game.gameId, homeTeamId: 1, homeTeam: { teamId: 1, statistics: { points: 30, deflections: 2, contestedShots: 2 }, players: [
    { personId: 11, statistics: { points: 20, deflections: 0, contestedShots: 1 } }, { personId: 12, statistics: { points: 10, deflections: 2, contestedShots: 1 } },
  ] } };
  const counts = await fetchNbaHustle(game, (url: URL, options: any) => {
    assertEquals(url.origin, 'https://stats.nba.com'); assertEquals(options.redirect, url.pathname.includes('league') ? 'error' : undefined);
    assertEquals(new Headers(options.headers).has('X-NBA-Api-Key'), false);
    return Promise.resolve(Response.json(url.pathname.includes('leaguehustlestatsplayer') ? players : url.pathname.includes('leaguehustlestatsteam') ? teams : { boxScoreHustle: box }));
  });
  const result = applyNbaHustle(game, counts);
  assertEquals(result.boxScore.home.players[0].deflections, 5);
  assertEquals(result.teamStats.home.advancedStats.deflections, 7);
  assertEquals(result.nbaHustle.sources.home, 'nba-league-hustle');
});
Deno.test('daily validation rejects wrong calendar/season scope, incomplete minutes, duplicate IDs and contradictory sums', () => {
  for (const mutate of [
    (p: any, t: any) => { p.parameters.DateFrom = '12/25/2026'; },
    (p: any, t: any) => { t.parameters.SeasonYear = '2025-26'; },
    (p: any, t: any) => { t.resultSets[0].rowSet[0][1] = 24; },
    (p: any, t: any) => { t.resultSets[0].rowSet[0][1] = 96; },
    (p: any, t: any) => { t.resultSets[0].rowSet[0][2] = 8; },
    (p: any, t: any) => { p.resultSets[0].rowSet[0][2] = 2; },
    (p: any, t: any) => { p.resultSets[0].rowSet[0][3] = 10; },
    (p: any, t: any) => { p.resultSets[0].rowSet.push(p.resultSets[0].rowSet[0]); },
    (p: any, t: any) => { p.resultSets[0].rowSet[0][0] = 99; },
    (p: any, t: any) => { p.resultSets[0].rowSet.pop(); },
  ]) {
    const { game, players, teams } = fixture(); mutate(players, teams);
    assertEquals(normalizeDailyHustle(game, players, teams), null);
  }
});
Deno.test('a zero-point omitted participant stays absent while verified daily team totals remain available', () => {
  const { game, players, teams } = fixture(); game.boxScore.home.players.push({ personId: 14, minutes: 'PT1M40.00S', points: 0 });
  const report = normalizeDailyHustle(game, players, teams);
  assertEquals(report.home.deflections, 7); assertEquals(report.home.players['14'], undefined); assertEquals(report.home.missingPlayerIds, ['14']);
});
Deno.test('daily hustle remains postgame and unavailable for segment/live payloads', async () => {
  const { game } = fixture();
  assertEquals(await fetchDailyHustle({ ...game, gameStatus: 2 }, () => { throw Error('No live request'); }), null);
  assertEquals(await fetchNbaHustle({ ...game, segmentDataQuality: {} }, () => { throw Error('No segment request'); }), null);
});
