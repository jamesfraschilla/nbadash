import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeNbaShotProfileFouls, fetchNbaShotProfileFouls } from '../supabase/functions/game-metadata/nbaShotProfileFouls.js';
import { rimShootingFouls } from './shotProfile.js';
const game = { gameId: '0022600368', gameStatus: 3, awayTeam: { teamId: 1 }, homeTeam: { teamId: 2 },
  boxScore: { away: { players: [{ personId: 11 }] }, home: { players: [{ personId: 22 }] } },
  playByPlayActions: [{ actionNumber: 9, actionType: 'foul', descriptor: 'shooting', period: 1, clock: 'PT11M41.00S',
    teamId: 2, possession: 1, personId: 22, foulDrawnPersonId: 11, qualifiers: ['2freethrow'] }] };
const row = { Game_id: game.gameId, Event_Num: 9, Msg_type: 6, Action_Type: 2, Period: 1, Game_clock: '11:41',
  Team_id: 2, Person_id: 22, Person_id2: 11, LocationX: 0, LocationY: 30 };

test('NBA legacy foul coordinates join exact NBA identities and use tenths of a foot', () => {
  const locations = normalizeNbaShotProfileFouls(game, [row]);
  assert.equal(locations[0].shotDistance, 3);
  assert.equal(locations[0].source, 'nba-stats-events');
  assert.deepEqual(rimShootingFouls({ gameId: game.gameId, actions: game.playByPlayActions, teamId: 1, locations }), { rim: 1, unlocated: 0 });
});

test('wrong game, period, clock, people, team and missing/sentinel coordinates are rejected', () => {
  for (const patch of [{ Game_id: '0022600358' }, { Period: 2 }, { Game_clock: '10:41' }, { Person_id: 23 },
    { Person_id2: 12 }, { Team_id: 1 }, { Action_Type: 1 }, { LocationX: null }, { LocationY: '' },
    { LocationX: 0, LocationY: -80 }]) assert.deepEqual(normalizeNbaShotProfileFouls(game, [{ ...row, ...patch }]), []);
  assert.deepEqual(normalizeNbaShotProfileFouls(game, [row, { ...row, LocationX: 40 }]), []);
  assert.equal(normalizeNbaShotProfileFouls(game, [row, row]).length, 1);
});

test('only official NBA host receives the API key; failed optional feed remains unavailable', async () => {
  const requests = [];
  const result = await fetchNbaShotProfileFouls(game, 'test-only', async (url, options) => {
    requests.push([url, options]); return new Response(JSON.stringify([row]), { status: 200 });
  });
  assert.equal(result.source, 'nba-stats-events');
  assert.equal(new URL(requests[0][0]).origin, 'https://api.nba.com');
  assert.equal(requests[0][1].headers['X-NBA-Api-Key'], 'test-only');
  assert.equal(requests[0][1].redirect, 'error');
  assert.equal(await fetchNbaShotProfileFouls({ ...game, gameId: '0022600999' }, 'test-only', async () => new Response('', { status: 401 })), null);
});
