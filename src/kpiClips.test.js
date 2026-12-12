import test from 'node:test';
import assert from 'node:assert/strict';
import { xmlGameClock, buildXmlKpiReport, suggestKpiMetric, matchKpiPlayer, decodeKpiXml } from './kpiXml.js';
import { xmlKpiClipUrl, createXmlKpiTimingResolver } from './kpiClips.js';
const gameId = '0022601218';
const action = (clock, timeActual, extra = {}) => ({ clock, timeActual, period: 3, actionType: 'rebound', personId: 42, ...extra });
const event = { ...xmlGameClock('3', '00:06:24'), validTiming: true, nbaPlayerId: '42' };

test('XML elapsed time converts to quarter clock and rejects out-of-range inputs', () => {
  assert.deepEqual(xmlGameClock('3', '00:06:24'), { period: 3, seconds: 336, clock: '5:36' });
  assert.equal(xmlGameClock('5', '00:02:00').clock, '3:00');
  assert.equal(xmlGameClock('1', '00:12:00').clock, '0:00');
  for (const [period, clock] of [['0', '00:00:00'], ['3', '00:12:01'], ['3', '00:06:60'], ['5', '00:06:00'], ['3', 'bad']]) assert.equal(xmlGameClock(period, clock), null);
});

test('XML clips start at the event and end ten real seconds later across whistles', () => {
  const game = { gameId, playByPlayActions: [action('5:36', '2026-12-11T00:00:00Z'), action('5:36', '2026-12-11T00:00:15Z', { actionType: 'freethrow', personId: 99 })] };
  const url = new URL(xmlKpiClipUrl(game, event));
  assert.equal(url.searchParams.get('inTime'), '19000000');
  assert.equal(url.searchParams.get('outTime'), '19001000');
});

test('missing and ambiguous timestamps stay unavailable; only a confirmed running bracket is interpolated', () => {
  assert.equal(xmlKpiClipUrl({ gameId }, event), null);
  assert.equal(xmlKpiClipUrl({ gameId, playByPlayActions: [action('5:36', '2026-12-11T00:00:00Z'), action('5:36', '2026-12-11T00:00:20Z')] }, event), null);
  const a = action('5:40', '2026-12-11T00:00:00Z'), b = action('5:30', '2026-12-11T00:00:10Z');
  assert.equal(new URL(xmlKpiClipUrl({ gameId, playByPlayActions: [a, b] }, event)).searchParams.get('inTime'), '19000400');
  assert.equal(new URL(xmlKpiClipUrl({ gameId, playByPlayActions: [a, { ...b, actionType: 'foul' }] }, event)).searchParams.get('inTime'), '19000400');
  assert.equal(xmlKpiClipUrl({ gameId, playByPlayActions: [a, { ...b, timeActual: '2026-12-11T00:01:10Z' }] }, event), null);
});

test('only unambiguous metric aliases and exact NBA names are auto-mapped', () => {
  assert.equal(suggestKpiMetric('Box Out'), 'finishingPossessions.boxOut');
  assert.equal(suggestKpiMetric('Shot Att #'), '');
  assert.equal(matchKpiPlayer('Young', [{ id: '42', name: 'Trae Young' }]), '');
  assert.equal(matchKpiPlayer('Trae Young', [{ id: '42', name: 'Trae Young' }]), '42');
});

test('XML counts preserve duplicate legitimate instances while preventing duplicate labels from double counting', () => {
  const upload = { playerField: 'Player', metricField: 'Code', parsed: { instances: [0, 1].map(i => ({ id: `i${i}`, fields: { Player: ['XML Player'], Code: ['Box Out', 'Box Out'] }, timing: xmlGameClock('3', '00:06:24') })) } };
  const report = buildXmlKpiReport(upload);
  assert.equal(report.finishingPossessions.rows[0].values.boxOut, 2);
  assert.equal(report.finishingPossessions.totals.boxOut, 2);
  assert.equal(report.xmlEvents.length, 2);
  assert.equal(report.finishingPossessions.rows[0].nbaPlayerId, '');
  assert.equal(report.finishingPossessions.rows[0].values.defTotal, undefined);
});

