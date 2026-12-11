import { expect, test } from '@playwright/test';
import { minutesFixture } from '../fixtures/minutesExplorer.js';

async function setup(page, context) {
  const { game, minutes } = minutesFixture();
  game.gameId = minutes.gameId = '0022601218';
  game.gameStatus = minutes.gameStatus = 3;
  game.period = 4;
  game.feedAvailability = { source: 'nba-api', limited: true, playByPlay: true };
  const a = (clock, actionType, extra = {}) => ({ period: 1, clock, actionType, teamId: 1, personId: 1, possession: 1, ...extra });
  const events = [
    a('12:00', 'period', { subType: 'start', teamId: 0, personId: null }),
    a('11:55', '2pt', { shotResult: 'Made', shotDistance: 3, description: 'Alex Guard Driving Layup', qualifiers: ['pointsinthepaint', 'fromturnover'] }),
    a('11:50', 'turnover', { teamId: 2, personId: 11, possession: 2, shotClock: 20, description: 'Home player bad pass turnover' }),
    a('11:50', 'steal', { description: 'Alex Guard steal' }),
    a('11:45', '2pt', { shotResult: 'Missed', shotDistance: 3, description: 'Alex Guard Cutting Layup MISS' }),
    a('11:44', 'rebound', { subType: 'offensive', description: 'Alex Guard offensive rebound' }),
    a('11:42', '3pt', { shotResult: 'Made', qualifiers: ['2ndchance', 'fromturnover'], description: 'Alex Guard 3PT Jump Shot' }),
    a('11:42', 'freethrow', { shotResult: 'Made', subType: '1 of 1', qualifiers: ['2ndchance', 'fromturnover'], description: 'Alex Guard Free Throw' }),
    a('11:30', 'foul', { teamId: 2, personId: 11, possession: 2, subType: 'offensive', description: 'Home player offensive charge foul' }),
    ...Array.from({ length: 7 }, (_, i) => a(`${10 - i}:00`, 'rebound', { subType: 'defensive', description: `Alex Guard defensive rebound ${i + 1}`, ...(i === 3 ? { timeActual: null } : {}) })),
    a('10:00', 'rebound', { period: 2, subType: 'defensive', description: 'Second-quarter defensive rebound' }),
    a('9:00', 'rebound', { period: 2, subType: 'defensive', description: 'Second-quarter defensive rebound' }),
    a('8:00', '3pt', { period: 2, shotResult: 'Missed', description: 'Alex Guard 3PT Jump Shot MISS' }),
  ];
  game.playByPlayActions = events.map((e, i) => ({ timeActual: `2026-12-11T00:10:${String(i).padStart(2, '0')}Z`, actionNumber: i + 1, orderNumber: i + 1, ...e }));
  Object.assign(game.boxScore.away.players[0], { firstName: 'Alex', familyName: 'Guard', minutes: 'PT24M00S', points: 6, reboundsTotal: 10, reboundsOffensive: 1, fieldGoalsMade: 2, fieldGoalsAttempted: 4, threePointersMade: 1, threePointersAttempted: 2, freeThrowsMade: 1, freeThrowsAttempted: 1 });
  Object.assign(game.boxScore.home.players[0], { firstName: 'Home', familyName: 'Player', turnovers: 1, foulsPersonal: 1 });
  await context.route('https://clips.nba.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>NBA Clip test</title><p>Clip destination</p>' }));
  await page.route('**/game-metadata', route => route.fulfill({ json: route.request().postDataJSON().minutesGameId ? { minutes } : { game } }));
  // Keep segment totals independent of production snapshot/cache records.
  await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
  await page.route('**/scoreboard', route => route.fulfill({ json: [game] }));
  await page.route('**/boxscore_*.json', route => route.fulfill({ json: {} }));
  await page.goto(`/#/g/${game.gameId}`);
  await expect(page.getByRole('button', { name: 'Alex Guard: Rebounds 10 — view plays', exact: true })).toBeVisible();
}

