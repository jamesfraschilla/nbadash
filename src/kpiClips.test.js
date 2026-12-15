import test from 'node:test';
import assert from 'node:assert/strict';
import { xmlGameClock, buildXmlKpiReport, suggestKpiMetric, matchKpiPlayer, decodeKpiXml } from './kpiXml.js';
import { xmlKpiClipUrl, createXmlKpiTimingResolver, buildKpiClipIndex, kpiClipKey, extendKpiClipWindow } from './kpiClips.js';
const gameId = '0022601218';
const action = (clock, timeActual, extra = {}) => ({ clock, timeActual, period: 3, actionType: 'rebound', personId: 42, ...extra });
const event = { ...xmlGameClock('3', '00:06:24'), validTiming: true, nbaPlayerId: '42' };

test('scoring-pass cells use four exact categories and 20-second clips, never XML SP stand-ins', () => {
  const row = { id: '42', nbaPlayerId: 42, player: 'Trae Young', values: { sp: 4 } };
  const report = { teamId: 1610612764, creatingAdvantages: { rows: [row] }, xmlEvents: [{ player: row.player, target: 'creatingAdvantages.sp', instanceId: 'xml-sp', ...event }] };
  const game = { gameId, nbaScoringPasses: { gameId, version: 1, source: 'nba-tracking-scoring-passes',
    events: ['primaryFg', 'primaryFt', 'secondaryFg', 'secondaryFt'].map((category, i) => ({ id: `sp-${i}`, category,
      personId: 42, teamId: 1610612764, period: 3, clock: '5:36', timeActual: '2026-12-11T00:00:00Z' })) } };
  const clips = buildKpiClipIndex(report, game).get(kpiClipKey('creatingAdvantages', 'sp', row.id));
  assert.equal(clips.length, 4);
  const url = new URL(clips[0].url);
  assert.equal(url.searchParams.get('inTime'), '18595500');
  assert.equal(url.searchParams.get('outTime'), '19001500');
  assert.ok(clips.every(c => c.description.includes('NBA tracking') && !c.description.includes('XML')));
  delete game.nbaScoringPasses;
  assert.deepEqual(buildKpiClipIndex(report, game).get(kpiClipKey('creatingAdvantages', 'sp', row.id)), []);
});

test('a stat using XML backup links its XML events rather than an incomplete NBA list', () => {
  const row = { id: '42', nbaPlayerId: 42, player: 'Trae Young', values: { sp: 1 }, statSources: { sp: 'xml' } };
  const report = { teamId: 1610612764, creatingAdvantages: { rows: [row] }, xmlEvents: [{ player: row.player,
    target: 'creatingAdvantages.sp', instanceId: 'backup-sp', ...event, description: 'SP' }] };
  const game = { gameId, playByPlayActions: [action('5:36', '2026-12-11T00:00:00Z')] };
  const key = kpiClipKey('creatingAdvantages', 'sp', row.id);
  let clips = buildKpiClipIndex(report, game).get(key);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].id, 'xml:backup-sp');
  assert.match(clips[0].description, /XML/);
  assert.ok(clips[0].url);
  row.statSources.sp = 'omitted-zero'; row.values.sp = 0;
  clips = buildKpiClipIndex(report, game).get(key);
  assert.deepEqual(clips, []);
});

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

