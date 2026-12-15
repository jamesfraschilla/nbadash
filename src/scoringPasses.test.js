import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyScoringPasses, normalizeScoringPassFeeds, createScoringPassReport, applyScoringPassReport } from '../supabase/functions/_shared/scoringPasses.js';

const base = Date.parse('2026-12-15T00:00:00Z');
const utc = ms => new Date(base + ms).toISOString();
const pass = (id, playerId, receiverId, time, received) => ({ id, playerId, receiverId, teamId: '10', period: 1, time: base + time, received: base + received, clock: '10:00' });
function fixture() {
  return { passes: [pass('first', '1', '2', 0, 500), pass('second', '2', '3', 1500, 2000)], dribbles: [], boundaries: [],
    outcomes: [{ id: 'shot', playerId: '3', teamId: '10', period: 1, time: base + 4500, type: 'fg', made: false }] };
}
const classify = input => classifyScoringPasses(input);

test('includes both boundary limits: primary at 2.5 seconds/one dribble; hockey at one second', () => {
  const input = fixture();
  input.dribbles = [{ playerId: '3', period: 1, time: base + 3000 }];
  const events = classify(input);
  assert.deepEqual(events.map(e => e.category), ['secondaryFg', 'primaryFg']);
  assert.equal(events[0].personId, 1);
  assert.equal(events[0].catchToNextPassMs, 1000);
  assert.equal(events[1].catchToOutcomeMs, 2500);
  assert.equal(events[1].receiverDribbles, 1);
});

test('excludes primary beyond 2.5 seconds, with two dribbles, or when the shot predates the catch', () => {
  for (const change of [
    i => { i.outcomes[0].time++; },
    i => { i.dribbles = [3000, 4000].map(time => ({ playerId: '3', period: 1, time: base + time })); },
    i => { i.outcomes[0].time = base + 1999; },
  ]) {
    const input = fixture(); change(input); assert.deepEqual(classify(input), []);
  }
});

test('secondary at 1.001 seconds fails without removing the primary; never credits a third pass', () => {
  const input = fixture(); input.passes[0].received--;
  assert.deepEqual(classify(input).map(e => e.category), ['primaryFg']);
  input.passes[0].received++;
  input.passes.unshift(pass('earlier', '4', '1', -700, -100));
  assert.equal(classify(input).length, 2);
});

test('missed-shot shooting-foul opportunity produces both FT categories, not FG categories', () => {
  const input = fixture(); input.outcomes[0].type = 'ft';
  assert.deepEqual(classify(input).map(e => e.category), ['secondaryFt', 'primaryFt']);
});

test('made baskets and their secondary passes stay in AST/HA, never SP', () => {
  const input = fixture(); input.outcomes[0].made = true;
  assert.deepEqual(classify(input), []);
  input.outcomes[0].time += 5000;
  assert.deepEqual(classify(input), []);
});

test('no pass credit crosses a whistle, intervening shot, turnover, rebound, or another pass', () => {
  for (const time of [2100, 3000, 4499]) {
    const input = fixture(); input.boundaries = [{ id: 'interruption', period: 1, time: base + time }];
    assert.deepEqual(classify(input), []);
  }
  const input = fixture(); input.passes.push(pass('third', '3', '4', 2500, 2800));
  assert.deepEqual(classify(input), []);
});

test('player/team/period boundaries prevent a nearby unrelated pass from counting', () => {
  for (const [key, value] of [['playerId', '4'], ['period', 2], ['teamId', '11']]) {
    const input = fixture(); input.outcomes[0][key] = value;
    assert.deepEqual(classify(input), []);
  }
});

function rawFixture() {
  const action = { actionNumber: 9, actionType: '2pt', personId: 3, teamId: 10, period: 1, clock: 'PT10M00.00S', shotResult: 'Missed', timeActual: utc(4500) };
  const game = { gameId: '0022600358', boxScore: { away: { teamId: 10, players: [1, 2, 3].map(personId => ({ personId })) }, home: { teamId: 11, players: [{ personId: 4 }] } }, playByPlayActions: [action] };
  const feeds = { passes: fixture().passes.map(p => ({ gameId: game.gameId, period: p.period, teamId: p.teamId,
    passerId: p.playerId, receiverId: p.receiverId, passUTCTime: new Date(p.time).toISOString(), receiveUTCTime: new Date(p.received).toISOString(), gameClockTime: p.clock })),
  dribbles: [{ dribblerId: 3, teamId: 10, period: 1, dribbleUTCTime: utc(3000) }],
  shots: [{ gameId: game.gameId, ngssEventId: 9, shooterId: 3, teamId: 10, period: 1, shotUTCTime: utc(4500) }] };
  return { game, feeds, action };
}

