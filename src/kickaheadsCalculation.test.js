import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyKickaheads, createKickaheadReport, validateKickaheadReport } from '../supabase/functions/_shared/kickaheads.js';
import { downloadKickaheadPasses } from '../scripts/lib/kickaheadPassFeed.mjs';
import { fetchNbaKickaheads } from '../supabase/functions/game-metadata/nbaKickaheads.js';
import { nbaKickaheadCount } from './nbaKickaheads.js';

const game = { gameId: '0022600998', gameStatus: 3, period: 1, seasonYear: '2026-27', seasonType: 'Regular Season',
  homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 },
  boxScore: { home: { totals: { points: 100 }, players: [{ personId: 11 }, { personId: 12 }] },
    away: { totals: { points: 90 }, players: [{ personId: 21 }, { personId: 22 }] } } };
const pass = extra => ({ gameId: game.gameId, teamId: 1, passerId: 11, receiverId: 12, period: 1, gcRunning: true,
  gameClockTime: '11:54', passUTCTime: '2026-12-24T00:00:06Z', receiveUTCTime: '2026-12-24T00:00:06.5Z',
  possStartTimeUTC: '2026-12-24T00:00:00Z', passLocation: [-120,0], receiveLocation: [24,0],
  attackingPositiveX: true, passDistBasket: 35, inboundPassFlag: false, handOffFlag: false, pitchAheadFlag: false, ...extra });
const opponent = pass({ teamId: 2, passerId: 21, receiverId: 22, passLocation: [120,0], receiveLocation: [-24,0], attackingPositiveX: false });
const download = { status: 200, reason: 'eof', trailingBytes: 0, records: 2 };

test('coaching rule includes exact boundaries and mirrors either attacking direction', () => {
  const result = classifyKickaheads(game, [pass(), opponent]);
  assert.equal(result.events.length, 2);
  assert.equal(result.events[0].forwardFeet, 12);
  assert.equal(result.events[0].secondsAfterPossessionStart, 6);
  for (const changes of [{ receiveLocation: [23.99,0] }, { passDistBasket: 34.99 },
    { passUTCTime: '2026-12-24T00:00:06.001Z' }, { receiveLocation: [-1,0], passLocation: [-300,0] }]) {
    assert.equal(classifyKickaheads(game, [pass(changes)]).events.length, 0);
  }
});

test('no FGA/assist requirement; keep live native tags and reject dead-ball, inbound, handoff and lateral passes', () => {
  assert.equal(classifyKickaheads(game, [pass({ pitchAheadFlag: true, passDistBasket: 20, receiveLocation: [-120,0] })]).events.length, 1);
  for (const changes of [{ gcRunning: false }, { inboundPassFlag: true }, { handOffFlag: true }]) {
    assert.equal(classifyKickaheads(game, [pass({ pitchAheadFlag: true, ...changes })]).events.length, 0);
  }
  assert.equal(classifyKickaheads(game, [pass({ passLocation: [-100,-240], receiveLocation: [-100,240] })]).events.length, 0);
  assert.equal(classifyKickaheads(game, [pass(), pass()]).events.length, 1);
});

test('full-game evidence and final snapshot are required, and JSONB key ordering is harmless', () => {
  const report = createKickaheadReport(game, [pass(), opponent], download);
  assert.equal(validateKickaheadReport(game, report), true);
  const reversedRule = Object.fromEntries(Object.entries(report.rule).reverse());
  assert.equal(validateKickaheadReport(game, { ...report, rule: reversedRule }), true);
  assert.equal(nbaKickaheadCount(report, 1), 1);
  assert.equal(nbaKickaheadCount(report, 2, 'q1'), 1);
  assert.equal(validateKickaheadReport({ ...game, boxScore: { ...game.boxScore, home: { ...game.boxScore.home, totals: { points: 101 } } } }, report), false);
  assert.equal(validateKickaheadReport(game, { ...report, teams: { ...report.teams, 1: { total: 9 } } }), false);
  assert.equal(createKickaheadReport(game, [pass()], { ...download, records: 1 }), null);
  assert.equal(createKickaheadReport(game, [pass(), opponent], { ...download, trailingBytes: 10 }), null);
  assert.equal(createKickaheadReport(game, [pass({ receiveLocation: null }), opponent], download), null);
});

