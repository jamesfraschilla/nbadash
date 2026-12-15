import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOfficialKpiStats, NBA_KPI_FIELDS } from './kpiOfficialStats.js';

const gameId = '0022601218';
function fixture() {
  const report = { teamId: 1610612764 };
  for (const [section, fields] of Object.entries(NBA_KPI_FIELDS)) {
    const values = Object.fromEntries(Object.keys(fields).map(key => [key, 999]));
    report[section] = { rows: [{ id: 'xml-1', nbaPlayerId: 42, player: '#42 Imported Player', values: { ...values, custom: -2 } }], totals: { ...values }, seasonAverage: { ...values } };
  }
  const player = { personId: 42, reboundsDefensive: 0, reboundsOffensive: 2, assists: 12, turnovers: 1, steals: 3, blocks: 4 };
  const game = { gameId, gameStatus: 3, feedAvailability: { source: 'nba-api' }, awayTeam: { teamId: 1610612764 },
    boxScore: { away: { teamId: 1610612764, players: [player] } } };
  return { report, game, player };
}

test('NBA counts override every protected XML player/total/average value, preserving official zero', () => {
  const { report, game } = fixture();
  const before = structuredClone(report);
  const result = applyOfficialKpiStats(report, game, gameId);
  assert.equal(result.finishingPossessions.rows[0].values.dreb, 0);
  assert.equal(result.finishingPossessions.rows[0].values.oreb, 2);
  assert.equal(result.creatingAdvantages.rows[0].values.assists, 12);
  assert.equal(result.creatingAdvantages.rows[0].values.turnovers, 1);
  assert.equal(result.defensiveActivity.rows[0].values.steals, 3);
  assert.equal(result.defensiveActivity.rows[0].values.blocks, 4);
  for (const [section, fields] of Object.entries(NBA_KPI_FIELDS)) {
    for (const [key, field] of Object.entries(fields)) {
      assert.equal(result[section].totals[key], field ? result[section].rows[0].values[key] : undefined);
      assert.equal(result[section].seasonAverage[key], undefined);
    }
    assert.equal(result[section].rows[0].values.custom, -2);
    assert.equal(result[section].rows[0].player, '#42 Imported Player');
  }
  assert.deepEqual(report, before);
});

test('legacy potential-assist fields never populate SP; explicit XML is a backup for absent NBA SP/HA', () => {
  const { report, game, player } = fixture();
  player.PASS_POTENTIAL_AST = 23;
  player.assistOpportunities = 11;
  report.creatingAdvantages.rows[0].values.sp = 7;
  report.creatingAdvantages.rows[0].values.ha = 2;
  const result = applyOfficialKpiStats(report, game, gameId).creatingAdvantages;
  assert.equal(result.rows[0].values.sp, 7);
  assert.equal(result.rows[0].values.ha, 2);
  assert.equal(result.rows[0].statSources.sp, 'xml');
  assert.equal(result.totals.sp, 7);
  assert.equal(result.seasonAverage.sp, undefined);
});

for (const [name, change] of [
  ['wrong game', g => { g.gameId = '0022601219'; }],
  ['unknown source', g => { g.feedAvailability.source = 'xml'; }],
  ['pregame', g => { g.gameStatus = 1; }],
  ['segment box score', g => { g.segmentDataQuality = { source: 'nba-period-boxscore' }; }],
  ['wrong team', g => { g.boxScore.away.teamId = 1610612754; }],
]) test(`rejects ${name} without falling back to XML`, () => {
  const { report, game } = fixture();
  change(game);
  const result = applyOfficialKpiStats(report, game, gameId);
  assert.equal(result.finishingPossessions.rows[0].values.dreb, undefined);
  assert.equal(result.finishingPossessions.totals.dreb, undefined);
});

test('requires resolved NBA IDs and never adds roster players to the XML report', () => {
  const { report, game } = fixture();
  delete report.finishingPossessions.rows[0].nbaPlayerId;
  report.finishingPossessions.rows[0].id = 42;
  const result = applyOfficialKpiStats(report, game, gameId);
  assert.equal(result.finishingPossessions.rows[0].values.dreb, undefined);
  assert.equal(result.finishingPossessions.rows.length, 1);
  assert.deepEqual(applyOfficialKpiStats({}, game, gameId).finishingPossessions.rows, []);
});

