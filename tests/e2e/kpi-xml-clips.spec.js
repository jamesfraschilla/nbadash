import { test, expect } from '@playwright/test';
import { mockSharedKpiReports } from '../fixtures/sharedKpiReports.js';
import { minutesFixture } from '../fixtures/minutesExplorer.js';
const xml = `<file><ALL_INSTANCES>
<instance><code>Box Out</code><label><group>Player</group><text>Trae Young</text></label><label><group>Period</group><text>3</text></label><label><group>GameTime</group><text>00:06:24</text></label></instance>
<Instance Player="Trae Young" Code="Box Out" Period="3" GameTime="00:07:00" />
<Instance Player="Trae Young" Code="DREB" Period="3" GameTime="00:06:24" />
<Instance Player="Trae Young" Code="Unfamiliar Tag" Period="3" GameTime="00:06:24" />
</ALL_INSTANCES></file>`;
async function setup(page, context, sharedBackend, secondaryAssists, playByPlay) {
  const { game } = minutesFixture();
  game.gameId = '0022601218'; game.gameStatus = 3;
  game.feedAvailability = { source: 'nba-api', limited: true, playByPlay: true };
  game.homeTeam.teamId = 1610612764;
  game.boxScore.home = { teamId: 1610612764, players: [{ personId: 42, minutes: 'PT35M00S', firstName: 'Trae', familyName: 'Young', reboundsDefensive: 2, reboundsOffensive: 0, assists: 12, scoringPasses: 11, turnovers: 1, steals: 1, blocks: 0, deflections: 1 }] };
  if (secondaryAssists !== undefined) game.boxScore.home.players[0].secondaryAssists = secondaryAssists;
  game.playByPlayActions = playByPlay || ['5:36', '5:00'].map((clock, i) => ({ period: 3, clock, timeActual: `2026-12-11T00:0${i}:00Z`, personId: 42, teamId: 1610612764, actionType: 'rebound', subType: 'defensive', actionNumber: i + 1 }));
  await page.route('**/game-metadata', route => route.fulfill({ json: { game: { ...game, gameId: route.request().postDataJSON().primaryGameId || game.gameId } } }));
  await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
  const backend = await mockSharedKpiReports(page, sharedBackend);
  await context.route('https://clips.nba.com/**', route => route.fulfill({ contentType: 'text/html', body: 'Video' }));
  await page.goto(`/#/g/${game.gameId}/kpis`);
  await expect(page.getByRole('heading', { name: 'Game KPI Tables' })).toBeVisible();
  return Object.assign(backend, { game });
}
const upload = async (page, text = xml, name = 'test-kpi.xml') => {
  const replace = page.getByLabel('Replace KPI XML');
  const initial = page.getByLabel('Upload KPI XML');
  await expect.poll(async () => await replace.isEnabled() || await initial.isEnabled()).toBe(true);
  await (await replace.isEnabled() ? replace : initial).setInputFiles({ name, mimeType: 'text/xml', buffer: Buffer.from(text) });
  await expect.poll(async () => await replace.isEnabled() || await initial.isEnabled()).toBe(true);
};
const deleteXml = async page => { page.once('dialog', dialog => dialog.accept()); await page.getByRole('button', { name: 'Delete XML', exact: true }).click(); };
async function rawReport(page, backend) {
  return page.evaluate(async row => {
    const { buildXmlKpiReport, parseKpiXml } = await import('/nbadash/src/kpiXml.js');
    return buildXmlKpiReport({ parsed: parseKpiXml(row.xml_text), ...row.config });
  }, backend.store.get('0022601218'));
}

test('XML populates event counts, keeps official stats, maps tags, persists, and uses one video tab', async ({ page, context }, testInfo) => {
  await setup(page, context);
  await upload(page);
  const finishing = page.getByRole('table', { name: 'Finishing Possessions', exact: true });
  const row = finishing.locator('tbody tr');
  await expect(row.getByRole('rowheader')).toHaveText('Trae Young');
  await expect(row.locator('td').nth(1)).toHaveText('2'); // NBA DREB overrides XML's one instance.
  await expect(row.locator('td').nth(2)).toHaveText('2');
  await page.getByLabel('Map XML stat Unfamiliar Tag').selectOption('finishingPossessions.crashImpact');
  await expect(row.locator('td').nth(9)).toHaveText('1');
  await row.getByRole('button', { name: /Box Out 2 — view plays/ }).click();
  let dialog = page.getByRole('dialog', { name: 'Trae Young · Box Out' });
  await expect(dialog.getByRole('list', { name: 'Matching plays' }).getByRole('button')).toHaveCount(2);
  await expect(dialog).toContainText('Q3 5:36');
  expect(context.pages()).toHaveLength(1);
  const popup = context.waitForEvent('page');
  await dialog.getByRole('button', { name: 'Open first clip' }).click();
  const video = await popup;
  await video.waitForURL('https://clips.nba.com/**');
  expect(new URL(video.url()).searchParams.get('inTime')).toBe('18595500');
  expect(new URL(video.url()).searchParams.get('outTime')).toBe('19001500');
  await page.bringToFront();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => new URL(video.url()).searchParams.get('inTime')).toBe('19005500');
  expect(context.pages()).toHaveLength(2);
  await page.bringToFront();
  await dialog.getByRole('button', { name: 'Close play list' }).click();
  await row.getByRole('button', { name: /DREB 2 — view plays/ }).click();
  dialog = page.getByRole('dialog', { name: 'Trae Young · DREB' });
  await expect(dialog.getByRole('list').getByRole('button')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Close play list' }).click();
  await finishing.locator('tfoot tr').first().getByRole('button', { name: /Box Out 2 — view plays/ }).click();
  await expect(page.getByRole('dialog', { name: 'Total · Box Out' }).getByRole('list').getByRole('button')).toHaveCount(2);
  await page.getByRole('button', { name: 'Close play list' }).click();
  await page.reload();
  await expect(row.locator('td').nth(9)).toHaveText('1');
  await page.getByRole('region', { name: 'Game KPI reports', exact: true }).screenshot({ path: testInfo.outputPath('kpi-xml-import.png') });
  await deleteXml(page);
  await expect(finishing.locator('tbody')).toContainText('Trae Young');
});