test('stat lists open no video automatically; selections and navigation reuse one external tab', async ({ page, context }, testInfo) => {
  await setup(page, context);
  const rebound = page.getByRole('button', { name: 'Alex Guard: Rebounds 10 — view plays', exact: true });
  await rebound.click();
  const dialog = page.getByRole('dialog', { name: 'Alex Guard · Rebounds' });
  await expect(dialog).toBeVisible();
  await expect(rebound).toHaveCSS('text-decoration-line', 'none');
  await expect(dialog).not.toContainText('Select a play to open NBA Clips');
  await expect(dialog).not.toContainText('NBA Clips access and video availability depend');
  expect(context.pages()).toHaveLength(1);
  await expect(dialog).toContainText('10 matching plays · 9 clip links');
  const plays = dialog.getByRole('list', { name: 'Matching plays' }).getByRole('button');
  await expect(plays).toHaveCount(10);
  await expect(plays.filter({ hasText: 'Clip unavailable' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Offensive (1)', exact: true }).click();
  await expect(plays).toHaveCount(1);
  await dialog.getByRole('button', { name: 'All (10)', exact: true }).click();
  await page.evaluate(() => document.documentElement.dataset.theme = "dark");
  await dialog.screenshot({ path: testInfo.outputPath('stat-clips-dark.png') });
  const popup = context.waitForEvent('page');
  await plays.first().click();
  const video = await popup;
  await video.waitForURL('https://clips.nba.com/**');
  const firstUrl = video.url();
  await page.bringToFront();
  await plays.nth(1).click();
  await expect.poll(() => video.url()).not.toBe(firstUrl);
  expect(context.pages()).toHaveLength(2);
  await expect(dialog.getByText('Selected', { exact: true })).toHaveCount(0);
  const secondUrl = video.url();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => video.url()).not.toBe(secondUrl);
  expect(context.pages()).toHaveLength(2);
  await page.bringToFront();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(rebound).toBeFocused();
  await page.getByRole('button', { name: 'CHA: Driving 1/1 — view plays', exact: true }).click();
  const driving = page.getByRole('dialog', { name: 'CHA · Driving' });
  const reboundUrl = video.url();
  await driving.getByRole('button', { name: 'Open first clip', exact: true }).click();
  await expect.poll(() => video.url()).not.toBe(reboundUrl);
  expect(context.pages()).toHaveLength(2);
  await page.bringToFront();
  await driving.getByRole('button', { name: 'Close play list' }).click();
  await video.close();
  await page.getByRole('button', { name: 'Alex Guard: Field goals 2-4 — view plays', exact: true }).click();
  const shots = page.getByRole('dialog', { name: 'Alex Guard · Field goals' });
  await shots.getByRole('button', { name: 'Missed (2)', exact: true }).click();
  await expect(shots.getByRole('list', { name: 'Matching plays' }).getByRole('button')).toHaveCount(2);
  const nextPopup = context.waitForEvent('page');
  await shots.getByRole('button', { name: 'Open first clip', exact: true }).click();
  await (await nextPopup).waitForURL('https://clips.nba.com/**');
  expect(context.pages()).toHaveLength(2);
});

test('team stats share the play list and preserve their exact event definitions', async ({ page, context }, testInfo) => {
  await setup(page, context);
  const stats = [
    ['CHA: Driving 1/1 — view plays', 'CHA · Driving', 1],
    ['CHA: Cutting 0/1 — view plays', 'CHA · Cutting', 1],
    ['CHA: C&S 3s 1/2 — view plays', 'CHA · C&S 3s', 2],
    ['CHA: Dynamite 3s 1/1 — view plays', 'CHA · Dynamite 3s', 1],
    ['CHA: Transition - First 8 Seconds · Points 2 — view plays', 'CHA · Transition - First 8 Seconds · Points', 1],
    ['WAS: Transition - First 8 Seconds · Turnovers 1 — view plays', 'WAS · Transition - First 8 Seconds · Turnovers', 1],
    ['CHA: 2nd Chance 4 — view plays', 'CHA · 2nd Chance', 2],
    ['CHA: Points off turnovers 6 — view plays', 'CHA · Points off turnovers', 3],
    ['CHA: Paint points 2 — view plays', 'CHA · Paint points', 1],
    ['CHA: Offensive fouls drawn 1 — view plays', 'CHA · Offensive fouls drawn', 1],
    ['CHA: Forced turnovers 2 — view plays', 'CHA · Forced turnovers', 2],
  ];
  for (const [button, title, count] of stats) {
    await page.getByRole('button', { name: button, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    await expect(dialog.getByRole('list', { name: 'Matching plays' }).getByRole('button')).toHaveCount(count);
    expect(context.pages()).toHaveLength(1);
    if (title.endsWith('Dynamite 3s')) await expect(dialog).toContainText('3PT Jump Shot');
    await dialog.getByRole('button', { name: 'Close play list' }).click();
  }
  await page.locator('select').filter({ has: page.locator('option[value="q1"]') }).first().selectOption('q1');
  await page.getByRole('button', { name: 'Alex Guard: Rebounds 8 — view plays', exact: true }).click();
  const q1 = page.getByRole('dialog', { name: 'Alex Guard · Rebounds' });
  await expect(q1).toContainText('1st Quarter');
  await expect(q1.getByRole('list', { name: 'Matching plays' }).getByRole('button')).toHaveCount(8);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.dataset.theme = 'light');
  await q1.screenshot({ path: testInfo.outputPath('stat-clips-mobile-light.png') });
  await expect(q1).toBeVisible();
  const box = await q1.boundingBox();
  expect(box.width).toBeLessThanOrEqual(390);
});

test('a blocked popup is reported and closing a list never opens another window', async ({ page, context }) => {
  await setup(page, context);
  await page.evaluate(() => { window.open = () => null; });
  await page.getByRole('button', { name: 'Alex Guard: Rebounds 10 — view plays', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Open first clip' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Allow pop-ups');
  expect(context.pages()).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Close play list' }).click();
  expect(context.pages()).toHaveLength(1);
});


test('box-score team totals open combined team plays and respect the game segment', async ({ page, context }) => {
  await setup(page, context);
  await page.getByRole('button', { name: 'CHA: Rebounds 10 — view plays', exact: true }).click();
  const rebounds = page.getByRole('dialog', { name: 'CHA · Rebounds' });
  await expect(rebounds.getByRole('list', { name: 'Matching plays' }).getByRole('button')).toHaveCount(10);
  await expect(rebounds).toContainText('Offensive rebound · Alex Guard');
  expect(context.pages()).toHaveLength(1);
  await rebounds.getByRole('button', { name: 'Close play list' }).click();
  await page.getByRole('button', { name: 'CHA: Field goals 2-4 — view plays', exact: true }).click();
  const shots = page.getByRole('dialog', { name: 'CHA · Field goals' });
  await expect(shots.getByRole('list', { name: 'Matching plays' }).getByRole('button')).toHaveCount(4);
  await shots.getByRole('button', { name: 'Missed (2)', exact: true }).click();
  await expect(shots.getByRole('list', { name: 'Matching plays' }).getByRole('button')).toHaveCount(2);
  await shots.getByRole('button', { name: 'Close play list' }).click();
  await page.getByRole('button', { name: 'CHA: Field goals 50.0% — view plays', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'CHA · Field goals' }).getByRole('list', { name: 'Matching plays' }).getByRole('button')).toHaveCount(4);
  await page.getByRole('dialog').getByRole('button', { name: 'Close play list' }).click();
  await page.locator('select').filter({ has: page.locator('option[value="q1"]') }).first().selectOption('q1');
  await page.getByRole('button', { name: 'CHA: Rebounds 8 — view plays', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'CHA · Rebounds' }).getByRole('list', { name: 'Matching plays' }).getByRole('button')).toHaveCount(8);
});
