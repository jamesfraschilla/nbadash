import test from 'node:test';
import assert from 'node:assert/strict';
import { captureTrackedPeriodSnapshots, runTrackedPeriodCapture, finalSnapshotsCurrent, isTrackedSnapshotGame } from '../supabase/functions/_shared/trackedPeriodSnapshots.js';
import { trackedLiveSegment } from '../supabase/functions/_shared/trackedLiveSegment.js';
import { kpiImportNames, buildXmlKpiReport } from './kpiXml.js';
const fixture = () => ({ gameId: '0022600342', gameStatus: 2, period: 2, gameClock: '10:00', homeTeam: { teamId: 1610612764 }, awayTeam: { teamId: 2 },
  boxScore: { home: { totals: { points: 100 }, players: [{ personId: 11, points: 100 }] }, away: { totals: {}, players: [] } }, playByPlayActions: [
    { period: 1, actionNumber: 1, clock: '12:00', actionType: 'period', subType: 'start', scoreHome: '0', scoreAway: '0' },
    { period: 1, actionNumber: 2, clock: '1:00', actionType: '2pt', teamId: 1610612764, personId: 11, shotResult: 'Made', scoreHome: '2', scoreAway: '0' },
    { period: 1, actionNumber: 3, clock: '0:00', actionType: 'period', subType: 'end', scoreHome: '2', scoreAway: '0' },
    { period: 2, actionNumber: 4, clock: '10:00', actionType: '3pt', teamId: 2, personId: 22, shotResult: 'Made', scoreHome: '2', scoreAway: '3' },
  ] });
function memoryStore() { const rows = []; return { rows, read: async () => rows, write: async batch => { for (const row of batch) { const i = rows.findIndex(x => x.period === row.period && x.team_id === row.team_id); if (i < 0) rows.push(row); else rows[i] = row; } return batch.length; } }; }
test('live capture stores only completed periods and is idempotent; bad scores preserve good rows', async () => {
  const store = memoryStore(), game = fixture();
  assert.deepEqual(await captureTrackedPeriodSnapshots(game, store), { verified: 2, written: 2 });
  assert.equal(store.rows[0].totals.points, 2);
  assert.deepEqual(await captureTrackedPeriodSnapshots(game, store), { verified: 2, written: 0 });
  game.playByPlayActions[2].scoreHome = '8';
  await assert.rejects(captureTrackedPeriodSnapshots(game, store), /Cannot verify/);
  assert.equal(store.rows[0].totals.points, 2);
});
test('late live requests cannot overwrite reconciled final snapshots and partial finals are not current', async () => {
  const store = memoryStore(), game = fixture(); await captureTrackedPeriodSnapshots(game, store);
  store.rows.forEach(row => { row.totals._gameStatus = 3; });
  assert.deepEqual(await captureTrackedPeriodSnapshots(game, store), { verified: 2, written: 0 });
  assert.equal(finalSnapshotsCurrent(store.rows, { ...game, gameStatus: 3 }), false);
  assert.equal(finalSnapshotsCurrent(store.rows, { ...game, gameStatus: 3, period: 1 }), true);
});
test('Washington and Capital City capture independently of other games and failed league feeds', async () => {
  const was = fixture(), ccg = { ...fixture(), gameId: '2052600010', homeTeam: { teamId: 1612709928 } };
  ccg.playByPlayActions = ccg.playByPlayActions.map(a => ({ ...a, teamId: a.teamId === 1610612764 ? 1612709928 : a.teamId }));
  assert.equal(isTrackedSnapshotGame(ccg), true);
  const report = await runTrackedPeriodCapture({ fetchScoreboard: async (date, league) => { if (league === '20') throw new Error('source unavailable'); return [was, { ...was, gameId: '0022600002', homeTeam: { teamId: 9 } }]; }, fetchGame: async id => { assert.equal(id, was.gameId); return was; }, store: memoryStore() });
  assert.equal(report.games.length, 1); assert.equal(report.games[0].written, 2); assert.equal(report.errors.length, 2);
  assert.equal((await captureTrackedPeriodSnapshots(ccg, memoryStore())).written, 2);
});
test('live segment uses period PBP rather than full-game totals, leaving final and unrelated games untouched', () => {
  const game = fixture(); game.boxScore.home.players.push({ personId: 99, firstName: 'Bench', points: 30, offensiveRating: 140 });
  const segment = trackedLiveSegment(game, 'Q1');
  assert.equal(segment.boxScore.home.totals.points, 2);
  assert.equal(segment.boxScore.home.players[0].points, 2);
  assert.equal(segment.boxScore.home.players[1].points, undefined);
  assert.equal(segment.boxScore.home.players[1].offensiveRating, undefined);
  assert.equal(segment.segmentDataQuality.officialPossessions, false);
  assert.deepEqual(segment.segmentDataQuality.verifiedPeriods, [1]);
  const final = { ...game, gameStatus: 3 }; assert.equal(trackedLiveSegment(final, 'Q1'), final);
  const other = { ...game, homeTeam: { teamId: 9 } }; assert.equal(trackedLiveSegment(other, 'Q1'), other);
});
test('opponent XML placeholder never becomes a player row or contributes KPI counts', () => {
  const upload = { playerField: 'Player', metricField: 'Stat', parsed: { instances: [
    { id: '1', fields: { Player: ['Charlotte Hornets Player'], Stat: ['Box Out'] } },
    { id: '2', fields: { Player: ['#20 SARR'], Stat: ['Box Out'] } },
  ] } };
  assert.deepEqual(kpiImportNames(upload), ['#20 SARR']);
  assert.deepEqual(buildXmlKpiReport(upload, fixture()).finishingPossessions.rows.map(r => r.player), ['#20 SARR']);
});
