import { segmentPeriods } from './segmentStats.js';

export function nbaKickaheadCount(report, teamId, segment = 'all') {
  if (!['nba-querytool-pitch-ahead', 'nba-tracking-kickaheads'].includes(report?.source)) return null;
  const row = report.teams?.[String(teamId)];
  if (!Number.isInteger(row?.total) || row.total < 0) return null;
  if (segment === 'all') return row.total;
  if (!row.periods) return null;
  const include = segmentPeriods(segment);
  return Object.entries(row.periods).reduce((sum, [period, count]) => sum + (include(Number(period)) ? count : 0), 0);
}
