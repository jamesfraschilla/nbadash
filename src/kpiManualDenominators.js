import { KPI_REPORT_SECTIONS } from './kpiReportDefinitions.js';

export const manualKpiPlayerKey = player => String(player || '').trim().replace(/\s+/g, ' ').toUpperCase();
export const manualKpiStorageKey = gameId => `kpi-manual-denominators:v1:${gameId}`;
export function parseManualKpiCount(value) {
  if (value === '') return undefined;
  if (!/^\d+$/.test(String(value))) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : undefined;
}

export function applyManualKpiDenominators(report, entries = {}) {
  const result = { ...report };
  for (const section of KPI_REPORT_SECTIONS) {
    const columns = section.columns.filter(column => column.manual);
    if (!columns.length) continue;
    const data = report[section.key] || {};
    const rows = (data.rows || []).map(row => {
      const entry = entries[manualKpiPlayerKey(row.player)];
      const values = { ...row.values };
      for (const column of columns) values[column.key] = parseManualKpiCount(entry?.[`${section.key}.${column.key}`] ?? '');
      return { ...row, values };
    });
    const totals = { ...data.totals }, seasonAverage = { ...data.seasonAverage };
    for (const column of columns) {
      totals[column.key] = rows.length && rows.every(row => row.values[column.key] !== undefined)
        ? rows.reduce((sum, row) => sum + row.values[column.key], 0) : undefined;
      seasonAverage[column.key] = undefined;
    }
    result[section.key] = { ...data, rows, totals, seasonAverage };
  }
  return result;
}
