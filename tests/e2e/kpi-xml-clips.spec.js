import { test, expect } from '@playwright/test';
import { minutesFixture } from '../fixtures/minutesExplorer.js';
const xml = `<file><ALL_INSTANCES>
<instance><code>Box Out</code><label><group>Player</group><text>Trae Young</text></label><label><group>Period</group><text>3</text></label><label><group>GameTime</group><text>00:06:24</text></label></instance>
<Instance Player="Trae Young" Code="Box Out" Period="3" GameTime="00:07:00" />
<Instance Player="Trae Young" Code="DREB" Period="3" GameTime="00:06:24" />
<Instance Player="Trae Young" Code="Unfamiliar Tag" Period="3" GameTime="00:06:24" />
</ALL_INSTANCES></file>`;
async function setup(page, context) {
  const { game } = minutesFixture();
  game.gameId = '0022601218'; game.gameStatus = 3;
  game.feedAvailability = { source: 'nba-api', limited: true, playByPlay: true };
  game.homeTeam.teamId = 1610612764;
  game.boxScore.home = { teamId: 1610612764, players: [{ personId: 42, firstName: 'Trae', familyName: 'Young', reboundsDefensive: 2, reboundsOffensive: 0, assists: 12, assistOpportunities: 11, turnovers: 1, steals: 1, blocks: 0 }] };
  game.playByPlayActions = ['5:36', '5:00'].map((clock, i) => ({ period: 3, clock, timeActual: `2026-12-11T00:0${i}:00Z`, personId: 42, teamId: 1610612764, actionType: 'rebound', subType: 'defensive', actionNumber: i + 1 }));
  await page.route('**/game-metadata', route => route.fulfill({ json: { game } }));
  await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
  await context.route('https://clips.nba.com/**', route => route.fulfill({ contentType: 'text/html', body: 'Video' }));
  await page.goto(`/#/g/${game.gameId}/kpis`);
  await expect(page.getByRole('heading', { name: 'Game KPI Tables' })).toBeVisible();
}
const upload = (page, text = xml) => page.getByLabel('Upload KPI XML').setInputFiles({ name: 'test-kpi.xml', mimeType: 'text/xml', buffer: Buffer.from(text) });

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
  expect(new URL(video.url()).searchParams.get('inTime')).toBe('19000000');
  expect(new URL(video.url()).searchParams.get('outTime')).toBe('19001000');
  await page.bringToFront();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => new URL(video.url()).searchParams.get('inTime')).toBe('19010000');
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
  await page.getByRole('button', { name: 'Clear import' }).click();
  await expect(finishing).toContainText('No player data loaded.');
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