test('XML uploads decode UTF-8 and UTF-16 byte orders without corrupting labels', () => {
  const text = '<file><code>#18 GEORGE</code></file>';
  assert.equal(decodeKpiXml(new TextEncoder().encode(text)), text);
  const le = Buffer.from('\ufeff' + text, 'utf16le');
  assert.equal(decodeKpiXml(le), text);
  const be = Buffer.from(le); be.swap16();
  assert.equal(decodeKpiXml(be), text);
  assert.equal(suggestKpiMetric('- BOX OUT'), 'finishingPossessions.missedBoxOut');
  assert.equal(suggestKpiMetric('+ BOX OUT'), 'finishingPossessions.boxOut');
});

test('NSB cells stay blank for players without an explicit tag, even when another player has one', () => {
  const upload = { playerField: 'Player', metricField: '@habits', parsed: { instances: [
    { id: 'a', fields: { code: ['#1 FIRST'], Player: ['#1 FIRST'], 'Disruptions and Ball Pressure': ['NSB'] } },
    { id: 'b', fields: { code: ['#2 SECOND'], Player: ['#2 SECOND'], 'Disruptions and Ball Pressure': ['BLOW BY / NO STICK'] } },
  ] } };
  const report = buildXmlKpiReport(upload);
  assert.equal(report.defensiveActivity.rows[0].values.nsb, 1);
  assert.equal(report.defensiveActivity.rows[1].values.nsb, undefined);
  assert.equal(report.defensiveActivity.totals.nsb, 1);
});

const timing = (actions, e = event) => createXmlKpiTimingResolver({ gameId, playByPlayActions: actions })(e);
const finishingEvent = { ...event, target: 'finishingPossessions.boxOut', teamId: 1610612764 };
const shot = (clock, instant, extra = {}) => action(clock, instant, { actionType: '3pt', teamId: 1610612754, personId: 99, ...extra });

test('Finishing Possessions resolves the shot before later substitutions at the same clock', () => {
  const result = timing([
    shot('5:36', '2026-12-11T00:00:00Z'),
    action('5:36', '2026-12-11T00:00:00Z', { actionType: 'foul', personId: 99 }),
    action('5:36', '2026-12-11T00:00:16Z', { actionType: 'substitution', personId: 99 }),
  ], finishingEvent);
  assert.equal(result.method, 'Exact NBA event');
  assert.equal(new URL(result.url).searchParams.get('inTime'), '19000000');
});

test('nearby-shot fallback is limited to Finishing Possessions, the correct shooting team and ten seconds', () => {
  const actions = [shot('5:31', '2026-12-11T00:00:00Z')];
  const result = timing(actions, finishingEvent);
  assert.match(result.method, /Nearby shot.*Q3 5:31.*approximate/);
  assert.equal(new URL(result.url).searchParams.get('outTime'), '19001000');
  assert.equal(timing(actions), null);
  assert.equal(timing(actions, { ...finishingEvent, target: 'finishingPossessions.stay' }), null);
  assert.equal(timing([shot('5:25', '2026-12-11T00:00:00Z')], finishingEvent), null);
  assert.equal(timing([shot('5:31', '2026-12-11T00:00:00Z', { period: 4 })], finishingEvent), null);
  assert.equal(timing([shot('5:31', '2026-12-11T00:00:00Z', { teamId: 1610612764 })], { ...finishingEvent, target: 'finishingPossessions.stay' }).method.includes('Nearby shot'), true);
});

test('nearby shots do not jump over an intervening dead ball or choose between tied attempts', () => {
  assert.equal(timing([shot('5:30', '2026-12-11T00:00:10Z'), action('5:34', '2026-12-11T00:00:02Z', { actionType: 'timeout' })], finishingEvent), null);
  assert.equal(timing([shot('5:30', '2026-12-11T00:00:12Z'), shot('5:42', '2026-12-11T00:00:00Z')], finishingEvent).method, 'Running-clock estimate');
});

