import { expect, test } from '@playwright/test';
import { minutesFixture } from '../fixtures/minutesExplorer.js';

test('NBA API play-by-play restores the detailed dashboard with footnoted possession estimates', async ({ page }) => {
  const { game, minutes } = minutesFixture();
  game.feedAvailability = { source: 'nba-api', limited: true, playByPlay: true };
  game.teamStats = { home: {}, away: {} };
  game.playByPlayActions = [
    { actionNumber: 1, orderNumber: 1, period: 1, clock: 'PT11M30S', shotClock: 20, possession: 1, teamId: 1, actionType: '2pt', shotDistance: 5, shotResult: 'Made', scoreHome: 0, scoreAway: 2 },
    { actionNumber: 2, orderNumber: 2, period: 1, clock: 'PT11M00S', possession: 2, teamId: 2, actionType: '2pt', shotDistance: 12, shotResult: 'Made', scoreHome: 2, scoreAway: 2 },
    { actionNumber: 3, orderNumber: 3, period: 1, clock: 'PT10M00S', possession: 1, teamId: 1, actionType: 'foul', subType: 'offensive', description: 'Offensive Charge Foul' },
    { actionNumber: 4, orderNumber: 4, period: 1, clock: 'PT09M00S', possession: 1, teamId: 1, actionType: 'foul', subType: 'offensive', description: 'OFF.Foul' },
  ];
  for (const side of ['home', 'away']) game.boxScore[side].totals = {
    points: side === 'home' ? 2 : 4, fieldGoalsMade: 1, fieldGoalsAttempted: 2,
    threePointersMade: side === 'home' ? 0 : 1, threePointersAttempted: 1,
    freeThrowsAttempted: 1, reboundsOffensive: 1, reboundsTotal: 3,
    pointsSecondChance: 2, pointsFromTurnovers: 0, pointsInThePaint: 2,
  };
  await page.route('**/scoreboard', route => route.fulfill({ json: [game] }));
  await page.route('**/game-metadata', route => {
    const body = route.request().postDataJSON();
    return route.fulfill({ json: body.minutesGameId ? { minutes } : { game } });
  });
  await page.route('**/boxscore_*.json', route => route.fulfill({ json: {} }));
  await page.goto(`/#/g/${game.gameId}`);
  await expect(page.getByRole('heading', { name: 'Four Factors' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Shot Profile' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Shot Efficiency' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Transition - First 8 Seconds' })).toBeVisible();
  const transition = page.getByRole('heading', { name: 'Transition - First 8 Seconds' }).locator('..');
  await expect(transition.getByText('PTS', { exact: true }).locator('..').locator(':scope > div')).toHaveText(['PTS', '2', '0']);

  await expect(page.getByRole('heading', { name: 'Misc' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Creating' })).toBeVisible();
  await expect(page.getByText('3P Rate', { exact: true })).toBeVisible();
  await expect(page.getByText('3P FG%', { exact: true })).toBeVisible();
  await expect(page.getByText('TOV%', { exact: true })).toBeVisible();
  await expect(page.getByText('Possession Game*', { exact: true })).toBeVisible();
  await expect(page.getByText(/^PACE\*/)).toBeVisible();
  await expect(page.getByText(/^\* Possession counts, pace/)).toBeVisible();
  await expect(page.getByText('Offensive FD', { exact: true }).locator('..')).toContainText('2');
  await expect(page.getByText('Charges Drawn', { exact: true })).toHaveCount(0);
  await expect(page.getByText('≥2', { exact: true })).toBeVisible();
  await expect(page.getByText('≥ is the minimum; deflections are unavailable from this feed.')).toBeVisible();
});

test('postgame official NBA possessions replace estimates', async ({ page }) => {
  const { game, minutes } = minutesFixture();
  game.gameId = '0022600217';
  minutes.gameId = game.gameId;
  game.gameStatus = 3;
  game.period = 4;
  minutes.gameStatus = 3;
  game.feedAvailability = { source: 'nba-api', limited: true, playByPlay: true, officialPossessions: true };
  game.teamStats = { home: { possessions: 96 }, away: { possessions: 96 } };
  Object.assign(game.boxScore.away.players[0], {
    offensiveRating: 110.5, defensiveRating: 98.4, offensivePossessions: 38, defensivePossessions: 40,
  });
  game.nbaTracking = {
    home: { catchAndShoot3FGMade: 7, catchAndShoot3FGAttempted: 23, drives: 58 },
    away: { catchAndShoot3FGMade: 12, catchAndShoot3FGAttempted: 28, drives: 62 },
  };
  game.playByPlayActions = [
    { actionNumber: 1, orderNumber: 1, period: 1, clock: 'PT11M30S', possession: 1, teamId: 1, actionType: '2pt', shotDistance: 5, shotResult: 'Made', scoreHome: 0, scoreAway: 2 },
    { actionNumber: 2, orderNumber: 2, period: 1, clock: 'PT11M00S', possession: 2, teamId: 2, actionType: '2pt', shotDistance: 12, shotResult: 'Made', scoreHome: 2, scoreAway: 2 },
  ];
  for (const side of ['home', 'away']) game.boxScore[side].totals = { points: 2, fieldGoalsMade: 1, fieldGoalsAttempted: 1, reboundsOffensive: 0, reboundsTotal: 0, turnovers: 0 };
  await page.route('**/scoreboard', route => route.fulfill({ json: [game] }));
  await page.route('**/game-metadata', route => route.fulfill({ json: route.request().postDataJSON().minutesGameId ? { minutes } : { game } }));
  await page.route('**/boxscore_*.json', route => route.fulfill({ json: {} }));
  await page.goto(`/#/g/${game.gameId}`);
  await expect(page.getByText('Possession Game', { exact: true })).toBeVisible();
  await expect(page.getByText(/^PACE /)).toBeVisible();
  await expect(page.getByText(/^\* Possession counts, pace/)).toHaveCount(0);
  const catchShootRow = page.getByText('C&S 3s', { exact: true }).locator('..');
  await expect(catchShootRow).toContainText('12/28');
  await expect(catchShootRow).toContainText('7/23');
  await expect(page.getByText('NBA Drives', { exact: true }).locator('..')).toContainText('62');
  await expect(page.getByTitle('NBA Query Tool · 38 on-court possessions')).toHaveText('110.5');
  await expect(page.getByTitle('NBA Query Tool · 40 on-court possessions')).toHaveText('98.4');
  const misc = page.getByRole('heading', { name: 'Misc', exact: true }).locator('..');
  const halfCourt = misc.getByText('HC PPP*', { exact: true }).locator('..');
  await expect(halfCourt).toBeVisible();
  await expect(halfCourt).toContainText('0.02');
  await expect(halfCourt.locator('xpath=following-sibling::*[1]')).toContainText('2nd Chance');
  await page.goto(`/#/g/${game.gameId}?segment=Q1`);
  await expect(page.getByText('C&S 3s', { exact: true }).locator('..')).toContainText('0/0');
  await expect(page.getByText('NBA Drives', { exact: true })).toHaveCount(0);
});

test('keyed G League play-by-play enables the detailed dashboard', async ({ page }) => {
  const { game, minutes } = minutesFixture();
  game.gameId = '2052600033';
  minutes.gameId = game.gameId;
  game.feedAvailability = { source: 'nba-api', limited: true, playByPlay: true };
  game.teamStats = { home: {}, away: {} };
  game.playByPlayActions = [
    { actionNumber: 1, period: 1, clock: 'PT11M30S', possession: 1, teamId: 1, actionType: '2pt', shotDistance: 5, shotResult: 'Made', scoreHome: 0, scoreAway: 2 },
    { actionNumber: 2, period: 1, clock: 'PT11M00S', possession: 2, teamId: 2, actionType: '2pt', shotDistance: 12, shotResult: 'Made', scoreHome: 2, scoreAway: 2 },
  ];
  await page.route('**/scoreboard', route => route.fulfill({ json: [game] }));
  await page.route('**/game-metadata', route => route.fulfill({ json: route.request().postDataJSON().minutesGameId ? { minutes } : { game } }));
  await page.route('**/boxscore_*.json', route => route.fulfill({ json: {} }));
  await page.goto(`/#/g/${game.gameId}`);
  await expect(page.getByRole('heading', { name: 'Four Factors' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Shot Profile' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Creating' })).toBeVisible();
  await expect(page.getByText('Offensive FD', { exact: true })).toBeVisible();
});
