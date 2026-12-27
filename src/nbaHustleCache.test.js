import test from 'node:test';
import assert from 'node:assert/strict';
import { createHustleReport, validateHustleReport, fetchHustleReport } from '../supabase/functions/game-metadata/nbaHustleCache.js';
import { fetchNbaHustle } from '../supabase/functions/game-metadata/nbaHustle.js';
const game = { gameId: '0022600996', gameStatus: 3, period: 4, homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 },
  boxScore: { home: { teamId: 1, totals: { points: 20 }, players: [{ personId: 11, minutes: 'PT20M00.00S', points: 20 }] },
    away: { teamId: 2, totals: { points: 10 }, players: [{ personId: 21, minutes: 'PT20M00.00S', points: 10 }] } } };
const hustle = { home: { players: { 11: 1 }, deflections: 1, source: 'nba-league-hustle' }, away: { players: { 21: 1 }, deflections: 1, source: 'nba-league-hustle' } };
const events = [{ id: '1', personId: 11, teamId: 1, period: 1, seconds: 600, actionType: 'deflection' }, { id: '2', personId: 21, teamId: 2, period: 2, seconds: 100, actionType: 'deflection' }];
test('only independently matching official player/team/event counts become persistent hustle evidence', () => {
  const report = createHustleReport(game, hustle, events);
  assert.equal(validateHustleReport(game, report), true);
  assert.equal(createHustleReport(game, { ...hustle, home: { ...hustle.home, players: { 11: 0 }, deflections: 0 } }, events), null);
  assert.equal(createHustleReport(game, hustle, [...events, events[0]]), null);
  assert.equal(createHustleReport(game, hustle, events.map(e => ({ ...e, teamId: 99 }))), null);
  assert.equal(validateHustleReport({ ...game, period: 5 }, report), false);
  assert.equal(validateHustleReport(game, { ...report, version: 99 }), false);
  const changed = structuredClone(game); changed.boxScore.home.players[0].points++;
  assert.equal(validateHustleReport(changed, report), false);
});
test('verified morning cache avoids public Stats dependencies and never sends server credentials there', async () => {
  const report = createHustleReport(game, hustle, events);
  let calls = 0;
  const result = await fetchNbaHustle(game, async (url, options) => {
    calls++; assert.equal(url.origin, 'https://cache.example');
    assert.equal(options.headers['X-NBA-Api-Key'], undefined);
    return Response.json([{ report }]);
  }, { url: 'https://cache.example', key: 'test-only' });
  assert.equal(result.home.players['11'], 1); assert.equal(calls, 1);
});
test('older reconciled data survives public source failure; invalid snapshots and failed cache reads remain unavailable', async () => {
  const report = { ...createHustleReport(game, hustle, events), checkedAt: new Date(Date.now() - 86400000).toISOString() };
  const result = await fetchNbaHustle(game, async url => url.origin === 'https://cache.example' ? Response.json([{ report }]) : new Response('', { status: 503 }), { url: 'https://cache.example', key: 'test-only' });
  assert.equal(result.home.deflections, 1);
  assert.equal(await fetchHustleReport(game, 'https://cache.example', 'test', async () => Response.json([{ report: { ...report, snapshot: 'wrong' } }])), null);
  assert.equal(await fetchHustleReport(game, 'https://cache.example', 'test', async () => { throw Error('source unavailable'); }), null);
});

test('an authenticated morning refresh rechecks the postgame box even when the verified cache is fresh', async () => {
  const report = createHustleReport(game, hustle, events); let publicRequests = 0;
  const result = await fetchNbaHustle(game, async url => {
    if (url.origin === 'https://cache.example') return Response.json([{ report }]);
    assert.equal(url.origin, 'https://stats.nba.com'); publicRequests++;
    return new Response('', { status: 503 });
  }, { url: 'https://cache.example', key: 'test-only', force: true });
  assert.equal(publicRequests, 1); // This synthetic fixture has no daily date scope.
  assert.equal(result.home.deflections, 1);
});
