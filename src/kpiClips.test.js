import test from 'node:test';
import assert from 'node:assert/strict';
import { xmlGameClock, buildXmlKpiReport, suggestKpiMetric, matchKpiPlayer, decodeKpiXml } from './kpiXml.js';
import { xmlKpiClipUrl } from './kpiClips.js';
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
  assert.equal(xmlKpiClipUrl({ gameId, playByPlayActions: [a, { ...b, actionType: 'foul' }] }, event), null);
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
