import { manualKpiEntryKey } from './kpiManualDenominators.js';
import { kpiRoster } from './kpiXml.js';
import { KPI_REPORT_SECTIONS } from './kpiReportDefinitions.js';

export function hasKpiMinutes(minutes) {
  if (typeof minutes === 'number') return Number.isFinite(minutes) && minutes > 0;
  const value = String(minutes ?? '').trim();
  const iso = /^PT(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(value);
  if (iso) return Number(iso[1] || 0) * 60 + Number(iso[2] || 0) > 0;
  const clock = /^(\d+):(\d{2}(?:\.\d+)?)$/.exec(value);
  return Boolean(clock && Number(clock[2]) < 60 && Number(clock[1]) * 60 + Number(clock[2]) > 0);
}

// Only seed the report's existing team, from the full box score for this game.
export function populateKpiPlayers(report = {}, game, gameId, boxScoreFallback = true) {
  if (!gameId || String(game?.gameId) !== String(gameId) || game?.segmentDataQuality) return report;
  const roster = kpiRoster(game, report.teamId).filter(p => /^\d+$/.test(p.id) && p.name && p.name !== p.id);
  const activeRoster = roster.filter(p => hasKpiMinutes(p.minutes));
  const result = { ...report };
  for (const section of KPI_REPORT_SECTIONS) {
    const data = report[section.key] || {};
    const existing = (data.rows || []).filter(row => {
      const player = roster.find(p => p.id === String(row.nbaPlayerId));
      return !player || hasKpiMinutes(player.minutes);
    });
    const rows = existing.length || !boxScoreFallback ? existing : activeRoster.map(p => ({
      id: `nba-player-${p.id}`, player: p.jersey != null && p.jersey !== '' && p.familyName
        ? `#${p.jersey} ${p.familyName.toUpperCase()}` : p.name,
      nbaPlayerId: p.id, values: {},
    }));
    result[section.key] = { ...data, rows: rows.map(row => {
      const player = roster.find(p => p.id === String(row.nbaPlayerId));
      return player ? { ...row, manualPlayerAliases: [player.name,
        ...(player.jersey != null && player.familyName ? [`#${player.jersey} ${player.familyName}`] : [])] } : row;
    }) };
  }
  return result;
}

export const KPI_PLAYER_HIDDEN = 'player.hidden';
export const isKpiPlayerHidden = (row, entries = {}) => entries[manualKpiEntryKey(row, entries, KPI_PLAYER_HIDDEN)]?.[KPI_PLAYER_HIDDEN] === 1;
export function filterRemovedKpiPlayers(report, entries) {
  return { ...report, ...Object.fromEntries(KPI_REPORT_SECTIONS.map(section => [section.key, {
    ...report[section.key], rows: (report[section.key]?.rows || []).filter(row => !isKpiPlayerHidden(row, entries)),
  }])) };
}
