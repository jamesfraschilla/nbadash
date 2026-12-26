import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveKickaheadLoader, createLiveKickaheadReport, readLiveKickaheadPasses } from '../supabase/functions/game-metadata/liveKickaheads.js';
import { fetchNbaKickaheads } from '../supabase/functions/game-metadata/nbaKickaheads.js';
import { validateKickaheadReport } from '../supabase/functions/_shared/kickaheads.js';
import { nbaKickaheadCount } from './nbaKickaheads.js';

const game = { gameId: '0022600997', gameStatus: 2, period: 1, seasonType: 'Regular Season', seasonYear: '2026-27',
  homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 }, boxScore: {
    home: { players: [{ personId: 11 }, { personId: 12 }], totals: { points: 20 } },
    away: { players: [{ personId: 21 }, { personId: 22 }], totals: { points: 18 } },
  } };
const pass = { gameId: game.gameId, period: 1, teamId: 1, passerId: 11, receiverId: 12,
  gcRunning: true, inboundPassFlag: false, handOffFlag: false, pitchAheadFlag: false,
  passUTCTime: '2026-12-26T18:00:05Z', receiveUTCTime: '2026-12-26T18:00:06Z', possStartTimeUTC: '2026-12-26T18:00:00Z',
  passLocation: [-100, 0], receiveLocation: [100, 0], attackingPositiveX: true, passDistBasket: 40, gameClockTime: '11:55' };
const other = { ...pass, teamId: 2, passerId: 21, receiverId: 22 };
const evidence = () => ({ fromStart: true, caughtUp: true, records: 2, trailingBytes: 0, checkedAt: new Date().toISOString() });
const data = () => ({ passes: [pass, other], evidence: evidence() });
const discovery = url => Response.json({ game_streams: [{ game_id: game.gameId, processor_name: 'test.PassEventLive',
  actions: { subscribe_earliest: { method: 'GET', url } } }] });
const frame = (p, offset = 0, delimiter = '\n') => [
  'event: message', 'data: ' + JSON.stringify({ payload: p }), ':partition: 0', ':offset: ' + offset,
  ':sourceTimestamp: 0', '', '',
].join(delimiter);
const readerFor = body => async (url, opts) => {
  assert.equal(opts.redirect, 'error');
  return String(url).includes('/game_streams?') ? discovery(`/v1/api/trackingfeed/earliest/${game.gameId}-passes`) : new Response(body);
};

test('live totals include active-quarter zero, add across segments, and cannot validate as a final archive', () => {
  const d = data(); const report = createLiveKickaheadReport(game, d.passes, d.evidence);
  assert.equal(report.provisional, true); assert.equal(nbaKickaheadCount(report, 1), 1);
  assert.equal(nbaKickaheadCount(report, 1, 'q1'), 1); assert.equal(nbaKickaheadCount(report, 2, 'first-half'), 1);
  assert.equal(validateKickaheadReport({ ...game, gameStatus: 3 }, report), false);
  const next = createLiveKickaheadReport({ ...game, period: 2 }, d.passes, d.evidence);
  assert.equal(next.teams[1].periods[2], 0);
  assert.equal(createLiveKickaheadReport({ ...game, period: 3 }, d.passes, d.evidence), null);
  assert.equal(createLiveKickaheadReport({ ...game, period: 2, gameStatus: 3 }, d.passes, d.evidence), null);
  assert.equal(createLiveKickaheadReport(game, [], { ...d.evidence, records: 0 }), null);
  assert.equal(createLiveKickaheadReport(game, d.passes, { ...d.evidence, fromStart: false }), null);
});

test('live replay reads earliest from offset zero and handles CRLF split across chunks', async () => {
  const body = frame(pass, 0, '\r\n') + frame(other, 1, '\r\n');
  let subscriber;
  const read = await readLiveKickaheadPasses(game.gameId, 'test-only', async (url, opts) => {
    if (String(url).includes('/game_streams?')) return discovery(`/v1/api/trackingfeed/earliest/${game.gameId}-passes`);
    subscriber = url.searchParams.get('cgid'); assert.equal(opts.headers.Accept, 'text/event-stream');
    return new Response(new ReadableStream({ start(c) { for (const part of [body.slice(0, 20), body.slice(20, -1), body.slice(-1)]) c.enqueue(new TextEncoder().encode(part)); c.close(); } }));
  });
  assert.match(subscriber, /^dashboard-live-kickaheads-/);
  assert.equal(read.evidence.fromStart, true); assert.equal(read.evidence.records, 2);
  assert.equal(read.evidence.trailingBytes, 0);
  assert.equal(createLiveKickaheadReport(game, read.passes, read.evidence).teams[2].total, 1);
});

test('retained tails, gaps, duplicate frames, foreign hosts and empty feeds do not become live totals', async () => {
  for (const body of [frame(pass, 4), frame(pass, 0) + frame(other, 2), frame(pass, 0) + frame(other, 0)]) {
    assert.equal(await readLiveKickaheadPasses(game.gameId, 'test-only', readerFor(body)), null);
  }
  const empty = await readLiveKickaheadPasses(game.gameId, 'test-only', readerFor(': heartbeat\n\n'));
  assert.equal(createLiveKickaheadReport(game, empty.passes, empty.evidence), null);
  let calls = 0;
  assert.equal(await readLiveKickaheadPasses(game.gameId, 'test-only', async () => { calls++; return discovery('https://foreign.example/v1/api/trackingfeed/earliest/' + game.gameId); }), null);
  assert.equal(calls, 1);
  const truncated = await readLiveKickaheadPasses(game.gameId, 'test-only', readerFor(frame(pass) + 'data: {"payload":'));
  assert.equal(createLiveKickaheadReport(game, truncated.passes, truncated.evidence), null);
});

test('live requests coalesce, refresh after ten seconds, preserve brief failures and expire after a minute', async () => {
  let now = Date.now(), calls = 0, release;
  const pending = new Promise(resolve => { release = resolve; });
  const load = createLiveKickaheadLoader({ now: () => now, read: async () => { calls++; if (calls === 1) return pending; throw Error('source outage'); } });
  const a = load(game, 'test'), b = load(game, 'test'); release(data());
  assert.equal((await a).teams[1].total, 1); assert.equal((await b).teams[1].total, 1); assert.equal(calls, 1);
  await load(game, 'test'); assert.equal(calls, 1);
  now += 11000; assert.equal((await load(game, 'test')).teams[1].total, 1); assert.equal(calls, 2);
  now += 61000; assert.equal(await load(game, 'test'), null);
});

test('game metadata can return the same calibrated metric before the final buzzer', async () => {
  const report = await fetchNbaKickaheads(game, 'test-only', readerFor(frame(pass) + frame(other, 1)));
  assert.equal(report.source, 'nba-tracking-kickaheads'); assert.equal(report.provisional, true);
  assert.equal(report.teams[1].total, 1);
  const final = await fetchNbaKickaheads({ ...game, gameStatus: 3, gameTimeUTC: new Date(Date.now() - 3600000).toISOString() },
    'test-only', readerFor(frame(pass) + frame(other, 1)));
  assert.equal(final.provisional, true); assert.equal(final.teams[1].total, 1);
});
