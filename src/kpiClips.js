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
const madeClockStop = action => shots.has(action.actionType) && action.shotResult === 'Made'
  && remaining(action.clock) <= (Number(action.period) >= 4 ? 120 : 60);
const isStop = action => madeClockStop(action) || stops.has(String(action.actionType).toLowerCase())
  || (action.actionType === 'rebound' && !action.personId)
  || (action.actionType === 'turnover' && /out.of.bounds|travel|offensive.foul|shot.clock|illegal|double.dribble|goaltend/i.test(`${action.subType || ''} ${action.description || ''}`));
const stoppageStart = action => madeClockStop(action) || ['foul', 'timeout', 'violation'].includes(action.actionType)
  || (['turnover', 'rebound'].includes(action.actionType) && isStop(action));
const unambiguous = entries => entries.length && entries.at(-1).instant - entries[0].instant <= 2000 ? entries[0] : null;

// Use a short one-sided projection when a known stoppage invalidates only
// the opposite side. Never project through a whistle or an unexplained pause.
function nearbyEventEstimate(timed, all, event) {
  const groups = [...new Set(timed.map(a => a.seconds))].map(seconds => ({ seconds, entries: timed.filter(a => a.seconds === seconds) }));
  const before = groups.filter(g => g.seconds > event.seconds).sort((a, b) => a.seconds - b.seconds)[0];
  const after = groups.filter(g => g.seconds < event.seconds).sort((a, b) => b.seconds - a.seconds)[0];
  if (before && after) {
    const elapsed = before.seconds - after.seconds;
    const consistent = before.entries.some(a => after.entries.some(b => Math.abs((b.instant - a.instant) / 1000 - elapsed) <= 2));
    const knownPause = all.some(a => isStop(a.action) && a.seconds >= after.seconds && a.seconds <= before.seconds);
    if (!consistent && !knownPause) return null;
  }
  const candidates = groups.filter(g => Math.abs(g.seconds - event.seconds) <= 15)
    .sort((a, b) => Math.abs(a.seconds - event.seconds) - Math.abs(b.seconds - event.seconds) || a.seconds - b.seconds);
  for (const group of candidates) {
    const backward = event.seconds > group.seconds;
    if (all.some(a => isStop(a.action) && (backward
      ? a.seconds > group.seconds && a.seconds <= event.seconds
      : a.seconds >= event.seconds && a.seconds <= group.seconds))) continue;
    const entries = group.entries.filter(a => backward
      ? live.has(a.action.actionType) || stoppageStart(a.action)
      : live.has(a.action.actionType) && !isStop(a.action));
    // Prefer the start of the play/whistle over later administrative activity.
    const shotEntries = entries.filter(a => shots.has(a.action.actionType));
    const anchor = unambiguous(shotEntries.length ? shotEntries : entries);
    if (!anchor) continue;
    const position = timed.indexOf(anchor);
    if ((position > 0 && timed[position - 1].seconds < anchor.seconds)
        || (position + 1 < timed.length && timed[position + 1].seconds > anchor.seconds)) continue;
    const instant = anchor.instant + (anchor.seconds - event.seconds) * 1000;
    const periodStart = timed.find(a => a.action.actionType === 'period' && a.action.subType === 'start');
    const periodEnd = timed.find(a => a.action.actionType === 'period' && a.action.subType === 'end');
    if ((periodStart && instant < periodStart.instant) || (periodEnd && instant > periodEnd.instant)) continue;
    return { instant, method: `Nearby NBA event · ${boxScoreClipClock(anchor.action)} (estimate)` };
  }
  return null;
}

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
    const sp = event.target === 'creatingAdvantages.sp';
    const offensive = sp || ['oreb', 'crashImpact', 'stay'].includes(event.target?.split('.')[1]);
    const correctShotTeam = a => !event.teamId || !a.action.teamId
      || (String(a.action.teamId) === String(event.teamId)) === offensive;
    const exact = timed.filter(a => Math.abs(a.seconds - event.seconds) < 0.01);
    const matchesShot = a => shots.has(a.action.actionType) && correctShotTeam(a) && (!sp || a.action.shotResult === 'Missed');
    let anchor = finishing || sp ? unambiguous(exact.filter(matchesShot)) : null;
    const playerExact = exact.filter(({ action }) => event.nbaPlayerId && [action.personId, action.assistPersonId, action.stealPersonId, action.blockPersonId].some(id => String(id) === String(event.nbaPlayerId)));
    // Administrative events later at a stopped clock must not obscure an
    // unambiguous live play that occurred when the clock first reached it.
    const liveExact = exact.filter(a => live.has(a.action.actionType));
    anchor ||= unambiguous(playerExact.filter(a => live.has(a.action.actionType))) || unambiguous(liveExact)
      || (!liveExact.length ? unambiguous(playerExact.length ? playerExact : exact) : null);
    let instant = anchor?.instant;
    let method = 'Exact NBA event';
    if (sp && anchor && matchesShot(anchor)) { instant -= 3000; method = `Nearby missed shot · ${boxScoreClipClock(anchor.action)} (SP estimate)`; }
    if (!anchor && (finishing || sp)) {
      const candidates = timed.filter(a => shots.has(a.action.actionType) && (!sp || (matchesShot(a) && a.seconds <= event.seconds + 2)) && Math.abs(a.seconds - event.seconds) <= 10)
        .sort((a, b) => Math.abs(a.seconds - event.seconds) - Math.abs(b.seconds - event.seconds));
      const nearest = candidates[0];
      if (nearest) {
        const tied = candidates.filter(a => Math.abs(Math.abs(a.seconds - event.seconds) - Math.abs(nearest.seconds - event.seconds)) < 0.01 && correctShotTeam(a));
        const shot = unambiguous(tied.sort((a, b) => a.instant - b.instant));
        if (shot && !periodActions.some(a => isStop(a.action) && a.seconds > Math.min(shot.seconds, event.seconds) && a.seconds < Math.max(shot.seconds, event.seconds))) {
          instant = sp ? Math.min(shot.instant - 3000, shot.instant + (shot.seconds - event.seconds) * 1000) : shot.instant;
          method = sp ? `Nearby missed shot · ${boxScoreClipClock(shot.action)} (SP estimate)` : `Nearby shot · ${boxScoreClipClock(shot.action)} (approximate)`;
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
    if (!Number.isFinite(instant) && !exact.length) {
      const estimate = nearbyEventEstimate(timed, periodActions, event);
      if (estimate) { instant = estimate.instant; method = estimate.method; }
    }
    // If a short interval contains an unlocated pause, offer its full video
    // context rather than claiming an exact instant for the tagged action.
    if (!Number.isFinite(instant)) {
      const beforeClock = Math.min(...timed.filter(a => a.seconds > event.seconds).map(a => a.seconds));
      const afterClock = Math.max(...timed.filter(a => a.seconds < event.seconds).map(a => a.seconds));
      const before = exact.length ? exact[0] : timed.find(a => a.seconds === beforeClock && (live.has(a.action.actionType) || stoppageStart(a.action)));
      const after = exact.length ? exact.at(-1) : timed.find(a => a.seconds === afterClock && (live.has(a.action.actionType) || stoppageStart(a.action)));
      if (before && after && before.instant < after.instant && after.instant - before.instant <= 60000
          && (exact.length || before.seconds - after.seconds <= 30)) {
        const url = nbaClipsUrl(game.gameId, { timeActual: new Date(before.instant).toISOString() }, { leadSeconds: 0, lagSeconds: (after.instant - before.instant) / 1000 + 10 });
        const result = url ? { url, method: `Between NBA plays · ${boxScoreClipClock(before.action)} - ${boxScoreClipClock(after.action)} (extended clip)`, extended: true } : null;
        cache.set(key, result);
        return result;
      }
    }
    const url = Number.isFinite(instant) ? nbaClipsUrl(game.gameId, { timeActual: new Date(instant).toISOString() }, { leadSeconds: 0, lagSeconds: 10 }) : null;
    const result = url ? { url, method, timeActual: new Date(instant).toISOString() } : null;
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

// Apply once after building player, total and rating buckets, so aggregate
// clips receive the same additional lead and lag without changing other dashboard clips.
export function extendKpiClipWindow(url) {
  if (!url) return url;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== 'https://clips.nba.com') return url;
    const day = 24 * 60 * 60 * 100;
    const times = ['inTime', 'outTime'].map(key => /^(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(parsed.searchParams.get(key) || ''));
    if (times.some(parts => !parts || +parts[1] > 23 || +parts[2] > 59 || +parts[3] > 59)) return url;
    times.forEach((parts, i) => {
      const time = ((+parts[1] * 3600 + +parts[2] * 60 + +parts[3]) * 100 + +parts[4] + (i === 0 ? -500 : 500) + day) % day;
      const shifted = [Math.floor(time / 360000), Math.floor(time / 6000) % 60, Math.floor(time / 100) % 60, time % 100];
      parsed.searchParams.set(i === 0 ? 'inTime' : 'outTime', shifted.map(n => String(n).padStart(2, '0')).join(''));
    });
    return parsed.toString();
  } catch { return url; }
}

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
        const scoringPassColumn = section.key === 'creatingAdvantages' && column.key === 'sp';
        if (scoringPassColumn && game?.nbaScoringPasses?.source === 'nba-tracking-scoring-passes'
            && game.nbaScoringPasses.version === 1 && String(game.nbaScoringPasses.gameId) === String(game.gameId)) {
          const labels = { primaryFg: 'Primary missed-FG opportunity', primaryFt: 'FT opportunity',
            secondaryFg: 'Secondary missed-FG opportunity', secondaryFt: 'Secondary FT opportunity' };
          nba = (game.nbaScoringPasses.events || []).filter(e => String(e.personId) === String(row.nbaPlayerId)
            && String(e.teamId) === String(report.teamId || 1610612764)).map(e => ({
            id: e.id, action: { period: e.period, clock: e.clock, timeActual: e.timeActual }, label: boxScoreClipClock(e),
            // The shared KPI extension below adds five seconds at each end.
            url: nbaClipsUrl(game.gameId, { timeActual: e.timeActual }, { leadSeconds: 0, lagSeconds: 10 }),
            detail: `SP · ${row.player}`, description: `${labels[e.category] || 'Scoring pass'} · NBA tracking`,
          }));
        }
        if (column.key === 'deflectionBallPressure' && game?.nbaHustleEvents?.source === 'nba-hustlestats'
            && String(game.nbaHustleEvents.gameId) === String(game.gameId)) {
          nba = (game.nbaHustleEvents.deflections || []).filter(e => String(e.personId) === String(row.nbaPlayerId) && String(e.teamId) === String(report.teamId || 1610612764)).map(e => {
            const timing = xmlTiming({ ...e, nbaPlayerId: e.personId, target: `${section.key}.${column.key}` });
            return { id: e.id, action: { ...e, timeActual: timing?.timeActual }, label: boxScoreClipClock(e),
              url: timing?.extended ? timing.url : timing ? nbaClipsUrl(game.gameId, { timeActual: timing.timeActual }) : null,
              detail: `Deflections · ${row.player}`, description: `${e.description} · NBA hustle${timing ? ` · ${timing.method}` : ''}` };
          });
        }
        nba = nba.map(entry => {
          if (entry.url) return entry;
          const seconds = remaining(entry.action?.clock);
          const timing = xmlTiming({ validTiming: Number.isFinite(seconds), period: Number(entry.action?.period), seconds,
            clock: entry.action?.clock, nbaPlayerId: row.nbaPlayerId, target: `${section.key}.${column.key}`, teamId: report.teamId || 1610612764 });
          return timing ? { ...entry, url: timing.extended ? timing.url : nbaClipsUrl(game.gameId, { timeActual: timing.timeActual }),
            description: `${entry.description} · NBA PBP · ${timing.method}` } : entry;
        });
        if (column.key === 'dreb') nba = nba.filter(e => e.category === 'defensive');
        const source = row.statSources?.[column.key];
        buckets[column.key] = source === 'xml' ? xml : ['omitted-zero', 'unavailable'].includes(source) ? []
          : scoringPassColumn ? nba : nba.length ? nba : xml;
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
  for (const [key, entries] of index) index.set(key, entries.map(entry => ({ ...entry, url: extendKpiClipWindow(entry.url) })));
  return index;
}
