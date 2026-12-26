import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchNbaKickaheads, normalizeNbaKickaheads } from '../supabase/functions/game-metadata/nbaKickaheads.js';
import { nbaKickaheadCount } from './nbaKickaheads.js';
const game = { gameId: '0022600368', gameStatus: 3, period: 4, seasonYear: '2026-27', seasonType: 'Regular Season',
  awayTeam: { teamId: 1 }, homeTeam: { teamId: 2 } };
const totalRow = (teamId, total, passes = 100) => ({ gameId: game.gameId, teamId, stats: { PASS_PITCH_AHEAD: total, PASS: passes } });
const totals = { teams: [totalRow(1, 3), totalRow(2, 0)] };
const events = { meta: { rowsReturned: 3 }, players: [1,2,3].map(period => ({ gameId: game.gameId, teamId: 1, period, stats: { PASS_PITCH_AHEAD: 1 } })) };

test('official pitch-ahead totals and reconciled segments retain zero and add correctly', () => {
  const report = normalizeNbaKickaheads(game, totals, events);
  assert.equal(nbaKickaheadCount(report, 1), 3);
  assert.equal(nbaKickaheadCount(report, 2), 0);
  assert.equal(nbaKickaheadCount(report, 1, 'q1'), 1);
  assert.equal(nbaKickaheadCount(report, 1, 'q4'), 0);
  assert.equal(nbaKickaheadCount(report, 1, 'first-half'), 2);
  assert.equal(nbaKickaheadCount(report, 1, 'second-half'), 1);
  assert.equal(nbaKickaheadCount(report, 1, 'q1-q3'), 3);
});

test('missing, partial or contradictory events preserve full totals without inventing segment counts', () => {
  for (const payload of [null, { ...events, players: events.players.slice(1) },
    { ...events, meta: { rowsReturned: 4 } }, { ...events, players: events.players.map(r => ({ ...r, period: 5 })) }]) {
    const report = normalizeNbaKickaheads(game, totals, payload);
    assert.equal(nbaKickaheadCount(report, 1), 3);
    assert.equal(nbaKickaheadCount(report, 1, 'q1'), null);
  }
});

test('missing or invalid tracking is unavailable rather than a false zero', () => {
  for (const row of [totalRow(1, null), totalRow(1, -1), totalRow(1, 1.5), totalRow(1, 0, 0), { ...totalRow(1, 3), gameId: '0022600999' }]) {
    assert.equal(nbaKickaheadCount(normalizeNbaKickaheads(game, { teams: [row] }, events), 1), null);
  }
  assert.equal(normalizeNbaKickaheads(game, { teams: [totals.teams[0], totals.teams[0]] }, events), null);
});

test('NBA requests use the provider metric and optional event failure does not hide the total', async () => {
  const requests = [];
  const report = await fetchNbaKickaheads(game, 'test-only', async (url, options) => {
    requests.push(url); assert.equal(url.origin, 'https://api.nba.com'); assert.equal(options.redirect, 'error');
    return url.pathname.endsWith('/game/team') ? Response.json(totals) : new Response('', { status: 401 });
  });
  assert.equal(nbaKickaheadCount(report, 1), 3);
  assert.equal(requests.find(u => u.pathname.endsWith('/game/team')).searchParams.get('Measures'), 'TWH_PASS_PITCH_AHEAD,TWH_PASS');
  assert.equal(requests.find(u => u.pathname.endsWith('/event/player')).searchParams.get('Events'), 'PASS_PITCH_AHEAD');
  assert.equal(await fetchNbaKickaheads({ ...game, gameStatus: 2 }, 'test-only', () => { throw new Error('unexpected'); }), null);
});
