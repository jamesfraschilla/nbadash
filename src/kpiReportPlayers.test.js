import test from 'node:test';
import assert from 'node:assert/strict';
import { populateKpiPlayers } from './kpiReportPlayers.js';
import { applyManualKpiDenominators, manualKpiEntryKey } from './kpiManualDenominators.js';
const game = { gameId: '0022601218', homeTeam: { teamId: 1610612764 }, awayTeam: { teamId: 1 },
  boxScore: { home: { players: [
    { personId: 42, firstName: 'Trae', familyName: 'Young', jerseyNum: '3' },
    { personId: 43, firstName: 'Alex', familyName: 'Sarr', jerseyNum: '20', played: false },
  ] }, away: { players: [{ personId: 90, firstName: 'Opponent', familyName: 'Player' }] } } };
test('the matching full game box score seeds all four reports, including nonparticipants', () => {
  const report = populateKpiPlayers({}, game, game.gameId);
  for (const key of ['finishingPossessions', 'creatingAdvantages', 'defensiveActivity', 'totals']) {
    assert.deepEqual(report[key].rows.map(r => r.player), ['#3 YOUNG', '#20 SARR']);
    assert.deepEqual(report[key].rows.map(r => r.nbaPlayerId), ['42', '43']);
    assert.deepEqual(report[key].rows[0].values, {});
  }
  assert.deepEqual(populateKpiPlayers({}, game, 'other'), {});
  assert.deepEqual(populateKpiPlayers({}, { ...game, segmentDataQuality: {} }, game.gameId), {});
});
test('advance entries follow NBA identity into different XML labels; existing name keys and explicit blanks survive', () => {
  const seed = populateKpiPlayers({}, game, game.gameId);
  const column = 'creatingAdvantages.possessions';
  assert.equal(manualKpiEntryKey(seed.creatingAdvantages.rows[0], {}, column), 'NBA:42');
  const xml = { creatingAdvantages: { rows: [{ id: 'xml-0', player: 'Guard', nbaPlayerId: '42', values: {} }] } };
  const report = populateKpiPlayers(xml, game, game.gameId, false);
  assert.equal(report.creatingAdvantages.rows.length, 1);
  assert.equal(report.creatingAdvantages.rows[0].player, 'Guard');
  for (const key of ['NBA:42', 'TRAE YOUNG', '#3 YOUNG']) {
    const entries = { [key]: { [column]: 85 } };
    assert.equal(applyManualKpiDenominators(report, entries).creatingAdvantages.rows[0].values.possessions, 85);
    assert.equal(manualKpiEntryKey(report.creatingAdvantages.rows[0], entries, column), key);
  }
  assert.equal(applyManualKpiDenominators(report, { 'NBA:42': { [column]: null }, 'TRAE YOUNG': { [column]: 85 } }).creatingAdvantages.rows[0].values.possessions, undefined);
});
