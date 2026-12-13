import test from 'node:test';
import assert from 'node:assert/strict';
import { populateKpiPlayers, hasKpiMinutes, filterRemovedKpiPlayers } from './kpiReportPlayers.js';
import { applyManualKpiDenominators, manualKpiEntryKey } from './kpiManualDenominators.js';
const game = { gameId: '0022601218', homeTeam: { teamId: 1610612764 }, awayTeam: { teamId: 1 },
  boxScore: { home: { players: [
    { personId: 42, firstName: 'Trae', familyName: 'Young', jerseyNum: '3', minutes: 'PT10M00S' },
    { personId: 43, firstName: 'Alex', familyName: 'Sarr', jerseyNum: '20', played: false, minutes: 'PT00M00S' },
  ] }, away: { players: [{ personId: 90, firstName: 'Opponent', familyName: 'Player' }] } } };
test('the matching full game box score seeds all four reports, excluding players without minutes', () => {
  const report = populateKpiPlayers({}, game, game.gameId);
  for (const key of ['finishingPossessions', 'creatingAdvantages', 'defensiveActivity', 'totals']) {
    assert.deepEqual(report[key].rows.map(r => r.player), ['#3 YOUNG']);
    assert.deepEqual(report[key].rows.map(r => r.nbaPlayerId), ['42']);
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

test('zero, missing and DNP minutes are excluded while even a fractional played second counts', () => {
  for (const minutes of [undefined, null, '', 'PT00M00.00S', '0:00', 0, 'DNP', 'PT', 'bad']) assert.equal(hasKpiMinutes(minutes), false);
  for (const minutes of ['PT00M00.25S', 'PT1M', '0:01', 0.5]) assert.equal(hasKpiMinutes(minutes), true);
  const report = { finishingPossessions: { rows: [
    { id: 'active', player: 'Guard', nbaPlayerId: '42' },
    { id: 'dnp', player: 'Center', nbaPlayerId: '43' },
  ] } };
  assert.deepEqual(populateKpiPlayers(report, game, game.gameId, false).finishingPossessions.rows.map(r => r.id), ['active']);
});

test('shared player removals filter all four tables across renamed XML labels and keep saved counts for restore', () => {
  const entries = { 'NBA:42': { 'player.hidden': 1, 'creatingAdvantages.possessions': 85 } };
  const seed = populateKpiPlayers({}, game, game.gameId);
  for (const section of Object.keys(seed)) assert.equal(filterRemovedKpiPlayers(seed, entries)[section].rows.length, 0);
  const renamed = populateKpiPlayers({ creatingAdvantages: { rows: [{ player: '#3 YOUNG', nbaPlayerId: '42' }] } }, game, game.gameId, false);
  assert.equal(filterRemovedKpiPlayers(renamed, entries).creatingAdvantages.rows.length, 0);
  entries['NBA:42']['player.hidden'] = 0;
  const restored = applyManualKpiDenominators(filterRemovedKpiPlayers(renamed, entries), entries);
  assert.equal(restored.creatingAdvantages.rows[0].values.possessions, 85);
  assert.equal(filterRemovedKpiPlayers(seed, {}).creatingAdvantages.rows.length, 1);
});
