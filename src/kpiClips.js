import { buildBoxScoreClipIndex, boxScoreClipClock } from './boxScoreClips.js';
import { nbaClipsUrl } from './nbaClipsTrial.js';
import { KPI_REPORT_SECTIONS } from './kpiReportDefinitions.js';

const remaining = clock => {
  const m = /^(?:PT)?(\d+)(?:M|:)(\d+(?:\.\d+)?)(?:S)?$/.exec(String(clock || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const stops = new Set(['timeout', 'foul', 'freethrow', 'substitution', 'instantreplay', 'replay', 'period', 'status', 'violation', 'stoppage', 'ejection']);
const shots = new Set(['2pt', '3pt']);
const live = new Set(['2pt', '3pt', 'rebound', 'turnover', 'steal', 'block', 'jumpball']);
const isStop = action => stops.has(String(action.actionType).toLowerCase())
  || (action.actionType === 'rebound' && !action.personId)
  || (action.actionType === 'turnover' && /out.of.bounds|travel|offensive.foul|shot.clock|illegal|double.dribble/i.test(`${action.subType || ''} ${action.description || ''}`));
const stoppageStart = action => ['foul', 'timeout', 'violation'].includes(action.actionType)
  || (['turnover', 'rebound'].includes(action.actionType) && isStop(action));
const unambiguous = entries => entries.length && entries.at(-1).instant - entries[0].instant <= 2000 ? entries[0] : null;

// Clock arithmetic requires a continuous-play bracket. Shot-based metrics may
// instead use the nearest shot, explicitly labelled as an approximate match.
export function createXmlKpiTimingResolver(game) {
  const all = (game?.playByPlayActions || []).map(action => ({ action, seconds: remaining(action.clock), instant: Date.parse(action.timeActual) }))
    .filter(a => Number.isFinite(a.seconds));
  const source = all.filter(a => /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(String(a.action.timeActual || '')) && Number.isFinite(a.instant))
    .sort((a, b) => a.instant - b.instant);
  const cache = new Map();
  return event => {
    if (!event.validTiming || !Number.isFinite(event.seconds)) return null;
    const key = `${event.period}:${event.seconds}:${event.nbaPlayerId || ''}:${event.target || ''}:${event.teamId || ''}`;
    if (cache.has(key)) return cache.get(key);
    const timed = source.filter(a => Number(a.action.period) === event.period);
    const periodActions = all.filter(a => Number(a.action.period) === event.period);
    const finishing = event.target?.startsWith('finishingPossessions.');
    const offensive = ['oreb', 'crashImpact', 'stay'].includes(event.target?.split('.')[1]);
    const correctShotTeam = a => !event.teamId || !a.action.teamId
      || (String(a.action.teamId) === String(event.teamId)) === offensive;
    const exact = timed.filter(a => Math.abs(a.seconds - event.seconds) < 0.01);
    let anchor = finishing ? unambiguous(exact.filter(a => shots.has(a.action.actionType) && correctShotTeam(a))) : null;
    const playerExact = exact.filter(({ action }) => event.nbaPlayerId && [action.personId, action.assistPersonId, action.stealPersonId, action.blockPersonId].some(id => String(id) === String(event.nbaPlayerId)));
    // Administrative events later at a stopped clock must not obscure an
    // unambiguous live play that occurred when the clock first reached it.
    const liveExact = exact.filter(a => live.has(a.action.actionType));
    anchor ||= unambiguous(playerExact.filter(a => live.has(a.action.actionType))) || unambiguous(liveExact)
      || (!liveExact.length ? unambiguous(playerExact.length ? playerExact : exact) : null);
    let instant = anchor?.instant;
    let method = 'Exact NBA event';
    if (!anchor && finishing) {
      const candidates = timed.filter(a => shots.has(a.action.actionType) && Math.abs(a.seconds - event.seconds) <= 10)
        .sort((a, b) => Math.abs(a.seconds - event.seconds) - Math.abs(b.seconds - event.seconds));
      const nearest = candidates[0];
      if (nearest) {
        const tied = candidates.filter(a => Math.abs(Math.abs(a.seconds - event.seconds) - Math.abs(nearest.seconds - event.seconds)) < 0.01 && correctShotTeam(a));
        const shot = unambiguous(tied.sort((a, b) => a.instant - b.instant));
        if (shot && !periodActions.some(a => isStop(a.action) && a.seconds > Math.min(shot.seconds, event.seconds) && a.seconds < Math.max(shot.seconds, event.seconds))) {
          instant = shot.instant;
          method = `Nearby shot · ${boxScoreClipClock(shot.action)} (approximate)`;
        }
      }
    }
    if (!Number.isFinite(instant) && !exact.length) {
      const groups = [];
      for (const entry of timed) {
        if (groups.length && Math.abs(groups.at(-1)[0].seconds - entry.seconds) < 0.01) groups.at(-1).push(entry);
        else groups.push([entry]);
      }
      for (let i = 1; i < groups.length; i++) {
        const before = groups[i - 1], after = groups[i];
        const from = before[0].seconds, to = after[0].seconds, elapsed = from - to;
        if (from <= event.seconds || to >= event.seconds || elapsed <= 0 || elapsed > 30) continue;
        if (periodActions.some(other => isStop(other.action) && other.seconds > to && other.seconds <= from)) continue;
        // A shot and its rebound commonly share a rounded game clock while
        // their recorded wall times differ. Compare the whole clock clusters
        // rather than allowing the delayed rebound to replace the shot anchor.
        const pairs = before.filter(a => !isStop(a.action)).flatMap(a =>
          after.filter(b => !isStop(b.action) || stoppageStart(b.action)).map(b => ({ a, b, error: Math.abs((b.instant - a.instant) / 1000 - elapsed) })))
          .filter(pair => pair.error <= 2).sort((a, b) => a.error - b.error || a.a.instant - b.a.instant || a.b.instant - b.b.instant);
        if (!pairs.length) continue;
        const { a, b } = pairs[0];
        const nearest = from - event.seconds <= event.seconds - to ? a : b;
        instant = nearest.instant + (nearest.seconds - event.seconds) * 1000;
        method = 'Running-clock estimate';
        break;
      }
    }
    const url = Number.isFinite(instant) ? nbaClipsUrl(game.gameId, { timeActual: new Date(instant).toISOString() }, { leadSeconds: 0, lagSeconds: 10 }) : null;
    const result = url ? { url, method } : null;
    cache.set(key, result);
    return result;
  };
}
export function createXmlKpiClipResolver(game) {
  const resolve = createXmlKpiTimingResolver(game);
  return event => resolve(event)?.url || null;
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
  const xmlTiming = createXmlKpiTimingResolver(game);
  for (const section of KPI_REPORT_SECTIONS.filter(s => s.key !== 'totals')) {
    const rows = report[section.key]?.rows || [];
    for (const row of rows) {
      const buckets = {};
      for (const column of section.columns.filter(c => !c.emphasis)) {
        const xml = events.filter(e => e.player === row.player && e.target === `${section.key}.${column.key}`).map(e => {
          const timing = xmlTiming({ ...e, teamId: report.teamId || 1610612764 });
          return {
            id: `xml:${e.instanceId}`, action: { period: e.period, clock: e.clock }, label: e.validTiming ? boxScoreClipClock(e) : 'Clock unavailable',
            url: timing?.url || null, detail: `${column.label} · ${row.player}`, description: `${e.description} · XML${timing ? ` · ${timing.method}` : ''}`,
          };
        });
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
