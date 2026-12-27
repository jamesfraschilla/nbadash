import test from 'node:test';
import assert from 'node:assert/strict';
import { relayPostgameKpis } from '../scripts/lib/postgameKpiRelay.mjs';
const game = { gameId: '0022600438', gameStatus: 3, period: 4, homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 },
  feedAvailability: { source: 'nba-api' }, nbaHustle: { sources: { home: 'nba-league-hustle', away: 'nba-league-hustle' } },
  boxScore: Object.fromEntries(['home', 'away'].map((side, i) => [side, { teamId: i + 1, totals: { points: 100, deflections: 5 },
    players: [{ personId: i + 11, minutes: 'PT30M00.00S', points: 100, deflections: 5, secondaryAssists: 2 }] }])) };
test('hosted fallback forces an authorized NBA recheck and reads only matching NBA-owned values', async () => {
  const result = await relayPostgameKpis(game, 'https://adapter.example', 'test-only', async (url, opts) => {
    assert.equal(url, 'https://adapter.example/functions/v1/game-metadata');
    assert.equal(opts.redirect, 'error'); assert.equal(opts.headers.Authorization, 'Bearer test-only');
    assert.deepEqual(JSON.parse(opts.body), { primaryGameId: game.gameId, refreshNbaKpis: true });
    return Response.json({ game });
  });
  assert.equal(result.hustle.home.players['11'], 5); assert.equal(result.assists.home['11'], 2);
});
test('the relay rejects changed games/rosters and never treats unrelated or unavailable values as official', async () => {
  for (const mutate of [g => { g.gameId = '0022600999'; }, g => { g.feedAvailability.source = 'xml'; },
    g => { g.boxScore.home.players[0].points = 99; }]) {
    const changed = structuredClone(game); mutate(changed);
    assert.equal(await relayPostgameKpis(game, 'https://adapter.example', 'test-only', async () => Response.json({ game: changed })), null);
  }
  assert.equal(await relayPostgameKpis(game, 'https://adapter.example', 'test-only', async () => new Response('', { status: 401 })), null);
});