test('missing or invalid NBA cells use XML; unmatched/duplicate rows still cannot produce misleading totals', () => {
  for (const invalid of [undefined, null, '', -1, NaN]) {
    const { report, game, player } = fixture();
    player.reboundsDefensive = invalid;
    assert.equal(applyOfficialKpiStats(report, game, gameId).finishingPossessions.rows[0].values.dreb, 999);
  }
  const { report, game } = fixture();
  report.finishingPossessions.rows.push({ nbaPlayerId: 99, values: { dreb: 999 } });
  assert.equal(applyOfficialKpiStats(report, game, gameId).finishingPossessions.totals.dreb, undefined);
  report.finishingPossessions.rows[1].nbaPlayerId = 42;
  assert.equal(applyOfficialKpiStats(report, game, gameId).finishingPossessions.totals.dreb, undefined);
});

test('report totals sum matched players instead of adding team rebounds or unrelated roster entries', () => {
  const { report, game } = fixture();
  game.boxScore.away.totals = { reboundsDefensive: 50 };
  game.boxScore.away.players.push({ personId: 100, reboundsDefensive: 20 });
  assert.equal(applyOfficialKpiStats(report, game, gameId).finishingPossessions.totals.dreb, 0);
});

 test('SP displays the event-derived scoring-pass count, including zero, and sums report players', () => {
  const { report, game, player } = fixture();
  player.scoringPasses = 11;
  let result = applyOfficialKpiStats(report, game, gameId).creatingAdvantages;
  assert.equal(result.rows[0].values.sp, 11);
  assert.equal(result.totals.sp, 11);
  player.scoringPasses = 0;
  result = applyOfficialKpiStats(report, game, gameId).creatingAdvantages;
  assert.equal(result.rows[0].values.sp, 0);
  assert.equal(result.totals.sp, 0);
});

 test('HA uses official secondary assists, including zero, and totals only matched report players', () => {
  for (const ha of [0, 3]) {
    const { report, game, player } = fixture();
    player.secondaryAssists = ha;
    const result = applyOfficialKpiStats(report, game, gameId).creatingAdvantages;
    assert.equal(result.rows[0].values.ha, ha);
    assert.equal(result.totals.ha, ha);
    assert.equal(result.seasonAverage.ha, undefined);
  }
});

test('Deflections use NBA hustle counts rather than XML ball pressure tags, including zero', () => {
  for (const deflections of [0, 6]) {
    const { report, game, player } = fixture(); player.deflections = deflections;
    const result = applyOfficialKpiStats(report, game, gameId).defensiveActivity;
    assert.equal(result.rows[0].values.deflectionBallPressure, deflections);
    assert.equal(result.totals.deflectionBallPressure, deflections);
  }
  const { report, game } = fixture();
  assert.equal(applyOfficialKpiStats(report, game, gameId).defensiveActivity.rows[0].values.deflectionBallPressure, 999);
});

for (const [section, fields] of Object.entries(NBA_KPI_FIELDS)) for (const [key, field] of Object.entries(fields)) {
  test(`${section}.${key}: a single-player omission uses XML, then zero, without changing other NBA counts`, () => {
    const { report, game, player } = fixture();
    player[field] = 5;
    game.boxScore.away.players.push({ personId: 77 });
    report[section].rows.push({ id: 'xml-77', nbaPlayerId: 77, player: '#77 Backup', values: { [key]: 3 } });
    let result = applyOfficialKpiStats(report, game, gameId)[section];
    assert.equal(result.rows[0].values[key], 5);
    assert.equal(result.rows[0].statSources[key], 'nba');
    assert.equal(result.rows[1].values[key], 3);
    assert.equal(result.rows[1].statSources[key], 'xml');
    assert.equal(result.totals[key], 8);
    delete report[section].rows[1].values[key];
    result = applyOfficialKpiStats(report, game, gameId)[section];
    assert.equal(result.rows[1].values[key], 0);
    assert.equal(result.rows[1].statSources[key], 'omitted-zero');
    assert.equal(result.totals[key], 5);
    game.boxScore.away.players[1][field] = 0;
    report[section].rows[1].values[key] = 3;
    result = applyOfficialKpiStats(report, game, gameId)[section];
    assert.equal(result.rows[1].values[key], 0);
    assert.equal(result.rows[1].statSources[key], 'nba');
  });
}

test('an unavailable whole feed without XML evidence remains unavailable, rather than inventing zeros', () => {
  const { report, game } = fixture();
  delete report.defensiveActivity.rows[0].values.deflectionBallPressure;
  const result = applyOfficialKpiStats(report, game, gameId).defensiveActivity;
  assert.equal(result.rows[0].values.deflectionBallPressure, undefined);
  assert.equal(result.rows[0].statSources.deflectionBallPressure, 'unavailable');
  assert.equal(result.totals.deflectionBallPressure, undefined);
});