test('bad XML and wrong-game imports preserve the previous test report', async ({ page, context }) => {
  await setup(page, context);
  await upload(page);
  await upload(page, '<broken>');
  await expect(page.getByRole('alert')).toContainText('malformed');
  await expect(page.getByRole('table', { name: 'Finishing Possessions', exact: true }).locator('tbody')).toContainText('Trae Young');
  await upload(page, '<root><Instance Player="Wrong" Code="Box Out" GameID="0022600999" Period="1" GameTime="00:01:00" /></root>');
  await expect(page.getByRole('alert')).toContainText('does not match');
  await upload(page, '<!DOCTYPE root [<!ENTITY x "test">]><root/>');
  await expect(page.getByRole('alert')).toContainText('entity declarations');
});

 test('unfamiliar XML fields and player names can be mapped, with unavailable timing disclosed', async ({ page, context }) => {
  await setup(page, context);
  await upload(page, '<root><Instance><AthleteName>Imported Guard</AthleteName><Action>Custom Effort</Action><Period>3</Period><GameTime>bad</GameTime></Instance></root>');
  await page.getByLabel('Player field').selectOption('AthleteName');
  await page.getByLabel('Stat field').selectOption('Action');
  await page.getByLabel('Map XML stat Custom Effort').selectOption('defensiveActivity.blowUpPhysicality');
  await page.getByLabel('NBA player for Imported Guard').selectOption('42');
  const table = page.getByRole('table', { name: 'Defensive Activity', exact: true });
  await expect(table.locator('tbody td').nth(1)).toHaveText('1');
  await table.locator('tbody').getByRole('button', { name: /Blow Up \/ Physicality 1 — view plays/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Imported Guard · Blow Up / Physicality' });
  await expect(dialog).toContainText('Clock unavailable');
  await expect(dialog.getByRole('button', { name: 'Open first clip' })).toBeDisabled();
  expect(context.pages()).toHaveLength(1);
});

if (process.env.KPI_AUDIT_XML) test('the supplied Habits export produces the verified player-only KPI counts', async ({ page, context }, testInfo) => {
  const backend = await setup(page, context);
  await expect(page.getByLabel('Upload KPI XML')).toBeEnabled();
  await page.getByLabel('Upload KPI XML').setInputFiles(process.env.KPI_AUDIT_XML);
  await expect(page.getByText(/Habits export recognized: 458 player instances/)).toBeVisible();
  const raw = await page.evaluate(async row => {
    const { buildXmlKpiReport, parseKpiXml } = await import('/nbadash/src/kpiXml.js');
    const upload = { parsed: parseKpiXml(row.xml_text), ...row.config };
    const report = buildXmlKpiReport(upload);
    return { profile: upload.parsed.profile, instances: upload.parsed.instances.length, rows: Object.fromEntries(['finishingPossessions', 'creatingAdvantages', 'defensiveActivity'].map(s => [s, report[s].rows.map(r => ({ player: r.player, values: r.values }))])), totals: Object.fromEntries(['finishingPossessions', 'creatingAdvantages', 'defensiveActivity'].map(s => [s, report[s].totals])) };
  }, backend.store.get('0022601218'));
  await testInfo.attach('habits-kpi-audit.json', { body: JSON.stringify(raw, null, 2), contentType: 'application/json' });
  expect(raw.instances).toBe(2397);
  expect(raw.rows.finishingPossessions).toHaveLength(9);
  expect(raw.totals.finishingPossessions.boxOut).toBe(24);
  expect(raw.totals.finishingPossessions.missedBoxOut).toBe(5);
  expect(raw.totals.finishingPossessions.crashImpact).toBe(10);
  expect(raw.totals.finishingPossessions.stay).toBe(12);
  expect(raw.totals.creatingAdvantages.screenCutReshape).toBe(46);
  expect(raw.totals.creatingAdvantages.paintAndKick).toBe(7);
  expect(raw.totals.creatingAdvantages.nextAction).toBe(6);
  expect(raw.totals.creatingAdvantages.poorSpacingError).toBe(4);
  expect(raw.totals.creatingAdvantages.badOff).toBe(2);
  expect(raw.totals.defensiveActivity.deflectionBallPressure).toBe(12);
  expect(raw.totals.defensiveActivity.gotScreened).toBe(43);
  expect(raw.totals.defensiveActivity.nsb).toBeUndefined();
});

test('Habits label groups preserve signs, exclude timeline copies, and deduplicate cross-group rebounds', async ({ page, context }) => {
  const backend = await setup(page, context);
  const labels = pairs => pairs.map(([group, text]) => `<label><group>${group}</group><text>${text}</text></label>`).join('');
  const instance = (code, start, pairs) => `<instance><code>${code}</code><start>${start}</start><end>${start + 8}</end>${labels([['Player', '#3 YOUNG'], ['Period', '3'], ['GameTime', '00:06:24'], ...pairs])}</instance>`;
  const xml = `<file>${instance('#3 YOUNG', 100, [['Defensive Rebounding', '+ BOX OUT']])}${instance('#3 YOUNG', 110, [['Defensive Rebounding', '- BOX OUT']])}${instance('#3 YOUNG', 120, [['Create and Keep Advantage', 'SCR / CUT / RS']])}${instance('#3 YOUNG', 130, [['Disruptions and Ball Pressure', 'SCREENED']])}${instance('#3 YOUNG MINUTES', 140, [['Defensive Rebounding', '+ BOX OUT']])}${instance('Full Game', 150, [['Defensive Rebounding', '+ BOX OUT']])}${instance('#3 YOUNG', 160, [['Offensive Rebounding', 'OREB']])}${instance('#3 YOUNG', 160.2, [['Rebounding', 'OREB']])}</file>`;
  await upload(page, xml);
  const raw = await rawReport(page, backend);
  expect(raw.finishingPossessions.rows).toHaveLength(1);
  expect(raw.finishingPossessions.rows[0].player).toBe('#3 YOUNG');
  expect(raw.finishingPossessions.totals.boxOut).toBe(1);
  expect(raw.finishingPossessions.totals.missedBoxOut).toBe(1);
  expect(raw.finishingPossessions.totals.oreb).toBe(1);
  expect(raw.creatingAdvantages.totals.screenCutReshape).toBe(1);
  expect(raw.defensiveActivity.totals.gotScreened).toBe(1);
});

test('manual possessions and shot attempts persist per game and player, including zero and cleared entries', async ({ page, context }) => {
  await setup(page, context);
  await upload(page);
  const input = name => page.getByRole('spinbutton', { name, exact: true });
  const defenseShots = input('Trae Young: Finishing Possessions · Shot Att # (Defense)');
  const offenseShots = input('Trae Young: Finishing Possessions · Shot Att # (Offense)');
  const offensePoss = input('Trae Young: Creating Advantages · Poss #');
  const defensePoss = input('Trae Young: Defensive Activity · Poss #');
  await expect(defenseShots).toHaveValue('');
  await defenseShots.fill('71'); await offenseShots.fill('63');
  await offensePoss.fill('85'); await defensePoss.fill('0');
  const finishing = page.getByRole('table', { name: 'Finishing Possessions', exact: true });
  await expect(finishing.locator('tfoot tr').first().locator('td').nth(0)).toHaveText('71');
  await expect(page.getByText('Shared KPI data is up to date.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(defenseShots).toHaveValue('71');
  await expect(offenseShots).toHaveValue('63');
  await expect(offensePoss).toHaveValue('85');
  await expect(defensePoss).toHaveValue('0');
  await defenseShots.fill('');
  await expect(finishing.locator('tfoot tr').first().locator('td').nth(0)).toHaveText('');
  await deleteXml(page);
  await upload(page);
  await expect(offensePoss).toHaveValue('85');
  await expect(defenseShots).toHaveValue('');
  await page.goto('/#/g/0022601219/kpis');
  await upload(page);
  await expect(offensePoss).toHaveValue('');
  await page.goto('/#/g/0022601218/kpis');
  await expect(offensePoss).toHaveValue('85');
});

 test('shared XML, mappings and manual entries appear in a fresh browser and deletion never restores a local preview', async ({ page, context, browser }) => {
  const backend = await setup(page, context);
  await upload(page, xml, 'shared-habits.xml');
  await expect(page.getByRole('link', { name: 'Sample XML' })).toHaveCount(0);
  await expect(page.getByLabel('Upload KPI XML')).toBeDisabled();
  await expect(page.getByLabel('Replace KPI XML')).toBeEnabled();
  const fresh = await browser.newContext({ baseURL: 'http://127.0.0.1:4174/nbadash/' });
  const viewer = await fresh.newPage();
  await setup(viewer, fresh, backend);
  await expect(viewer.getByText('Current XML: shared-habits.xml', { exact: true })).toBeVisible();
  await expect(viewer.getByRole('table', { name: 'Finishing Possessions', exact: true }).locator('tbody')).toContainText('Trae Young');
  await page.getByRole('spinbutton', { name: 'Trae Young: Creating Advantages · Poss #', exact: true }).fill('85');
  await expect(page.getByText('Shared KPI data is up to date.', { exact: true })).toBeVisible();
  await viewer.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(viewer.getByRole('spinbutton', { name: 'Trae Young: Creating Advantages · Poss #', exact: true })).toHaveValue('85');
  // Establish the steady-state baseline after the first cross-browser update;
  // development StrictMode may overlap the two initial document loads.
  const beforeXmlReads = backend.requests.filter(r => r.select === 'xml_text').length;
  await page.getByRole('spinbutton', { name: 'Trae Young: Creating Advantages · Poss #', exact: true }).fill('86');
  await expect(page.getByText('Shared KPI data is up to date.', { exact: true })).toBeVisible();
  await viewer.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(viewer.getByRole('spinbutton', { name: 'Trae Young: Creating Advantages · Poss #', exact: true })).toHaveValue('86');
  expect(backend.requests.filter(r => r.select === 'xml_text').length).toBe(beforeXmlReads);
  await upload(page, xml.replaceAll('Trae Young', 'New Player'), 'replacement.xml');
  await viewer.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(viewer.getByText('Current XML: replacement.xml', { exact: true })).toBeVisible();
  await deleteXml(page);
  await expect(page.getByText('No XML uploaded', { exact: true })).toBeVisible();
  await viewer.evaluate(() => { localStorage.setItem('kpi-xml-preview:v1:0022601218', '{"fileName":"stale.xml","parsed":{"instances":[{}],"fieldNames":[]}}'); window.dispatchEvent(new Event('focus')); });
  await expect(viewer.getByText('No XML uploaded', { exact: true })).toBeVisible();
  await viewer.reload();
  await expect(viewer.getByText('No XML uploaded', { exact: true })).toBeVisible();
  expect(backend.store.get('0022601218').xml_text).toBeNull();
  await fresh.close();
});

test('failed replacements keep the shared file and failed manual edits stay available for an explicit retry', async ({ page, context }) => {
  const backend = await setup(page, context);
  await upload(page, xml, 'original.xml');
  backend.failWrites = true;
  await upload(page, xml.replaceAll('Trae Young', 'Unsaved Player'), 'failed.xml');
  await expect(page.getByText('Current XML: original.xml', { exact: true })).toBeVisible();
  expect(backend.store.get('0022601218').file_name).toBe('original.xml');
  const input = page.getByRole('spinbutton', { name: 'Trae Young: Creating Advantages · Poss #', exact: true });
  await input.fill('85');
  await expect(page.getByRole('button', { name: 'Retry entries', exact: true })).toBeVisible();
  await expect(input).toHaveValue('85');
  expect(backend.store.get('0022601218').manual_entries['NBA:42']).toBeUndefined();
  backend.failWrites = false;
  await page.getByRole('button', { name: 'Retry entries', exact: true }).click();
  await expect(page.getByText('Shared KPI data is up to date.', { exact: true })).toBeVisible();
  expect(backend.store.get('0022601218').manual_entries['NBA:42']['creatingAdvantages.possessions']).toBe(85);
});

 test('a concurrent replacement wins over a stale replace/delete without displaying the losing XML', async ({ page, context }) => {
  const backend = await setup(page, context);
  await upload(page, xml, 'original.xml');
  backend.beforeWrite = p => {
    if (p.p_action !== 'replace') return;
    backend.beforeWrite = null;
    const row = backend.store.get('0022601218');
    backend.store.set('0022601218', { ...row, revision: row.revision + 1, file_id: 'other-file', file_name: 'other-user.xml', xml_text: xml.replaceAll('Trae Young', 'Other Player') });
  };
  await upload(page, xml.replaceAll('Trae Young', 'Losing Player'), 'losing.xml');
  await expect(page.getByText('Current XML: other-user.xml', { exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Finishing Possessions', exact: true }).locator('tbody')).toContainText('Other Player');
  await expect(page.getByRole('table', { name: 'Finishing Possessions', exact: true }).locator('tbody')).not.toContainText('Losing Player');
  backend.beforeWrite = p => {
    if (p.p_action !== 'delete') return;
    backend.beforeWrite = null;
    const row = backend.store.get('0022601218');
    backend.store.set('0022601218', { ...row, revision: row.revision + 1, file_id: 'newer-file', file_name: 'newest.xml' });
  };
  await deleteXml(page);
  await expect(page.getByText('Current XML: newest.xml', { exact: true })).toBeVisible();
  expect(backend.store.get('0022601218').xml_text).not.toBeNull();
});

test('weighted scores use NBA counts and ratings recalculate from shared manual denominators', async ({ page, context }) => {
  await setup(page, context);
  const tags = ['Box Out', 'Opp OREB', 'Missed Box Out', 'Crash Impact', 'Stay'];
  const complete = `<root>${tags.map(Stat => `<Instance Player="Trae Young" Stat="${Stat}" Period="3" GameTime="00:06:24" />`).join('')}</root>`;
  await upload(page, complete);
  const finishing = page.getByRole('table', { name: 'Finishing Possessions', exact: true });
  const row = finishing.locator('tbody tr');
  await expect(row.locator('td').nth(5)).toHaveText('4');
  await expect(row.locator('td').nth(11)).toHaveText('0');
  await expect(row.locator('td').nth(13)).toHaveText('—');
  await page.getByRole('spinbutton', { name: 'Trae Young: Finishing Possessions · Shot Att # (Defense)', exact: true }).fill('10');
  await page.getByRole('spinbutton', { name: 'Trae Young: Finishing Possessions · Shot Att # (Offense)', exact: true }).fill('5');
  await expect(row.locator('td').nth(6)).toHaveText('0.40');
  await expect(row.locator('td').nth(12)).toHaveText('0.00');
  await expect(row.locator('td').nth(13)).toHaveText('0.20');
  await expect(finishing.locator('tfoot tr').first().locator('td').nth(13)).toHaveText('0.20');
  await expect(page.getByRole('table', { name: 'Totals', exact: true }).locator('tbody td').first()).toHaveText('0.20');
  await row.getByRole('button', { name: /Def Total 4 — view plays/ }).click();
  await expect(page.getByRole('dialog', { name: 'Trae Young · Def Total' })).toContainText('Dashboard: 4');
  await page.getByRole('button', { name: 'Close play list' }).click();
  await page.getByRole('spinbutton', { name: 'Trae Young: Finishing Possessions · Shot Att # (Defense)', exact: true }).fill('20');
  await expect(row.locator('td').nth(13)).toHaveText('0.10');
  await expect(page.getByText('Shared KPI data is up to date.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(row.locator('td').nth(13)).toHaveText('0.10');
});

test('NSB is absent and Blow By / No Stick has its own count and penalty', async ({ page, context }) => {
  await setup(page, context);
  const stats = ['Deflection / Ball Press', 'Blow Up / Physicality', 'Bad Foul', 'Poor Coverage', 'Got Screened', 'Blow By / No Stick', 'NSB'];
  await upload(page, `<root>${stats.map(Stat => `<Instance Player="Trae Young" Stat="${Stat}" Period="3" GameTime="00:06:24" />`).join('')}</root>`);
  const table = page.getByRole('table', { name: 'Defensive Activity', exact: true });
  const row = table.locator('tbody tr');
  await expect(table.getByRole('columnheader', { name: /^NSB/ })).toHaveCount(0);
  await expect(row.locator('td').nth(8)).toHaveText('1');
  await expect(row.locator('td').nth(9)).toHaveText('1');
  await page.getByRole('spinbutton', { name: 'Trae Young: Defensive Activity · Poss #', exact: true }).fill('10');
  await expect(row.locator('td').nth(10)).toHaveText('0.10');
});

async function blockKpiDraftBackup(page) {
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (String(key).startsWith('kpi-report-pending:')) throw new DOMException('Storage full', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
}

test('unavailable browser backup does not flash warnings or move the table while shared saves succeed', async ({ page, context }) => {
  const backend = await setup(page, context);
  await upload(page);
  await blockKpiDraftBackup(page);
  backend.delayManualMs = 120;
  const input = page.getByRole('spinbutton', { name: 'Trae Young: Finishing Possessions · Shot Att # (Defense)', exact: true });
  await input.focus();
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.kpiWarningMessages = []; window.kpiTablePositions = []; window.kpiMeasuring = true;
    const observer = new MutationObserver(() => {
      for (const alert of document.querySelectorAll('[role="alert"]')) if (/browser backup/i.test(alert.textContent)) window.kpiWarningMessages.push(alert.textContent);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.kpiWarningObserver = observer;
    const measure = () => {
      window.kpiTablePositions.push(document.querySelector('[aria-label="Finishing Possessions"] table').getBoundingClientRect().top);
      if (window.kpiMeasuring) requestAnimationFrame(measure);
    };
    measure();
  });
  await input.pressSequentially('71', { delay: 140 });
  await expect(page.getByText('Shared KPI data is up to date.', { exact: true })).toBeVisible();
  const observed = await page.evaluate(() => {
    window.kpiMeasuring = false; window.kpiWarningObserver.disconnect();
    return { messages: window.kpiWarningMessages, positions: window.kpiTablePositions };
  });
  expect(observed.messages).toEqual([]);
  expect(Math.max(...observed.positions) - Math.min(...observed.positions)).toBeLessThanOrEqual(1);
  expect(backend.store.get('0022601218').manual_entries['NBA:42']['finishingPossessions.defShotAttempts']).toBe(71);
  await page.reload();
  await expect(input).toHaveValue('71');
});

test('the backup warning is shown only alongside a failed shared save and clears after retry', async ({ page, context }) => {
  const backend = await setup(page, context);
  await upload(page);
  await blockKpiDraftBackup(page);
  backend.failWrites = true;
  const input = page.getByRole('spinbutton', { name: 'Trae Young: Creating Advantages · Poss #', exact: true });
  await input.fill('85');
  await expect(page.getByRole('alert')).toContainText('Entry not shared.');
  await expect(page.getByRole('alert')).toContainText('Browser backup is also unavailable.');
  await expect(input).toHaveValue('85');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('alert')).toContainText('Keep this page open and retry.');
  backend.failWrites = false;
  await page.getByRole('button', { name: 'Retry entries', exact: true }).click();
  await expect(page.getByText('Shared KPI data is up to date.', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(backend.store.get('0022601218').manual_entries['NBA:42']['creatingAdvantages.possessions']).toBe(85);
});

test('official hockey assists populate player and total cells while XML provides the clip', async ({ page, context }) => {
  await setup(page, context, undefined, 3);
  await upload(page, xml.replace('</ALL_INSTANCES>', '<Instance Player="Trae Young" Code="HA" Period="3" GameTime="00:06:24" /></ALL_INSTANCES>'));
  const table = page.getByRole('table', { name: 'Creating Advantages', exact: true });
  const cell = table.locator('tbody').getByRole('button', { name: /HA 3 — view plays/ });
  await expect(cell).toBeVisible();
  await expect(table.locator('tfoot tr').first().getByRole('button', { name: /HA 3 — view plays/ })).toBeVisible();
  await cell.click();
  const dialog = page.getByRole('dialog', { name: 'Trae Young · HA' });
  await expect(dialog.getByRole('list', { name: 'Matching plays' }).getByRole('button')).toHaveCount(1);
  await expect(dialog).toContainText('Q3 5:36');
});

test('XML clip lists recover nearby shots and continuous clock estimates with clear timing labels', async ({ page, context }) => {
  await setup(page, context, undefined, undefined, [
    { period: 3, clock: '5:31', actionType: '3pt', teamId: 1610612754, personId: 99, timeActual: '2026-12-11T00:00:00Z' },
    { period: 3, clock: '4:40', actionType: '2pt', teamId: 1610612764, personId: 42, timeActual: '2026-12-11T00:01:00Z' },
    { period: 3, clock: '4:30', actionType: 'foul', personId: 99, timeActual: '2026-12-11T00:01:10Z' },
  ]);
  await upload(page, xml.replace('</ALL_INSTANCES>', '<Instance Player="Trae Young" Code="Paint &amp; Kick" Period="3" GameTime="00:07:24" /></ALL_INSTANCES>'));
  await page.getByRole('table', { name: 'Finishing Possessions', exact: true }).locator('tbody').getByRole('button', { name: /Box Out 2 — view plays/ }).click();
  let dialog = page.getByRole('dialog', { name: 'Trae Young · Box Out' });
  await expect(dialog).toContainText('Nearby shot · Q3 5:31 (approximate)');
  await expect(dialog.getByRole('button', { name: 'Open first clip' })).toBeEnabled();
  const popup = context.waitForEvent('page');
  await dialog.getByRole('button', { name: 'Open first clip' }).click();
  const video = await popup; await video.waitForURL('https://clips.nba.com/**');
  expect(new URL(video.url()).searchParams.get('inTime')).toBe('18595500');
  expect(new URL(video.url()).searchParams.get('outTime')).toBe('19001500');
  await page.bringToFront(); await dialog.getByRole('button', { name: 'Close play list' }).click();
  await page.getByRole('table', { name: 'Creating Advantages', exact: true }).locator('tbody').getByRole('button', { name: /Paint & Kick 1 — view plays/ }).click();
  dialog = page.getByRole('dialog', { name: 'Trae Young · Paint & Kick' });
  await expect(dialog).toContainText('Running-clock estimate');
  await dialog.getByRole('button', { name: 'Open first clip' }).click();
  await expect.poll(() => new URL(video.url()).searchParams.get('inTime')).toBe('19005900');
  expect(context.pages()).toHaveLength(2);
});

test('expanded KPI tab exports a four-page PDF and hides Export when collapsed', async ({ page, context }, testInfo) => {
  await setup(page, context);
  await upload(page);
  await page.getByRole('spinbutton', { name: 'Trae Young: Finishing Possessions · Shot Att # (Defense)', exact: true }).fill('71');
  await expect(page.getByText('Shared KPI data is up to date.', { exact: true })).toBeVisible();
  await page.goto('/#/g/0022601218');
  const toggle = page.getByRole('button', { name: 'KPIs', exact: true });
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toHaveCount(0);
  await toggle.click();
  const button = page.getByRole('button', { name: 'Export', exact: true });
  await expect(button).toBeEnabled();
  const downloadEvent = page.waitForEvent('download'); await button.click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe('KPI-0022601218.pdf');
  const path = testInfo.outputPath('kpi-export.pdf'); await download.saveAs(path);
  const { readFile } = await import('node:fs/promises'); const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.load(await readFile(path));
  expect(pdf.getPageCount()).toBe(4);
  expect(pdf.getPage(0).getWidth()).toBeGreaterThan(pdf.getPage(0).getHeight());
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click(); await expect(button).toHaveCount(0);
});

test('NBA Deflections override XML and add the official team count to dashboard Disruptions', async ({ page, context }) => {
  const backend = await setup(page, context);
  backend.game.boxScore.home.players[0].deflections = 6;
  backend.game.feedAvailability.limited = false;
  await page.reload(); await expect(page.getByRole('heading', { name: 'Game KPI Tables' })).toBeVisible();
  await upload(page, '<root><Instance Player="Trae Young" Code="Deflection / Ball Press" Period="3" GameTime="00:06:24" /></root>');
  const defense = page.getByRole('table', { name: 'Defensive Activity', exact: true });
  await expect(defense.getByRole('columnheader', { name: 'Deflections +1', exact: true })).toBeVisible();
  await expect(defense.locator('tbody').getByRole('button', { name: /Deflections 6 — view plays/ })).toBeVisible();
  await expect(defense.locator('tfoot tr').first().getByRole('button', { name: /Deflections 6 — view plays/ })).toBeVisible();
  await page.goto('/#/g/0022601218');
  const row = page.getByText('Disruptions', { exact: true }).locator('..');
  await expect(row).toContainText('≥');
  const original = (await row.locator(':scope > div').allTextContents()).slice(1).map(s => Number(s.replace('≥', '')));
  backend.game.teamStats = { ...backend.game.teamStats, home: { ...backend.game.teamStats?.home, advancedStats: { deflections: 21 } }, away: { ...backend.game.teamStats?.away, advancedStats: { deflections: 21 } } };
  await page.reload();
  await expect(row).not.toContainText('≥');
  await expect(row.locator(':scope > div')).toHaveText(['Disruptions', String(original[0] + 21), String(original[1] + 21)]);
});

test('SP uses exact scoring-pass events and official Deflections use the NBA hustle event list', async ({ page, context }) => {
  const backend = await setup(page, context, undefined, undefined, [
    { period: 3, clock: '5:34', actionType: '3pt', shotResult: 'Missed', teamId: 1610612764, personId: 99, timeActual: '2026-12-11T00:00:02Z' },
    { period: 3, clock: '5:00', actionType: 'turnover', teamId: 1610612764, personId: 42, timeActual: '2026-12-11T00:01:00Z' },
  ]);
  backend.game.boxScore.home.players[0].scoringPasses = 1;
  backend.game.nbaScoringPasses = { gameId: '0022601218', version: 1, source: 'nba-tracking-scoring-passes', events: [{
    id: 'scoring-pass:primaryFg:1', personId: 42, teamId: 1610612764, period: 3, clock: '5:36',
    timeActual: '2026-12-11T00:00:00Z', category: 'primaryFg',
  }] };
  backend.game.nbaHustleEvents = { gameId: '0022601218', source: 'nba-hustlestats', deflections: [{ id: 'nba-hustle:2027', personId: 42, teamId: 1610612764, period: 3, seconds: 300, clock: '5:00', validTiming: true, description: 'Young - Deflection' }] };
  await page.reload(); await expect(page.getByRole('heading', { name: 'Game KPI Tables' })).toBeVisible();
  await upload(page, '<root><Instance Player="Trae Young" Code="SP" Period="3" GameTime="00:06:24" /></root>');
  await page.getByRole('table', { name: 'Creating Advantages', exact: true }).locator('tbody').getByRole('button', { name: /SP 1 — view plays/ }).click();
  let dialog = page.getByRole('dialog', { name: 'Trae Young · SP' });
  await expect(dialog).toContainText('Primary missed-FG opportunity · NBA tracking');
  await expect(dialog).not.toContainText('· XML');
  await expect(dialog).not.toContainText('Some events have no verified video timing');
  await expect(dialog).not.toContainText('Play-by-play coverage may differ');
  await expect(dialog.getByRole('button', { name: 'Open first clip' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Close play list' }).click();
  await page.getByRole('table', { name: 'Defensive Activity', exact: true }).locator('tbody').getByRole('button', { name: /Deflections 1 — view plays/ }).click();
  dialog = page.getByRole('dialog', { name: 'Trae Young · Deflections' });
  await expect(dialog).toContainText('NBA hustle');
  await expect(dialog).not.toContainText('· XML');
  await expect(dialog.getByRole('button', { name: 'Open first clip' })).toBeEnabled();
});

test.describe('iPad touch feedback', () => {
  test.use({ hasTouch: true, viewport: { width: 1032, height: 1376 } });
  test('touching a KPI cell leaves no table outline while keyboard navigation keeps its focus indicator', async ({ page, context }) => {
    await setup(page, context); await upload(page);
    const table = page.getByRole('table', { name: 'Finishing Possessions', exact: true });
    const area = page.getByRole('region', { name: 'Finishing Possessions table scroll area', exact: true });
    await table.getByRole('columnheader', { name: 'Player', exact: true }).getByRole('button').tap();
    await area.focus();
    await expect(area).toHaveCSS('outline-style', 'none');
    await expect(table.locator('tbody').getByRole('button', { name: /Box Out 2 — view plays/ })).toHaveCSS('font-size', '15px');
    await page.keyboard.press('ArrowRight'); await area.focus();
    await expect(area).toHaveCSS('outline-style', 'solid');
  });
});


test('box-score rows allow shared advance counts before XML and retain them across renamed XML labels', async ({ page, context, browser }) => {
  const backend = await setup(page, context);
  const poss = name => page.getByRole('spinbutton', { name: `${name}: Creating Advantages · Poss #`, exact: true });
  await expect(poss('Trae Young')).toBeEnabled();
  await poss('Trae Young').fill('85');
  await page.getByRole('spinbutton', { name: 'Trae Young: Finishing Possessions · Shot Att # (Defense)', exact: true }).fill('71');
  await expect(page.getByText('Shared KPI data is up to date.', { exact: true })).toBeVisible();
  expect(backend.store.get('0022601218').file_id).toBeNull();
  await page.reload();
  await expect(poss('Trae Young')).toHaveValue('85');
  const fresh = await browser.newContext({ baseURL: 'http://127.0.0.1:4174/nbadash/' });
  const viewer = await fresh.newPage();
  await setup(viewer, fresh, backend);
  await expect(viewer.getByRole('spinbutton', { name: 'Trae Young: Creating Advantages · Poss #', exact: true })).toHaveValue('85');
  await upload(page, xml.replaceAll('Trae Young', 'Guard'));
  await page.getByLabel('NBA player for Guard').selectOption('42');
  await expect(poss('Guard')).toHaveValue('85');
  await expect(page.getByRole('spinbutton', { name: 'Guard: Finishing Possessions · Shot Att # (Defense)', exact: true })).toHaveValue('71');
  await deleteXml(page);
  await expect(poss('Trae Young')).toHaveValue('85');
  await page.goto('/#/g/0022601219/kpis');
  await expect(poss('Trae Young')).toHaveValue('');
  await fresh.close();
});

test('player X removes the player from every KPI table, persists across browsers, and restores saved entries', async ({ page, context, browser }) => {
  const backend = await setup(page, context);
  await upload(page);
  await page.getByLabel('Trae Young: Creating Advantages · Poss #').fill('85');
  await expect.poll(() => backend.store.get('0022601218').manual_entries['NBA:42']?.['creatingAdvantages.possessions']).toBe(85);
  await page.getByRole('button', { name: 'Remove Trae Young from KPI tables', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Remove Trae Young from KPI tables', exact: true })).toHaveCount(0);
  await expect.poll(() => backend.store.get('0022601218').manual_entries['NBA:42']?.['player.hidden']).toBe(1);
  const second = await browser.newContext();
  const other = await second.newPage();
  await setup(other, second, backend);
  await expect(other.getByRole('button', { name: 'Remove Trae Young from KPI tables', exact: true })).toHaveCount(0);
  await other.getByText('Removed players (1)', { exact: true }).click();
  await other.getByRole('button', { name: 'Restore Trae Young', exact: true }).click();
  await expect(other.getByRole('button', { name: 'Remove Trae Young from KPI tables', exact: true })).toHaveCount(4);
  await expect(other.getByLabel('Trae Young: Creating Advantages · Poss #')).toHaveValue('85');
  await second.close();
});

test('unnumbered UKOMADU with empty Player labels appears in all tables and maps to the game roster', async ({ page, context }) => {
  const backend = await setup(page, context);
  const game = structuredClone(backend.game);
  game.boxScore.home.players.push({ personId: 1642578, firstName: 'John', familyName: 'Ukomadu', name: 'John Ukomadu', jerseyNum: '14', minutes: 'PT3M11S',
    reboundsOffensive: 1, reboundsDefensive: 0, assists: 0, turnovers: 0, steals: 0, blocks: 0, secondaryAssists: 0, scoringPasses: 0, deflections: 0 });
  await page.unroute('**/game-metadata');
  await page.route('**/game-metadata', route => route.fulfill({ json: { game } }));
  await page.reload();
  const instance = (code, labels) => `<instance><code>${code}</code><label><group>Player</group><text></text></label>${labels.map(([group, value]) => `<label><group>${group}</group><text>${value}</text></label>`).join('')}</instance>`;
  const document = `<file>${instance('#3 YOUNG', [['Defensive Rebounding', '+ BOX OUT'], ['Create and Keep Advantage', 'SP']])}${instance('UKOMADU', [['Rebounding', 'OREB']])}${instance('UKOMADU', [['Result', 'Shooting Foul']])}${instance('UKOMADU', [['Result', 'FTA']])}${instance('UKOMADU', [['Result', 'FTA']])}</file>`;
  await upload(page, document, 'boston-named-player.xml');
  for (const title of ['Finishing Possessions', 'Creating Advantages', 'Defensive Activity', 'Totals']) {
    await expect(page.getByRole('table', { name: title, exact: true }).getByRole('rowheader', { name: '#14 UKOMADU', exact: true })).toBeVisible();
  }
  await expect(page.getByLabel('NBA player for #14 UKOMADU')).toHaveValue('1642578');
  await page.getByLabel('#14 UKOMADU: Finishing Possessions · Shot Att # (Defense)').fill('4');
  await expect.poll(() => backend.store.get('0022601218').manual_entries['NBA:1642578']?.['finishingPossessions.defShotAttempts']).toBe(4);
  await page.reload();
  await expect(page.getByLabel('#14 UKOMADU: Finishing Possessions · Shot Att # (Defense)')).toHaveValue('4');
});

for (const xmlDeflections of [0, 2]) test(`missing Ukomadu NBA Deflections uses XML ${xmlDeflections} and completes his defensive rating`, async ({ page, context }) => {
  const backend = await setup(page, context);
  backend.game.boxScore.home.players[0].jerseyNum = '3';
  backend.game.boxScore.home.players.push({ personId: 1642578, firstName: 'John', familyName: 'Ukomadu', jerseyNum: '14', minutes: 'PT3M11S',
    reboundsOffensive: 1, reboundsDefensive: 0, assists: 0, turnovers: 0, steals: 0, blocks: 0, secondaryAssists: 0, scoringPasses: 0 });
  await page.reload();
  const instance = (code, labels, start = 0) => `<instance><code>${code}</code><start>${start}</start><end>${start + 8}</end>${labels.map(([group, value]) => `<label><group>${group}</group><text>${value}</text></label>`).join('')}</instance>`;
  const document = `<file>${instance('#3 YOUNG', [['Defensive Rebounding', '+ BOX OUT'], ['Create and Keep Advantage', 'SP']])}${instance('UKOMADU', [['Rebounding', 'OREB']])}${Array.from({ length: xmlDeflections }, (_, i) => instance('UKOMADU', [['Disruptions and Ball Pressure', 'DEF + BP']], i * 20 + 20)).join('')}</file>`;
  await upload(page, document);
  const table = page.getByRole('table', { name: 'Defensive Activity', exact: true });
  const row = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: '#14 UKOMADU', exact: true }) });
  await expect(row.getByRole('button', { name: new RegExp(`Deflections ${xmlDeflections} — view plays`) })).toBeVisible();
  await page.getByLabel('#14 UKOMADU: Defensive Activity · Poss #').fill('6');
  await expect(row.getByRole('button', { name: new RegExp(`Total Score ${xmlDeflections} — view plays`) })).toBeVisible();
  await expect(row.getByRole('button', { name: new RegExp(`Rating / Possession ${(xmlDeflections / 6).toFixed(2)} — view plays`) })).toBeVisible();
  await expect(table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: '#3 YOUNG', exact: true }) })
    .getByRole('button', { name: /Deflections 1 — view plays/ })).toBeVisible();
});
