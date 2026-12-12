import { buildBoxScoreClipIndex, boxScoreClipClock } from './boxScoreClips.js';
import { nbaClipsUrl } from './nbaClipsTrial.js';
import { KPI_REPORT_SECTIONS } from './kpiReportDefinitions.js';

const remaining = clock => {
  const m = /^(?:PT)?(\d+)(?:M|:)(\d+(?:\.\d+)?)(?:S)?$/.exec(String(clock || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const stops = new Set(['timeout', 'foul', 'freethrow', 'substitution', 'instantreplay', 'replay', 'period', 'status']);

// A game clock is not a video timestamp. Use an exact official event anchor or
// interpolate only a bracket whose wall-clock and game-clock durations agree.
export function createXmlKpiClipResolver(game) {
  const source = (game?.playByPlayActions || []).filter(a => /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(String(a.timeActual || '')))
    .map(action => ({ action, seconds: remaining(action.clock), instant: Date.parse(action.timeActual) }))
    .filter(a => Number.isFinite(a.seconds) && Number.isFinite(a.instant)).sort((a, b) => a.instant - b.instant);
  const cache = new Map();
  return event => {
  if (!event.validTiming || !Number.isFinite(event.seconds)) return null;
  const key = `${event.period}:${event.seconds}:${event.nbaPlayerId || ''}`;
  if (cache.has(key)) return cache.get(key);
  const timed = source.filter(a => Number(a.action.period) === event.period);
  let exact = timed.filter(a => Math.abs(a.seconds - event.seconds) < 0.01);
  const playerExact = exact.filter(({ action }) => event.nbaPlayerId && [action.personId, action.assistPersonId, action.stealPersonId, action.blockPersonId].some(id => String(id) === String(event.nbaPlayerId)));
  if (playerExact.length) exact = playerExact;
  let instant;
  if (exact.length) {
    if (exact.at(-1).instant - exact[0].instant > 2000) return null;
    instant = exact[0].instant;
  } else {
    for (let i = 1; i < timed.length; i++) {
      const a = timed[i - 1], b = timed[i];
      const elapsed = a.seconds - b.seconds;
      if (a.seconds <= event.seconds || b.seconds >= event.seconds || elapsed <= 0
        || stops.has(a.action.actionType) || stops.has(b.action.actionType)
        || Math.abs((b.instant - a.instant) / 1000 - elapsed) > 1) continue;
      instant = a.instant + (a.seconds - event.seconds) * 1000;
      break;
    }
  }
  const url = Number.isFinite(instant) ? nbaClipsUrl(game.gameId, { timeActual: new Date(instant).toISOString() }, { leadSeconds: 0, lagSeconds: 10 }) : null;
  cache.set(key, url);
  return url;
  };
}
export function xmlKpiClipUrl(game, event) { return createXmlKpiClipResolver(game)(event); }

const nbaStats = { dreb: 'REB', oreb: 'OREB', assists: 'AST', turnovers: 'TO', steals: 'STL', blocks: 'BLK' };
const dependencies = {
  finishingPossessions: { defTotal: ['dreb', 'boxOut', 'opponentOreb', 'missedBoxOut'], defRatingPerAttempt: ['defShotAttempts', 'dreb', 'boxOut', 'opponentOreb', 'missedBoxOut'],
    offTotal: ['oreb', 'crashImpact', 'stay'], offRatingPerAttempt: ['offShotAttempts', 'oreb', 'crashImpact', 'stay'] },
};
const unique = entries => [...new Map(entries.map(e => [e.id, e])).values()].sort((a, b) => Number(a.action.period) - Number(b.action.period) || remaining(b.action.clock) - remaining(a.action.clock));
export const kpiClipKey = (section, column, rowId = 'total') => `${section}.${column}:${rowId}`;

export function buildKpiClipIndex(report, game) {
  const index = new Map(), official = buildBoxScoreClipIndex(game, 'all');
  const events = report.xmlEvents || [];
  const xmlUrl = createXmlKpiClipResolver(game);
  for (const section of KPI_REPORT_SECTIONS.filter(s => s.key !== 'totals')) {
    const rows = report[section.key]?.rows || [];
    for (const row of rows) {
      const buckets = {};
      for (const column of section.columns.filter(c => !c.emphasis)) {
        const xml = events.filter(e => e.player === row.player && e.target === `${section.key}.${column.key}`).map(e => ({
          id: `xml:${e.instanceId}`, action: { period: e.period, clock: e.clock }, label: e.validTiming ? boxScoreClipClock(e) : 'Clock unavailable',
          url: xmlUrl(e), detail: `${column.label} · ${row.player}`, description: `${e.description} · XML`,
        }));
        let nba = row.nbaPlayerId && nbaStats[column.key] ? official.get(`${row.nbaPlayerId}:${nbaStats[column.key]}`) || [] : [];
        if (column.key === 'dreb') nba = nba.filter(e => e.category === 'defensive');
        buckets[column.key] = nba.length ? nba : xml;
      }
      for (const column of section.columns.filter(c => c.emphasis)) {
        const keys = dependencies[section.key]?.[column.key] || section.columns.filter(c => !c.emphasis).map(c => c.key);
        buckets[column.key] = unique(keys.flatMap(k => buckets[k] || []));
      }
      for (const column of section.columns) index.set(kpiClipKey(section.key, column.key, row.id), buckets[column.key] || []);
    }
    for (const column of section.columns) index.set(kpiClipKey(section.key, column.key), unique(rows.flatMap(row => index.get(kpiClipKey(section.key, column.key, row.id)) || [])));
  }
  const totalSections = { finishPossessions: 'finishingPossessions', createAndKeepAdvantage: 'creatingAdvantages', makeThemFeelUs: 'defensiveActivity' };
  for (const row of report.totals?.rows || []) {
    for (const [key, section] of Object.entries(totalSections)) {
      const source = report[section]?.rows?.find(r => r.id === row.id);
      index.set(kpiClipKey('totals', key, row.id), source ? unique(KPI_REPORT_SECTIONS.find(s => s.key === section).columns.filter(c => !c.emphasis).flatMap(c => index.get(kpiClipKey(section, c.key, source.id)) || [])) : []);
    }
    index.set(kpiClipKey('totals', 'totalRating', row.id), unique(Object.keys(totalSections).flatMap(k => index.get(kpiClipKey('totals', k, row.id)) || [])));
  }
  for (const column of KPI_REPORT_SECTIONS.find(s => s.key === 'totals').columns) index.set(kpiClipKey('totals', column.key), unique((report.totals?.rows || []).flatMap(row => index.get(kpiClipKey('totals', column.key, row.id)) || [])));
  return index;
}