test('missing timestamps stay unavailable and ambiguous short intervals use labeled extended clips', () => {
  assert.equal(xmlKpiClipUrl({ gameId }, event), null);
  assert.match(timing([action('5:36', '2026-12-11T00:00:00Z'), action('5:36', '2026-12-11T00:00:20Z')]).method, /extended clip/);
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

test('NSB is not imported and Blow By / No Stick has its own metric', () => {
  const upload = { playerField: 'Player', metricField: '@habits', parsed: { instances: [
    { id: 'a', fields: { code: ['#1 FIRST'], Player: ['#1 FIRST'], 'Disruptions and Ball Pressure': ['NSB'] } },
    { id: 'b', fields: { code: ['#2 SECOND'], Player: ['#2 SECOND'], 'Disruptions and Ball Pressure': ['BLOW BY / NO STICK'] } },
  ] } };
  const report = buildXmlKpiReport(upload);
  assert.equal(report.defensiveActivity.rows[0].values.nsb, undefined);
  assert.equal(report.defensiveActivity.rows[1].values.nsb, undefined);
  assert.equal(report.defensiveActivity.totals.nsb, undefined);
  assert.equal(report.defensiveActivity.rows[1].values.blowByNoStick, 1);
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
  assert.match(timing(actions).method, /Nearby NBA event/);
  assert.match(timing(actions, { ...finishingEvent, target: 'finishingPossessions.stay' }).method, /Nearby NBA event/);
  assert.match(timing([shot('5:25', '2026-12-11T00:00:00Z')], finishingEvent).method, /Nearby NBA event/);
  assert.equal(timing([shot('5:31', '2026-12-11T00:00:00Z', { period: 4 })], finishingEvent), null);
  assert.equal(timing([shot('5:31', '2026-12-11T00:00:00Z', { teamId: 1610612764 })], { ...finishingEvent, target: 'finishingPossessions.stay' }).method.includes('Nearby shot'), true);
});

test('nearby shots do not jump over an intervening dead ball or choose between tied attempts', () => {
  assert.match(timing([shot('5:30', '2026-12-11T00:00:10Z'), action('5:34', '2026-12-11T00:00:02Z', { actionType: 'timeout' })], finishingEvent).method, /Nearby NBA event/);
  assert.equal(timing([shot('5:30', '2026-12-11T00:00:12Z'), shot('5:42', '2026-12-11T00:00:00Z')], finishingEvent).method, 'Running-clock estimate');
});

test('running clock uses the nearest endpoint with two-second scorekeeper tolerance and a whistle only at the end', () => {
  const result = timing([shot('5:40', '2026-12-11T00:00:00Z'), action('5:30', '2026-12-11T00:00:08Z', { actionType: 'foul' })], { ...event, seconds: 332, clock: '5:32' });
  assert.equal(result.method, 'Running-clock estimate');
  assert.equal(new URL(result.url).searchParams.get('inTime'), '19000600');
});

test('one-sided estimates use the clear side of a stoppage and reject unexplained gaps or clock reversals', () => {
  const a = shot('5:40', '2026-12-11T00:00:00Z'), b = shot('5:30', '2026-12-11T00:00:10Z');
  for (const stop of [
    action('5:38', undefined, { actionType: 'foul' }),
    action('5:38', '2026-12-11T00:00:02Z', { actionType: 'violation' }),
    action('5:38', '2026-12-11T00:00:02Z', { actionType: 'rebound', personId: null }),
    action('5:38', '2026-12-11T00:00:02Z', { actionType: 'turnover', subType: 'out-of-bounds' }),
  ]) {
    assert.match(timing([a, stop, b]).method, /Nearby NBA event/);
    assert.equal(timing([a, stop, { ...b, clock: '5:00', timeActual: '2026-12-11T00:00:40Z' }]), null);
  }
  assert.match(timing([a, { ...b, timeActual: '2026-12-11T00:00:15Z' }]).method, /extended clip/);
  assert.equal(timing([a, { ...b, clock: '5:50' }]), null);
  assert.match(timing([a, { ...b, clock: '4:40', timeActual: '2026-12-11T00:01:00Z' }]).method, /Nearby NBA event/);
});

test('shot-specific cache entries cannot leak into another metric at the same clock', () => {
  const resolve = createXmlKpiTimingResolver({ gameId, playByPlayActions: [shot('5:31', '2026-12-11T00:00:00Z')] });
  assert.ok(resolve(finishingEvent));
  assert.match(resolve({ ...finishingEvent, target: 'creatingAdvantages.nextAction' }).method, /Nearby NBA event/);
  assert.match(resolve({ ...finishingEvent, target: 'finishingPossessions.stay' }).method, /Nearby NBA event/);
  assert.notEqual(resolve(finishingEvent).url, resolve({ ...finishingEvent, target: 'creatingAdvantages.nextAction' }).url);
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

test('George Q1 6:21 can project backward from 6:12 after the 6:22 timeout, for every XML category', () => {
  const actions = [
    shot('6:23', '2026-12-11T00:21:09Z', { period: 1, shotResult: 'Made' }),
    action('6:22', '2026-12-11T00:21:09Z', { period: 1, actionType: 'timeout' }),
    action('6:22', '2026-12-11T00:21:14Z', { period: 1, actionType: 'substitution' }),
    action('6:12', '2026-12-11T00:24:13Z', { period: 1, actionType: 'turnover', subType: 'lostball' }),
  ];
  for (const target of ['creatingAdvantages.screenCutReshape', 'creatingAdvantages.sp', 'defensiveActivity.gotScreened']) {
    const result = timing(actions, { validTiming: true, period: 1, seconds: 381, clock: '6:21', nbaPlayerId: 1642273, target });
    assert.match(result.method, /Nearby NBA event.*Q1 6:12/);
    assert.equal(new URL(result.url).searchParams.get('inTime'), '19240400');
    assert.equal(new URL(result.url).searchParams.get('outTime'), '19241400');
  }
});

test('SP XML tags match their own team missed shot with the pass visible before release', () => {
  const sp = { ...event, target: 'creatingAdvantages.sp', teamId: 1610612764 };
  const result = timing([shot('5:34', '2026-12-11T00:00:02Z', { teamId: 1610612764, shotResult: 'Missed' })], sp);
  assert.match(result.method, /Nearby missed shot.*SP estimate/);
  assert.equal(new URL(result.url).searchParams.get('inTime'), '18595900');
  assert.equal(new URL(result.url).searchParams.get('outTime'), '19000900');
  const made = timing([shot('5:34', '2026-12-11T00:00:02Z', { teamId: 1610612764, shotResult: 'Made' })], sp);
  assert.ok(!made || !made.method.includes('missed shot'));
});

test('ordinary made baskets permit clock calculation but late-period made baskets stop the clock', () => {
  const make = shot('8:18', '2026-12-11T00:53:57Z', { period: 2, shotResult: 'Made' });
  const sub = action('8:02', '2026-12-11T00:54:17Z', { period: 2, actionType: 'substitution' });
  const result = timing([make, sub], { validTiming: true, period: 2, clock: '8:05', seconds: 485, target: 'defensiveActivity.deflectionBallPressure' });
  assert.equal(new URL(result.url).searchParams.get('inTime'), '19541000');
  for (const [period, clock, seconds] of [[1, '0:50', 45], [4, '1:50', 105], [5, '1:50', 105]]) {
    assert.equal(timing([shot(clock, '2026-12-11T00:00:00Z', { period, shotResult: 'Made' })], { validTiming: true, period, seconds }), null);
  }
});

test('goaltending is recognized as a dead ball so events after it can anchor to the next play', () => {
  const result = timing([
    action('3:20', '2026-12-11T00:28:39Z', { period: 1, actionType: 'turnover', subType: 'offensivegoaltending' }),
    shot('3:05', '2026-12-11T00:29:10Z', { period: 1, shotResult: 'Missed' }),
  ], { validTiming: true, period: 1, seconds: 187, target: 'defensiveActivity.deflectionBallPressure' });
  assert.equal(new URL(result.url).searchParams.get('inTime'), '19290800');
});

test('Deflections use the official NBA hustle events instead of unrelated XML ball pressure tags', () => {
  const g = { gameId, playByPlayActions: [action('5:36', '2026-12-11T00:00:00Z')],
    nbaHustleEvents: { gameId, source: 'nba-hustlestats', deflections: [{ id: 'nba-hustle:1', personId: 42, teamId: 1610612764, validTiming: true, period: 3, seconds: 336, clock: '5:36', description: 'Official deflection' }] } };
  const r = { defensiveActivity: { rows: [{ id: 'r', player: 'Player', nbaPlayerId: 42 }] }, xmlEvents: [] };
  const entries = buildKpiClipIndex(r, g).get(kpiClipKey('defensiveActivity', 'deflectionBallPressure', 'r'));
  assert.equal(entries.length, 1); assert.match(entries[0].description, /NBA hustle/);
  assert.equal(new URL(entries[0].url).searchParams.get('inTime'), '18594500');
  assert.equal(new URL(entries[0].url).searchParams.get('outTime'), '19001500');
  g.nbaHustleEvents.gameId = '0022601219';
  assert.equal(buildKpiClipIndex(r, g).get(kpiClipKey('defensiveActivity', 'deflectionBallPressure', 'r')).length, 0);
});

test('an uncertain short pause yields a complete context clip without inventing an event timestamp', () => {
  const result = timing([shot('7:38', '2026-12-11T00:19:37Z'), shot('7:14', '2026-12-11T00:20:17Z')], { validTiming: true, period: 3, seconds: 446 });
  assert.equal(result.extended, true);
  assert.equal(result.timeActual, undefined);
  assert.match(result.method, /Between NBA plays.*extended clip/);
  assert.equal(new URL(result.url).searchParams.get('inTime'), '19193700');
  assert.equal(new URL(result.url).searchParams.get('outTime'), '19202700');
  assert.equal(timing([shot('7:38', '2026-12-11T00:19:37Z'), shot('7:14', '2026-12-11T00:22:17Z')], { validTiming: true, period: 3, seconds: 446 }), null);
});

test('turnover clips prefer the actual NBA event and can calculate timing when that event lacks UTC', () => {
  const g = { gameId, playByPlayActions: [
    action('5:40', '2026-12-11T00:00:00Z'),
    action('5:36', '2026-12-11T00:00:04Z', { actionType: 'turnover', actionNumber: 19 }),
    action('5:30', '2026-12-11T00:00:10Z'),
  ] };
  const r = { creatingAdvantages: { rows: [{ id: 'r', player: 'Player', nbaPlayerId: 42 }] }, xmlEvents: [] };
  const entries = () => buildKpiClipIndex(r, g).get(kpiClipKey('creatingAdvantages', 'turnovers', 'r'));
  assert.equal(entries()[0].id, 'action:19');
  assert.equal(new URL(entries()[0].url).searchParams.get('inTime'), '18594900');
  delete g.playByPlayActions[1].timeActual;
  assert.equal(entries()[0].id, 'action:19');
  assert.match(entries()[0].description, /NBA PBP.*Running-clock estimate/);
  assert.equal(new URL(entries()[0].url).searchParams.get('inTime'), '18594900');
});

test('all KPI player, team and calculated clips gain five seconds of lead and lag exactly once', () => {
  const g = { gameId, playByPlayActions: [action('5:36', '2026-12-11T00:00:00Z', { actionType: 'turnover', actionNumber: 19 })] };
  const r = { finishingPossessions: { rows: [{ id: 'r', player: 'Player', nbaPlayerId: 42 }] },
    creatingAdvantages: { rows: [{ id: 'r', player: 'Player', nbaPlayerId: 42 }] },
    totals: { rows: [{ id: 'r', player: 'Player', nbaPlayerId: 42 }] },
    xmlEvents: [{ instanceId: 'i', player: 'Player', target: 'finishingPossessions.boxOut', ...event }] };
  const index = buildKpiClipIndex(r, g);
  for (const key of [kpiClipKey('finishingPossessions', 'boxOut', 'r'), kpiClipKey('finishingPossessions', 'boxOut'),
    kpiClipKey('finishingPossessions', 'defTotal', 'r'), kpiClipKey('totals', 'finishPossessions', 'r')]) {
    const url = new URL(index.get(key)[0].url);
    assert.equal(url.searchParams.get('inTime'), '18595500');
    assert.equal(url.searchParams.get('outTime'), '19001500');
  }
  for (const key of [kpiClipKey('creatingAdvantages', 'turnovers', 'r'), kpiClipKey('creatingAdvantages', 'turnovers')]) {
    const url = new URL(index.get(key)[0].url);
    assert.equal(url.searchParams.get('inTime'), '18594500');
    assert.equal(url.searchParams.get('outTime'), '19001500');
  }
});

test('additional KPI lead and lag handle midnight, centiseconds and unavailable links', () => {
  const url = new URL(extendKpiClipWindow('https://clips.nba.com/?gameNo=0022601218&inTime=00000225&outTime=00001200&source=grs'));
  assert.equal(url.searchParams.get('inTime'), '23595725');
  assert.equal(url.searchParams.get('outTime'), '00001700');
  const midnight = new URL(extendKpiClipWindow('https://clips.nba.com/?inTime=23594050&outTime=23595875'));
  assert.equal(midnight.searchParams.get('outTime'), '00000375');
  assert.equal(extendKpiClipWindow(null), null);
  const invalid = 'https://clips.nba.com/?inTime=19000000&outTime=invalid';
  assert.equal(extendKpiClipWindow(invalid), invalid);
});

test('Habits player row code overrides copied player labels and keeps legitimate mixed-opponent events', () => {
  const upload = { playerField: 'Player', metricField: '@habits', parsed: { instances: [
    { id: 'wrong-label', fields: { code: ['#22 MIDDLETON'], Player: ['#5 WATKINS'], 'Defensive Rebounding': ['+ BOX OUT'] } },
    { id: 'mixed-label', fields: { code: ['#20 SARR'], Player: ['#20 SARR', 'Charlotte Hornets Player'], 'Offensive Rebounding': ['OREB'] } },
  ] } };
  const report = buildXmlKpiReport(upload);
  assert.deepEqual(report.finishingPossessions.rows.map(row => row.player), ['#22 MIDDLETON', '#20 SARR']);
  assert.equal(report.finishingPossessions.rows[0].values.boxOut, 1);
  assert.equal(report.finishingPossessions.rows[1].values.oreb, 1);
  assert.equal(report.finishingPossessions.totals.boxOut, 1);
});

test('unnumbered Habits player rows use a unique exact game-roster identity, including blank Player labels', () => {
  const game = { homeTeam: { teamId: 1610612764 }, boxScore: { home: { players: [
    { personId: 1642578, firstName: 'John', familyName: 'Ukomadu', jerseyNum: '14', minutes: 'PT3M11S' },
    { personId: 1, firstName: 'First', familyName: 'Williams' },
    { personId: 2, firstName: 'Second', familyName: 'Williams' },
  ] } } };
  const upload = { playerField: 'Player', metricField: '@habits', parsed: { instances: [
    { id: 'named', fields: { code: ['UKOMADU'], Rebounding: ['OREB'] } },
    { id: 'ambiguous', fields: { code: ['WILLIAMS'], Rebounding: ['OREB'] } },
    { id: 'timeline', fields: { code: ['#14 UKOMADU MINUTES'], Player: ['#14 UKOMADU'], Rebounding: ['OREB'] } },
    { id: 'team', fields: { code: ['Washington Wizards'], Player: ['#14 UKOMADU'], Rebounding: ['OREB'] } },
  ] } };
  const report = buildXmlKpiReport(upload, game);
  for (const key of ['finishingPossessions', 'creatingAdvantages', 'defensiveActivity', 'totals']) {
    assert.deepEqual(report[key].rows.map(row => [row.player, row.nbaPlayerId]), [['#14 UKOMADU', '1642578']]);
  }
  assert.equal(report.finishingPossessions.rows[0].values.oreb, 1);
  assert.equal(report.finishingPossessions.totals.oreb, 1);
  assert.equal(report.xmlEvents.length, 1);
});
