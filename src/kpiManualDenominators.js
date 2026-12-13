import { KPI_REPORT_SECTIONS } from './kpiReportDefinitions.js';

export const manualKpiPlayerKey = player => String(player || '').trim().replace(/\s+/g, ' ').toUpperCase();
// Retain existing name-keyed cells; new cells use stable NBA identity so an
// XML's display label can change without losing advance entries.
export function manualKpiEntryKey(row, entries, column) {
  const nameKeys = [row.player, ...(row.manualPlayerAliases || [])].map(manualKpiPlayerKey);
  const nbaKey = /^\d+$/.test(String(row.nbaPlayerId ?? '')) ? `NBA:${row.nbaPlayerId}` : '';
  const keys = [...new Set([nbaKey, ...nameKeys].filter(Boolean))];
  return keys.find(key => Object.hasOwn(entries[key] || {}, column)) || nbaKey || nameKeys[0];
}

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
      const values = { ...row.values };
      for (const column of columns) values[column.key] = parseManualKpiCount(entries[manualKpiEntryKey(row, entries, `${section.key}.${column.key}`)]?.[`${section.key}.${column.key}`] ?? '');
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