test('normalization deduplicates source records and requires exact game/event/actor joins', () => {
  const { game, feeds } = rawFixture();
  feeds.passes.push(feeds.passes[0]); feeds.dribbles.push(feeds.dribbles[0]); feeds.shots.push(feeds.shots[0]);
  const normalized = normalizeScoringPassFeeds(game, feeds);
  assert.equal(normalized.passes.length, 2); assert.equal(normalized.dribbles.length, 1);
  assert.equal(normalized.outcomes.length, 1); assert.equal(classify(normalized).length, 2);
  feeds.shots[0] = { ...feeds.shots[0], gameId: '0022600342' }; feeds.shots.pop();
  assert.equal(normalizeScoringPassFeeds(game, feeds).outcomes.length, 0);
});

test('FTs require official shooting foul on a missed attempt; exclude and-ones and penalty fouls', () => {
  const { game, feeds, action } = rawFixture();
  Object.assign(action, { actionType: 'foul', personId: 4, teamId: 11, foulDrawnPersonId: 3, descriptor: 'shooting', qualifiers: ['2freethrow'] });
  feeds.combined = [{ details: { game: { id: { nbaId: game.gameId } } }, time: { period: 1, timeUTC: utc(4500) },
    events: [{ id: { ngssId: '9' }, ngssInformation: { type: 'foul' } }] }];
  assert.deepEqual(classify(normalizeScoringPassFeeds(game, feeds)).map(e => e.category), ['secondaryFt', 'primaryFt']);
  action.qualifiers = ['1freethrow'];
  assert.equal(normalizeScoringPassFeeds(game, feeds).outcomes.length, 0);
  action.qualifiers = ['2freethrow', 'inpenalty']; action.descriptor = '';
  assert.equal(normalizeScoringPassFeeds(game, feeds).outcomes.length, 0);
});

test('combined event timestamp fills missing shot details, but not from another game or period', () => {
  const { game, feeds } = rawFixture(); feeds.shots = [];
  const message = { details: { game: { id: { nbaId: game.gameId } } }, time: { period: 1, timeUTC: utc(4500) }, events: [{ id: { ngssId: '9' }, ngssInformation: { type: '2pt' } }] };
  feeds.combined = [message]; assert.equal(normalizeScoringPassFeeds(game, feeds).outcomes.length, 1);
  message.time.period = 2; assert.equal(normalizeScoringPassFeeds(game, feeds).outcomes.length, 0);
  message.time.period = 1; message.details.game.id.nbaId = '0022600342';
  assert.equal(normalizeScoringPassFeeds(game, feeds).outcomes.length, 0);
});

test('cache publishes exact player zeros and evidence; source corrections invalidate it', () => {
  const { game, feeds } = rawFixture(); game.gameStatus = 3;
  const input = normalizeScoringPassFeeds(game, feeds);
  const downloads = Object.fromEntries(['passes', 'dribbles', 'shots', 'combined'].map(n => [n, { status: 200, reason: 'idle', trailingBytes: 0 }]));
  const report = createScoringPassReport(game, input, downloads);
  assert.equal(report.events.length, 2);
  const result = applyScoringPassReport(game, report);
  assert.deepEqual(result.boxScore.away.players.map(p => p.scoringPasses), [1, 1, 0]);
  assert.equal(result.boxScore.home.players[0].scoringPasses, 0);
  assert.equal(result.nbaScoringPasses.events.length, 2);
  assert.equal(game.boxScore.home.players[0].scoringPasses, undefined);
  const changed = structuredClone(game); changed.playByPlayActions[0].shotResult = 'Made';
  assert.equal(applyScoringPassReport(changed, report), changed);
  const invalid = structuredClone(report); invalid.events.push(invalid.events[0]);
  assert.equal(applyScoringPassReport(game, invalid), game);
});

test('missing outcome timing, partial stream, failed fetch, missing period or live game never publishes zero', () => {
  for (const mutate of [
    (g, i) => { i.coverage.timedFga = 0; },
    (g, i) => { i.coverage.officialFtOpportunities = 1; },
    (g, i) => { i.coverage.invalidDribbleRecords = 1; },
    (g, i) => { i.coverage.invalidPassRecords = 1; },
    (g, i, d) => { d.passes.reason = 'time-limit'; },
    (g, i, d) => { d.dribbles.trailingBytes = 5; },
    (g, i, d) => { d.shots.status = 401; },
    (g, i) => { i.dribbles = []; },
    g => { g.gameStatus = 2; },
    g => { g.segmentDataQuality = { source: 'period' }; },
  ]) {
    const { game, feeds } = rawFixture(); game.gameStatus = 3;
    const input = normalizeScoringPassFeeds(game, feeds);
    const downloads = Object.fromEntries(['passes', 'dribbles', 'shots', 'combined'].map(n => [n, { status: 200, reason: 'idle', trailingBytes: 0 }]));
    mutate(game, input, downloads);
    assert.equal(createScoringPassReport(game, input, downloads), null);
  }
});
