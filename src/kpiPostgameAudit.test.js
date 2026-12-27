import test from 'node:test';
import assert from 'node:assert/strict';
import { auditTraditionalKpiCounts, previousNbaDate } from './kpiPostgameAudit.js';

test('morning refresh selects the previous Eastern calendar date across midnight, DST and year boundaries', () => {
  assert.equal(previousNbaDate(new Date('2026-12-27T10:00:00Z')), '2026-12-26');
  assert.equal(previousNbaDate(new Date('2026-07-04T09:00:00Z')), '2026-07-03');
  assert.equal(previousNbaDate(new Date('2027-01-01T10:00:00Z')), '2026-12-31');
  assert.equal(previousNbaDate(new Date('2026-03-08T09:00:00Z')), '2026-03-07');
  assert.equal(previousNbaDate(new Date('2026-11-01T10:00:00Z')), '2026-10-31');
  assert.equal(previousNbaDate(new Date('2026-12-27T02:00:00Z')), '2026-12-25');
});
test('postgame recount audits individuals, excludes team-only events, and detects contradictory counts and duplicate plays', () => {
  const player = { personId: 11, name: 'Player', reboundsDefensive: 1, reboundsOffensive: 0, assists: 1, turnovers: 0, steals: 1, blocks: 0 };
  const game = { gameStatus: 3, homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 }, boxScore: { home: { players: [player] }, away: { players: [] } },
    playByPlayActions: [
      { actionNumber: 1, personId: 11, teamId: 1, actionType: 'rebound', subType: 'defensive' },
      { actionNumber: 2, personId: 99, teamId: 1, actionType: '2pt', shotResult: 'Made', assistPersonId: 11 },
      { actionNumber: 3, personId: 11, teamId: 1, actionType: 'steal' },
      { actionNumber: 4, personId: 1, teamId: 1, actionType: 'turnover' },
      { actionNumber: 5, personId: 1, teamId: 1, actionType: 'rebound', subType: 'offensive' },
    ] };
  assert.equal(auditTraditionalKpiCounts(game).checks, 6);
  assert.deepEqual(auditTraditionalKpiCounts(game).mismatches, []);
  player.blocks = 1;
  assert.equal(auditTraditionalKpiCounts(game).mismatches[0].field, 'blocks');
  game.playByPlayActions.push(game.playByPlayActions[0]);
  assert.deepEqual(auditTraditionalKpiCounts(game).duplicateActions, [1]);
  assert.equal(auditTraditionalKpiCounts({ ...game, gameStatus: 2 }), null);
});
