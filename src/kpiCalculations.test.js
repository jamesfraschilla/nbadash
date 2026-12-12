import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateKpiReport, formatKpiCalculation } from './kpiCalculations.js';
import { kpiReferenceReport } from '../tests/fixtures/kpiReferenceReport.js';
import { applyOfficialKpiStats } from './kpiOfficialStats.js';

test('all nine player ratings and team totals reproduce the reference tables without intermediate rounding', () => {
  const { report, expected } = kpiReferenceReport();
  const before = structuredClone(report);
  const result = calculateKpiReport(report);
  for (const row of result.totals.rows) assert.deepEqual(['finishPossessions','createAndKeepAdvantage','makeThemFeelUs','totalRating'].map(key => formatKpiCalculation('totals', key, row.values[key])), expected[row.player], row.player);
  assert.equal(result.finishingPossessions.totals.defTotal, 116);
  assert.equal(result.finishingPossessions.totals.offTotal, 26);
  assert.equal(result.creatingAdvantages.totals.totalScore, 155);
  assert.equal(result.defensiveActivity.totals.totalScore, 13);
  assert.deepEqual(Object.entries(result.totals.totals).map(([key, value]) => formatKpiCalculation('totals', key, value)), ['0.14','0.25','0.02','0.42']);
  assert.deepEqual(report, before);
});

test('missing NBA HA keeps dependent scores pending while blank NSB adds no penalty', () => {
  const { report } = kpiReferenceReport();
  delete report.creatingAdvantages.rows[0].values.ha;
  delete report.defensiveActivity.rows[0].values.nsb;
  const result = calculateKpiReport(report);
  assert.equal(result.creatingAdvantages.rows[0].values.totalScore, undefined);
  assert.deepEqual(result.creatingAdvantages.rows[0].calculationMissing.totalScore, ['HA']);
  assert.equal(result.defensiveActivity.rows[0].values.nsb, undefined);
  assert.equal(result.defensiveActivity.rows[0].values.totalScore, -4);
  assert.deepEqual(result.defensiveActivity.rows[0].calculationMissing.totalScore, []);
  assert.equal(result.creatingAdvantages.totals.totalScore, undefined);
  assert.equal(result.totals.rows[0].values.totalRating, undefined);
  assert.equal(result.finishingPossessions.rows[0].values.defTotal, 15);
  assert.equal(result.totals.rows[1].values.totalRating > 0.74, true);
});

test('missing and zero denominators keep rates pending while weighted scores remain available', () => {
  const { report } = kpiReferenceReport();
  report.finishingPossessions.rows[0].values.defShotAttempts = undefined;
  report.finishingPossessions.rows[0].values.offShotAttempts = 0;
  const result = calculateKpiReport(report);
  assert.equal(result.finishingPossessions.rows[0].values.defTotal, 15);
  assert.equal(result.finishingPossessions.rows[0].values.offTotal, -3);
  assert.equal(result.finishingPossessions.rows[0].values.totalRebScore, undefined);
  assert.equal(result.finishingPossessions.totals.defRatingPerAttempt, undefined);
  assert.ok(result.finishingPossessions.rows[0].calculationMissing.offRatingPerAttempt.includes('positive Offense Shot Att #'));
});

test('aggregate ratings use total numerators and denominators rather than averaging player ratings', () => {
  const { report } = kpiReferenceReport();
  const result = calculateKpiReport(report);
  assert.equal(result.creatingAdvantages.totals.ratingPerPossession, 155 / 610);
  assert.equal(result.finishingPossessions.totals.totalRebScore, (116 / 505 + 26 / 435) / 2);
  assert.notEqual(result.creatingAdvantages.totals.ratingPerPossession, result.creatingAdvantages.rows.reduce((sum, row) => sum + row.values.ratingPerPossession, 0) / 9);
});

test('official-source resolution cannot leak XML HA values into calculated totals', () => {
  const { report } = kpiReferenceReport();
  report.creatingAdvantages.rows[0].values.ha = 999;
  const result = calculateKpiReport(applyOfficialKpiStats(report, null, '0022601218'));
  assert.equal(result.creatingAdvantages.rows[0].values.totalScore, undefined);
  assert.ok(result.creatingAdvantages.rows[0].calculationMissing.totalScore.includes('HA'));
});

 test('blank NSB stays blank and contributes zero; explicit NSB is subtracted in player and team scores', () => {
  const { report } = kpiReferenceReport();
  for (const row of report.defensiveActivity.rows) delete row.values.nsb;
  let result = calculateKpiReport(report);
  assert.equal(result.defensiveActivity.totals.nsb, undefined);
  assert.equal(result.defensiveActivity.totals.totalScore, 13);
  assert.equal(result.defensiveActivity.rows[0].values.totalScore, -4);
  report.defensiveActivity.rows[0].values.nsb = 2;
  result = calculateKpiReport(report);
  assert.equal(result.defensiveActivity.rows[0].values.totalScore, -6);
  assert.equal(result.defensiveActivity.rows[1].values.nsb, undefined);
  assert.equal(result.defensiveActivity.totals.nsb, 2);
  assert.equal(result.defensiveActivity.totals.totalScore, 11);
  report.defensiveActivity.rows[0].values.nsb = -1;
  result = calculateKpiReport(report);
  assert.equal(result.defensiveActivity.rows[0].values.totalScore, undefined);
  assert.equal(result.defensiveActivity.totals.totalScore, undefined);
});

test('a duplicate NBA player mapping cannot bypass official-source protections in calculated team totals', () => {
  const { report } = kpiReferenceReport();
  report.finishingPossessions.rows[0].nbaPlayerId = 42;
  report.finishingPossessions.rows[1].nbaPlayerId = 42;
  const result = calculateKpiReport(report);
  assert.equal(result.finishingPossessions.totals.dreb, undefined);
  assert.equal(result.finishingPossessions.totals.defTotal, undefined);
  assert.equal(result.totals.totals.finishPossessions, undefined);
  assert.match(result.finishingPossessions.calculationWarning, /same NBA player/);
});
