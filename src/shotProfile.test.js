import test from 'node:test';
import assert from 'node:assert/strict';
import { rimShootingFouls, shotProfileMetrics, shotProfileRows } from './shotProfile.js';

test('rim foul opportunities change all rate denominators, not official shooting efficiency', () => {
  const metrics = shotProfileMetrics({ rimFieldGoalsMade: 15, rimFieldGoalsAttempted: 21,
    midFieldGoalsMade: 8, midFieldGoalsAttempted: 15, threePointersMade: 5, threePointersAttempted: 10 },
  { catchAndShoot3FGMade: 4, catchAndShoot3FGAttempted: 8 }, { rim: 4, unlocated: 0 });
  assert.equal(metrics.denominator, 50);
  assert.deepEqual(metrics.rates, [50, 30, 20, 16]);
  assert.equal(metrics.details[0], '15/21 (4 SF)');
  assert.equal(metrics.details[3], '4/8');
  assert.equal(metrics.efficiency[0], 15 / 21 * 100);
  assert.equal(metrics.efficiency[3], 50);
  const rows = shotProfileRows(metrics, metrics);
  assert.equal(rows.profile[3].label, 'C&S 3P Rate');
  assert.equal(rows.efficiency[3].awayValue, 50);
});

test('rounded exclusive rates sum to 100 while C&S overlaps', () => {
  const metrics = shotProfileMetrics({ rimFieldGoalsAttempted: 1, midFieldGoalsAttempted: 1, threePointersAttempted: 1 },
    { catchAndShoot3FGAttempted: 1 });
  assert.deepEqual(metrics.rates.slice(0, 3), [33.4, 33.3, 33.3]);
  assert.equal(metrics.rates.slice(0, 3).reduce((a,b) => a + Math.round(b * 10), 0), 1000);
  assert.deepEqual(shotProfileMetrics().rates, [0, 0, 0, 0]);
});

test('fouls join exact identity, deduplicate and omit and-ones and three-shot fouls', () => {
  const foul = (n, qualifiers = ['2freethrow']) => ({ actionNumber: n, period: 1, actionType: 'foul', descriptor: 'shooting',
    teamId: 2, possession: 1, foulDrawnPersonId: 11, qualifiers });
  const row = (n, extra = {}) => ({ gameId: '0022600368', actionNum: n, period: 1, teamId: 1,
    shooterId: 11, shotDistance: 2, ...extra });
  const actions = [foul(1), foul(1), foul(2, ['1freethrow']), foul(3, ['3freethrow']), foul(4), foul(5), foul(6)];
  const result = rimShootingFouls({ gameId: '0022600368', actions, teamId: 1,
    locations: [row(1), row(4, { period: 2 }), row(5, { shooterId: 12 }), row(6, { shotDistance: 10 })] });
  assert.deepEqual(result, { rim: 1, unlocated: 2 });
  assert.deepEqual(rimShootingFouls({ gameId: '0022600368', actions, teamId: 2, locations: [row(1)] }), { rim: 0, unlocated: 0 });
});
