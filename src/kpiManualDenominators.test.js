import test from 'node:test';
import assert from 'node:assert/strict';
import { applyManualKpiDenominators, manualKpiPlayerKey, manualKpiStorageKey, parseManualKpiCount } from './kpiManualDenominators.js';

const fixture = () => ({ finishingPossessions: { rows: [
  { id: 'a', player: '#3 YOUNG', values: { defShotAttempts: 999, dreb: 5 } },
  { id: 'b', player: '#20 SARR', values: { defShotAttempts: 999, dreb: 4 } },
], totals: { defShotAttempts: 999, dreb: 9 } } });
test('manual denominators override XML and sum only when every player has a valid entry', () => {
  const report = fixture();
  const before = structuredClone(report);
  const entries = { '#3 YOUNG': { 'finishingPossessions.defShotAttempts': 71 } };
  let result = applyManualKpiDenominators(report, entries);
  assert.equal(result.finishingPossessions.rows[0].values.defShotAttempts, 71);
  assert.equal(result.finishingPossessions.rows[1].values.defShotAttempts, undefined);
  assert.equal(result.finishingPossessions.totals.defShotAttempts, undefined);
  assert.equal(result.finishingPossessions.totals.dreb, 9);
  entries['#20 SARR'] = { 'finishingPossessions.defShotAttempts': 0 };
  result = applyManualKpiDenominators(report, entries);
  assert.equal(result.finishingPossessions.totals.defShotAttempts, 71);
  assert.equal(result.finishingPossessions.rows[1].values.defShotAttempts, 0);
  assert.deepEqual(report, before);
  report.finishingPossessions.rows.reverse();
  assert.equal(applyManualKpiDenominators(report, entries).finishingPossessions.rows[1].values.defShotAttempts, 71);
});
test('entry identity survives NBA mapping/row order changes; game scopes differ and blanks are not zero', () => {
  assert.equal(manualKpiPlayerKey(' #3  Young '), '#3 YOUNG');
  assert.notEqual(manualKpiStorageKey('one'), manualKpiStorageKey('two'));
  assert.equal(parseManualKpiCount('0'), 0);
  assert.equal(parseManualKpiCount('71'), 71);
  for (const invalid of ['', '-1', '1.5', '1e2', 'NaN', Infinity, null]) assert.equal(parseManualKpiCount(invalid), undefined);
});
