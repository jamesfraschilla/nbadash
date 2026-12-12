import { KPI_REPORT_SECTIONS } from './kpiReportDefinitions.js';

const definitions = Object.fromEntries(KPI_REPORT_SECTIONS.map(s => [s.key, s]));
const count = value => Number.isSafeInteger(value) && value >= 0;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const unique = values => [...new Set(values)];
const blank = value => value == null || value === '';
const optionalNsb = (section, key, value) => section === 'defensiveActivity' && key === 'nsb' && blank(value);
const label = (section, key) => {
  const column = definitions[section].columns.find(c => c.key === key);
  return [column?.context, column?.label || key].filter(Boolean).join(' ');
};
function calculateSection(section, input) {
  const values = { ...input }, missing = {};
  const weighted = (key, fields) => {
    const columns = definitions[section].columns.filter(c => c.weight && (!fields || fields.includes(c.key)));
    missing[key] = columns.filter(c => !count(values[c.key]) && !optionalNsb(section, c.key, values[c.key])).map(c => label(section, c.key));
    values[key] = missing[key].length ? undefined : columns.reduce((sum, c) => sum + (optionalNsb(section, c.key, values[c.key]) ? 0 : values[c.key]) * Number(c.weight.replace('−', '-')), 0);
  };
  const ratio = (key, score, denominator) => {
    missing[key] = [...missing[score]];
    if (!count(values[denominator])) missing[key].push(label(section, denominator));
    else if (!values[denominator]) missing[key].push(`positive ${label(section, denominator)}`);
    values[key] = missing[key].length ? undefined : values[score] / values[denominator];
  };
  if (section === 'finishingPossessions') {
    weighted('defTotal', ['dreb', 'boxOut', 'opponentOreb', 'missedBoxOut']);
    weighted('offTotal', ['oreb', 'crashImpact', 'stay']);
    ratio('defRatingPerAttempt', 'defTotal', 'defShotAttempts');
    ratio('offRatingPerAttempt', 'offTotal', 'offShotAttempts');
    missing.totalRebScore = unique([...missing.defRatingPerAttempt, ...missing.offRatingPerAttempt]);
    values.totalRebScore = missing.totalRebScore.length ? undefined : (values.defRatingPerAttempt + values.offRatingPerAttempt) / 2;
  } else {
    weighted('totalScore');
    ratio('ratingPerPossession', 'totalScore', 'possessions');
  }
  return { values, calculationMissing: missing };
}
const summaryFields = {
  finishPossessions: ['finishingPossessions', 'totalRebScore'],
  createAndKeepAdvantage: ['creatingAdvantages', 'ratingPerPossession'],
  makeThemFeelUs: ['defensiveActivity', 'ratingPerPossession'],
};

// Derived only after NBA-owned counts and manually entered denominators have
// been resolved. Blank NSB means no penalty, without filling the displayed cell.
// Other missing counts remain pending. Round for display
// only, so combined ratings use the original precision.
export function calculateKpiReport(report) {
  const result = { ...report };
  for (const section of KPI_REPORT_SECTIONS.filter(s => s.key !== 'totals')) {
    const data = report[section.key] || {};
    const rows = (data.rows || []).map(row => ({ ...row, ...calculateSection(section.key, row.values || {}) }));
    const totals = { ...data.totals };
    const identities = rows.map(row => String(row.nbaPlayerId || '')).filter(Boolean);
    const duplicatePlayers = new Set(identities).size !== identities.length;
    for (const column of section.columns.filter(c => !c.emphasis)) {
      const explicit = rows.filter(row => !blank(row.values[column.key]));
      if (section.key === 'defensiveActivity' && column.key === 'nsb') {
        totals.nsb = !duplicatePlayers && explicit.length && explicit.every(row => count(row.values.nsb))
          ? explicit.reduce((sum, row) => sum + row.values.nsb, 0) : undefined;
      } else totals[column.key] = !duplicatePlayers && rows.length && rows.every(row => count(row.values[column.key]))
        ? rows.reduce((sum, row) => sum + row.values[column.key], 0) : undefined;
    }
    const calculated = calculateSection(section.key, totals);
    if (section.key === 'defensiveActivity' && rows.some(row => !blank(row.values.nsb) && !count(row.values.nsb))) {
      for (const key of ['totalScore', 'ratingPerPossession']) {
        calculated.values[key] = undefined;
        calculated.calculationMissing[key] = unique([...calculated.calculationMissing[key], 'valid NSB count']);
      }
    }
    if (duplicatePlayers) for (const column of section.columns.filter(c => c.emphasis)) {
      calculated.values[column.key] = undefined;
      calculated.calculationMissing[column.key] = ['unique NBA player matches'];
    }
    result[section.key] = { ...data, rows, totals: calculated.values, calculationMissing: calculated.calculationMissing,
      calculationWarning: duplicatePlayers ? 'Multiple rows match the same NBA player. Review the player matches before using team totals.' : '' };
  }
  const summary = (lookup, prior = {}) => {
    const values = { ...prior }, missing = {};
    for (const [field, [section, source]] of Object.entries(summaryFields)) {
      const row = lookup(section);
      values[field] = row?.values?.[source];
      missing[field] = finite(values[field]) ? [] : (row?.calculationMissing?.[source] || ['player data']).map(s => `${definitions[section].title}: ${s}`);
    }
    missing.totalRating = unique(Object.keys(summaryFields).flatMap(key => missing[key]));
    values.totalRating = missing.totalRating.length ? undefined : Object.keys(summaryFields).reduce((sum, key) => sum + values[key], 0);
    return { values, calculationMissing: missing };
  };
  const data = report.totals || {};
  const totalRows = (data.rows || []).map(row => ({ ...row, ...summary(section => result[section].rows.find(r => r.player === row.player), row.values) }));
  const combined = summary(section => ({ values: result[section].totals, calculationMissing: result[section].calculationMissing }), data.totals);
  result.totals = { ...data, rows: totalRows, totals: combined.values, calculationMissing: combined.calculationMissing };
  return result;
}

export function formatKpiCalculation(section, column, value) {
  if (!finite(value)) return '';
  const rating = section === 'totals' || ['defRatingPerAttempt', 'offRatingPerAttempt', 'totalRebScore', 'ratingPerPossession'].includes(column);
  if (!rating) return value;
  const rounded = Number(value.toFixed(2));
  return (Object.is(rounded, -0) ? 0 : rounded).toFixed(2);
}