test('running clock uses the nearest endpoint with two-second scorekeeper tolerance and a whistle only at the end', () => {
  const result = timing([shot('5:40', '2026-12-11T00:00:00Z'), action('5:30', '2026-12-11T00:00:08Z', { actionType: 'foul' })], { ...event, seconds: 332, clock: '5:32' });
  assert.equal(result.method, 'Running-clock estimate');
  assert.equal(new URL(result.url).searchParams.get('inTime'), '19000600');
});

test('running-clock estimates reject hidden/untimed stoppages, dead-ball rebounds, long gaps and clock reversals', () => {
  const a = shot('5:40', '2026-12-11T00:00:00Z'), b = shot('5:30', '2026-12-11T00:00:10Z');
  for (const stop of [
    action('5:38', undefined, { actionType: 'foul' }),
    action('5:38', '2026-12-11T00:00:02Z', { actionType: 'violation' }),
    action('5:38', '2026-12-11T00:00:02Z', { actionType: 'rebound', personId: null }),
    action('5:38', '2026-12-11T00:00:02Z', { actionType: 'turnover', subType: 'out-of-bounds' }),
  ]) assert.equal(timing([a, stop, b]), null);
  assert.equal(timing([a, { ...b, timeActual: '2026-12-11T00:00:15Z' }]), null);
  assert.equal(timing([a, { ...b, clock: '5:50' }]), null);
  assert.equal(timing([a, { ...b, clock: '4:40', timeActual: '2026-12-11T00:01:00Z' }]), null);
});

test('shot-specific cache entries cannot leak into another metric at the same clock', () => {
  const resolve = createXmlKpiTimingResolver({ gameId, playByPlayActions: [shot('5:31', '2026-12-11T00:00:00Z')] });
  assert.ok(resolve(finishingEvent));
  assert.equal(resolve({ ...finishingEvent, target: 'creatingAdvantages.nextAction' }), null);
  assert.equal(resolve({ ...finishingEvent, target: 'finishingPossessions.stay' }), null);
});

test('a dead-ball turnover at the end of a verified running bracket does not block an earlier event', () => {
  const result = timing([shot('5:40', '2026-12-11T00:00:00Z'), action('5:30', '2026-12-11T00:00:10Z', { actionType: 'turnover', subType: 'outofbounds' })]);
  assert.equal(result.method, 'Running-clock estimate');
  assert.equal(new URL(result.url).searchParams.get('inTime'), '19000400');
});

test('Davis Q3 9:35 uses the consistent shot anchors despite delayed rebounds sharing their clocks', () => {
  const result = timing([
    shot('9:41', '2026-12-11T01:29:30Z', { period: 3 }),
    action('9:41', '2026-12-11T01:29:33Z'),
    shot('9:24', '2026-12-11T01:29:47Z', { personId: 203076 }),
    action('9:24', '2026-12-11T01:29:49Z'),
  ], { validTiming: true, period: 3, seconds: 575, clock: '9:35', target: 'creatingAdvantages.screenCutReshape', nbaPlayerId: 203076 });
  assert.equal(result.method, 'Running-clock estimate');
  assert.equal(new URL(result.url).searchParams.get('inTime'), '20293600');
  assert.equal(new URL(result.url).searchParams.get('outTime'), '20294600');
});

test('same-clock anchor grouping applies to every player and XML metric, not only Davis', () => {
  for (const target of ['creatingAdvantages.nextAction', 'creatingAdvantages.paintAndKick', 'defensiveActivity.gotScreened']) {
    const result = timing([
      shot('9:41', '2026-12-11T01:29:30Z'), action('9:41', '2026-12-11T01:29:33Z'),
      shot('9:24', '2026-12-11T01:29:47Z'), action('9:24', '2026-12-11T01:29:49Z'),
    ], { validTiming: true, period: 3, seconds: 575, clock: '9:35', target, nbaPlayerId: '999' });
    assert.equal(result.method, 'Running-clock estimate');
    assert.equal(new URL(result.url).searchParams.get('inTime'), '20293600');
  }
});
