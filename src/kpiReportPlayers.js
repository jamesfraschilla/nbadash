import { kpiRoster } from './kpiXml.js';
import { KPI_REPORT_SECTIONS } from './kpiReportDefinitions.js';

// Only seed the report's existing team, from the full box score for this game.
export function populateKpiPlayers(report = {}, game, gameId, boxScoreFallback = true) {
  if (!gameId || String(game?.gameId) !== String(gameId) || game?.segmentDataQuality) return report;
  const roster = kpiRoster(game, report.teamId).filter(p => /^\d+$/.test(p.id) && p.name && p.name !== p.id);
  const result = { ...report };
  for (const section of KPI_REPORT_SECTIONS) {
    const data = report[section.key] || {};
    const existing = data.rows || [];
    const rows = existing.length || !boxScoreFallback ? existing : roster.map(p => ({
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