test('valid cached coaching evidence takes precedence without requesting NBA aggregate counts', async () => {
  const report = createKickaheadReport(game, [pass(), opponent], download);
  const response = await fetchNbaKickaheads(game, 'nba-test-only', async (url, options) => {
    assert.equal(url.origin, 'https://cache.example');
    assert.equal(options.headers['X-NBA-Api-Key'], undefined);
    return Response.json([{ report }]);
  }, { url: 'https://cache.example', key: 'cache-test-only' });
  assert.equal(response.source, 'nba-tracking-kickaheads');
});

const stream = action => ({ game_id: game.gameId, stream_id: 'pass-stream', processor_name: 'test.PassEventProcessed', actions: action });
const feed = () => new Response('data: ' + JSON.stringify({ payload: pass() }) + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } });

test('direct pass download uses a fresh read-only subscriber and verifies bounded complete records', async () => {
  const calls = [];
  const result = await downloadKickaheadPasses(game.gameId, 'test-only', { fetcher: async (url, options) => {
    calls.push([url, options]); assert.equal(url.origin, 'https://api.nba.com'); assert.equal(options.redirect, 'error');
    return url.pathname.includes('/game_streams') ? Response.json({ game_streams: [stream({ subscribe_earliest: { method: 'GET', url: '/v1/api/trackingfeed/earliest/recorded-pass-stream' } })] }) : feed();
  } });
  assert.equal(result.passes.length, 1);
  assert.equal(result.download.reason, 'eof');
  assert.equal(result.download.trailingBytes, 0);
  assert.match(calls[1][0].searchParams.get('cgid'), /^dashboard-kickaheads-/);
});

test('archived passes follow retrieval readiness and use the advertised restored stream', async () => {
  let statuses = 0, waits = 0;
  const result = await downloadKickaheadPasses(game.gameId, 'test-only', { wait: async () => { waits++; }, fetcher: async (url, options) => {
    assert.equal(url.origin, 'https://api.nba.com');
    if (url.pathname.endsWith('/game_streams')) return Response.json({ game_streams: [stream({ subscribe_earliest: null,
      retrieve: { method: 'POST', url: `/game_streams/${game.gameId}-passes/retrievals` } })] });
    if (options.method === 'POST') return Response.json({ stream_retrieval: { id: 'restore', game_id: game.gameId }, url: `/game_streams/${game.gameId}-passes/retrievals/restore` });
    if (url.pathname.includes('/retrievals/restore')) return Response.json({ stream_retrieval: { id: 'restore', game_id: game.gameId, status: ++statuses === 1 ? 'started' : 'processing' },
      game_stream: statuses === 1 ? null : { actions: { subscribe_earliest: { method: 'GET', url: '/v1/api/trackingfeed/earliest/restored-uuid-passes' } } } });
    assert.equal(url.pathname, '/v1/api/trackingfeed/earliest/restored-uuid-passes'); return feed();
  } });
  assert.equal(result.download.retrievalId, 'restore'); assert.equal(waits, 1); assert.equal(result.passes.length, 1);
});

test('foreign stream hosts are rejected before credentials are sent', async () => {
  let calls = 0;
  await assert.rejects(downloadKickaheadPasses(game.gameId, 'test-only', { fetcher: async () => {
    calls++; return Response.json({ game_streams: [stream({ subscribe_earliest: { method: 'GET', url: 'https://other.example/v1/api/trackingfeed/earliest/stream' } })] });
  } }), /Unexpected NBA tracking action/);
  assert.equal(calls, 1);
});
