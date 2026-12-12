import { expect, test } from '@playwright/test';
import { mockSharedKpiReports } from '../fixtures/sharedKpiReports.js';
import { minutesFixture } from '../fixtures/minutesExplorer.js';

const titles = ['Finishing Possessions', 'Creating Advantages', 'Defensive Activity', 'Totals'];
async function setup(page) {
  const { game, minutes } = minutesFixture();
  game.gameId = minutes.gameId = '0022601218';
  const preserved = { updatedAt: 1000, metrics: ['Finish', 'Create', 'Defend'].map((name, i) => ({
    id: `kpi-${i + 1}`, name, value: String(i + 7), detail: `Existing detail ${i + 1}`, color: 'green',
    nameUpdatedAt: 1000, valueUpdatedAt: 1000, detailUpdatedAt: 1000, colorUpdatedAt: 1000,
  })) };
  await page.addInitScript(({ gameId, preserved }) => {
    localStorage.setItem(`kpis:game:v1:${gameId}`, JSON.stringify(preserved));
  }, { gameId: game.gameId, preserved });
  await page.route('**/game-metadata', route => route.fulfill({ json: route.request().postDataJSON().minutesGameId ? { minutes } : { game } }));
  await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
  await mockSharedKpiReports(page);
  await page.goto(`/#/g/${game.gameId}/kpis`);
  await expect(page.getByRole('heading', { name: 'Game KPI Tables' })).toBeVisible();
  return game;
}

test('four blank KPI reports match the examples while the three existing metric areas remain intact', async ({ page }, testInfo) => {
  const legacyRequests = [];
  page.on('request', request => { if (request.url().includes('shared_game_kpi_tables')) legacyRequests.push(request.url()); });
  await setup(page);
  for (const [i, value] of ['Finish', 'Create', 'Defend'].entries()) await expect(page.getByLabel('Name', { exact: true }).nth(i)).toHaveValue(value);
  for (const [i, value] of ['7', '8', '9'].entries()) await expect(page.getByLabel('Value', { exact: true }).nth(i)).toHaveValue(value);
  const reports = page.getByRole('region', { name: 'Game KPI reports', exact: true });
  await expect(reports.getByRole('table')).toHaveCount(4);
  for (const [index, title] of titles.entries()) {
    const table = reports.getByRole('table', { name: title, exact: true });
    await expect(table.getByRole('columnheader')).toHaveCount([15, 13, 12, 5][index]);
    await expect(table.getByText('No player data loaded.', { exact: true })).toBeVisible();
    await expect(table.locator('tfoot td')).toHaveText(Array([28, 24, 22, 8][index]).fill(''));
  }
  await expect(reports.getByRole('columnheader', { name: 'DREB +3', exact: true })).toBeVisible();
  await expect(reports.getByRole('columnheader', { name: 'TO −4', exact: true })).toBeVisible();
  await expect(reports.getByRole('columnheader', { name: 'NSB −1', exact: true })).toBeVisible();
  await expect(reports.getByRole('heading', { name: 'Defense', exact: true })).toHaveCount(0);
  await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
  await reports.screenshot({ path: testInfo.outputPath('kpi-reports-desktop-dark.png') });
  await page.getByRole('button', { name: 'Full Screen', exact: true }).last().click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('aria-label'))).toBe('Game KPI reports');
  await reports.getByRole('button', { name: 'Exit Full Screen', exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const area of await reports.getByRole('region', { name: /table scroll area/ }).all()) {
    expect(await area.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.dataset.theme = 'light');
  await reports.screenshot({ path: testInfo.outputPath('kpi-reports-mobile-light.png') });
  const width = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
  expect(width.document).toBeLessThanOrEqual(width.viewport);
  const finishing = reports.getByRole('table', { name: titles[0], exact: true });
  const scrollArea = finishing.locator('..');
  expect(await scrollArea.evaluate(e => e.scrollWidth > e.clientWidth)).toBe(true);
  expect(legacyRequests).toEqual([]);
  for (const [i, value] of ['Finish', 'Create', 'Defend'].entries()) await expect(page.getByLabel('Name', { exact: true }).nth(i)).toHaveValue(value);
});

test('player rows are supplied by report data, retain zero/negative values and do not borrow a game roster', async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    const React = (await import('/nbadash/node_modules/.vite/deps/react.js')).default;
    const client = await import('/nbadash/node_modules/.vite/deps/react-dom_client.js');
    const createRoot = client.createRoot || client.default.createRoot;
    const { default: Reports } = await import('/nbadash/src/components/KpiReportTables.jsx');
    const host = document.createElement('div');
    host.id = 'imported-report-fixture';
    document.body.append(host);
    createRoot(host).render(React.createElement(Reports, { gameId: 'test-import', game: { gameId: 'test-import', gameStatus: 3, feedAvailability: { source: 'nba-api' }, homeTeam: { teamId: 1610612764 }, boxScore: { home: { teamId: 1610612764, players: [{ personId: 42, reboundsDefensive: 0, assistOpportunities: 11 }] } } }, report: {
      finishingPossessions: { rows: [{ id: 'imported-42', nbaPlayerId: 42, player: '#42 Imported Player', values: { dreb: 99, defTotal: -2 } }], totals: { defTotal: -2 } },
      creatingAdvantages: { rows: [{ nbaPlayerId: 42, player: '#42 Imported Player', values: { sp: 999 } }] },
      totals: { rows: [{ id: 'imported-42', nbaPlayerId: 42, player: '#42 Imported Player', values: { totalRating: '-0.14' } }] },
    } }));
  });
  const fixture = page.locator('#imported-report-fixture');
  const finishing = fixture.getByRole('table', { name: titles[0], exact: true });
  await expect(finishing.getByRole('rowheader', { name: '#42 Imported Player', exact: true })).toBeVisible();
  await expect(finishing.locator('tbody td').nth(1)).toHaveText('0');
  await expect(finishing.locator('tbody td').nth(5)).toHaveText('-2');
  await expect(fixture.getByRole('table', { name: titles[1], exact: true }).locator('tbody td').nth(2)).toHaveText('11');
  await expect(fixture.getByRole('table', { name: 'Totals', exact: true }).locator('tbody td').last()).toHaveText('-0.14');
});

test('the game dashboard KPI toggle displays the same four report tables', async ({ page }) => {
  const game = await setup(page);
  await page.goto(`/#/g/${game.gameId}`);
  const toggle = page.getByRole('button', { name: 'KPIs', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  const reports = page.getByRole('region', { name: 'Game KPI reports', exact: true });
  for (const [index, title] of titles.entries()) {
    const table = reports.getByRole('table', { name: title, exact: true });
    await expect(table).toBeVisible();
    await expect(table.getByRole('columnheader')).toHaveCount([13, 12, 11, 5][index]);
  }
  await expect(reports.getByRole('columnheader', { name: /Shot Att #|Poss #/ })).toHaveCount(0);
  await expect(reports.getByRole('spinbutton')).toHaveCount(0);
  await expect(reports.getByText(/Enter Poss # and Shot Att # directly/)).toHaveCount(0);
  await toggle.click();
  await expect(page.getByRole('region', { name: 'Game KPI reports', exact: true })).toHaveCount(0);
});
