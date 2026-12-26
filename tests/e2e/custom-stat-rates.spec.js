import { test, expect } from "@playwright/test";

test("dashboard 3P-OR% renders recovered missed threes, not offensive-rebound share", async ({ page }) => {
  const actions = [];
  for (let index = 0; index < 12; index++) {
    actions.push({ actionNumber: actions.length + 1, orderNumber: actions.length + 1, period: 1,
      clock: "PT06M00.00S", teamId: 1610612764, possession: 1610612764, personId: 101,
      actionType: "3pt", shotResult: index < 3 ? "Made" : "Missed", qualifiers: [] });
    if (index >= 3) actions.push({ actionNumber: actions.length + 1, orderNumber: actions.length + 1, period: 1,
      clock: "PT06M00.00S", teamId: index < 7 ? 1610612764 : 1610612739,
      possession: 1610612764, personId: index < 7 ? 101 : 201, actionType: "rebound",
      subType: index < 7 ? "offensive" : "defensive" });
  }
  const game = { gameId: "0022600133", gameStatus: 2, period: 1, gameClock: "PT06M00.00S", seasonYear: "2026-27",
    awayTeam: { teamId: 1610612764, teamTricode: "WAS", teamName: "Wizards", score: 9 },
    homeTeam: { teamId: 1610612739, teamTricode: "CLE", teamName: "Cavaliers", score: 0 },
    playByPlayActions: actions, officials: [], boxScore: { home: { players: [], totals: {} }, away: { players: [], totals: {} } },
    teamStats: { home: {}, away: {} } };
  await page.route("**/game-metadata", (route) => route.fulfill({ json: { game } }));
  await page.route("**/scoreboard", (route) => route.fulfill({ json: [] }));
  await page.route("**/boxscore_*.json", (route) => route.fulfill({ json: {} }));
  await page.goto("#/g/0022600133");
  const misc = page.locator("section").filter({ has: page.getByRole("heading", { name: "Misc", exact: true }) });
  await expect(misc.getByText("44.4%", { exact: true })).toBeVisible();
  await expect(misc.getByText("100.0%", { exact: true })).toHaveCount(0);
});

test('shot profile uses rim foul opportunities and the Creating C&S source', async ({ page }) => {
  const awayId = 1610612764, homeId = 1610612738;
  const actions = [
    { actionNumber: 1, actionType: '2pt', descriptor: 'driving', subType: 'layup', shotDistance: 5.2, shotResult: 'Made' },
    { actionNumber: 2, actionType: '2pt', subType: 'floating jumpshot', shotDistance: 4.5, shotResult: 'Missed' },
    { actionNumber: 3, actionType: '3pt', subType: 'jumpshot', shotDistance: 25, shotResult: 'Made' },
    { actionNumber: 4, actionType: 'foul', descriptor: 'shooting', qualifiers: ['2freethrow'], teamId: homeId,
      foulDrawnPersonId: 101, personId: 201 },
  ].map(a => ({ period: 1, clock: 'PT06M00.00S', orderNumber: a.actionNumber, teamId: awayId,
    possession: awayId, personId: 101, qualifiers: [], ...a }));
  const game = { gameId: '0022600368', gameStatus: 3, period: 4, gameClock: 'PT00M00.00S', seasonYear: '2026-27',
    awayTeam: { teamId: awayId, teamTricode: 'WAS', teamName: 'Wizards', score: 5 },
    homeTeam: { teamId: homeId, teamTricode: 'BOS', teamName: 'Celtics', score: 0 },
    playByPlayActions: actions, officials: [],
    boxScore: { away: { players: [], totals: { fieldGoalsMade: 2, fieldGoalsAttempted: 3, threePointersMade: 1, threePointersAttempted: 1, points: 5 } },
      home: { players: [], totals: { fieldGoalsMade: 0, fieldGoalsAttempted: 0, points: 0 } } },
    teamStats: { home: {}, away: {} },
    nbaTracking: { away: { catchAndShoot3FGMade: 0, catchAndShoot3FGAttempted: 1 } },
    shotProfileFouls: { events: [{ gameId: '0022600368', actionNum: 4, teamId: awayId, shooterId: 101, period: 1, shotDistance: 2 }] },
  };
  await page.route('**/game-metadata', route => route.fulfill({ json: { game } }));
  await page.route('**/scoreboard', route => route.fulfill({ json: [] }));
  await page.route('**/boxscore_*.json', route => route.fulfill({ json: {} }));
  await page.goto('#/g/0022600368');
  const section = name => page.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const profile = section('Shot Profile');
  await expect(profile.getByText('1/1 (1 SF)', { exact: true })).toBeVisible();
  await expect(profile.getByText('50.0%', { exact: true })).toBeVisible();
  await expect(profile.getByText('25.0%', { exact: true })).toHaveCount(3);
  await expect(profile.getByText('C&S 3P Rate', { exact: true })).toBeVisible();
  await expect(profile.getByText('0/1', { exact: true })).toHaveCount(2);
  await expect(section('Shot Efficiency').getByText('100.0%', { exact: true })).toHaveCount(2);
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(profile.getByText('C&S 3P Rate', { exact: true })).toBeVisible();
});

for (const { source, gameStatus } of [
  { source: 'nba-querytool-pitch-ahead', gameStatus: 3 },
  { source: 'nba-tracking-kickaheads', gameStatus: 3 },
  { source: 'nba-tracking-kickaheads', gameStatus: 2 },
]) {
test(`Transition shows plain Kickaheads between PPP and TOV from ${source} status ${gameStatus}`, async ({ page }) => {
  const game = { gameId: '0022600368', gameStatus, period: 4, gameClock: 'PT00M00.00S',
    awayTeam: { teamId: 1610612764, teamTricode: 'WAS', teamName: 'Wizards', score: 0 },
    homeTeam: { teamId: 1610612738, teamTricode: 'BOS', teamName: 'Celtics', score: 0 },
    boxScore: { away: { players: [], totals: {} }, home: { players: [], totals: {} } },
    teamStats: { away: {}, home: {} }, officials: [], playByPlayActions: [{ actionNumber: 1, period: 1, clock: 'PT12M00.00S', actionType: 'jumpball', teamId: 1610612764 }],
    nbaKickaheads: { gameId: '0022600368', source, teams: {
      1610612764: { total: 3, periods: { 1: 1, 2: 1, 3: 1, 4: 0 } },
      1610612738: { total: 6, periods: { 1: 3, 2: 1, 3: 2, 4: 0 } },
    } },
  };
  await page.route('**/game-metadata', route => route.fulfill({ json: { game } }));
  await page.route('**/scoreboard', route => route.fulfill({ json: [] }));
  await page.route('**/boxscore_*.json', route => route.fulfill({ json: {} }));
  await page.goto('#/g/0022600368');
  const transition = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Transition - First 8 Seconds', exact: true }) });
  await expect(transition.getByText('Kickaheads', { exact: true })).toBeVisible();
  await expect(transition.locator('[class*="statLabel"]')).toHaveText(['%', 'PTS', 'PPP', 'Kickaheads', 'TOV']);
  const row = transition.locator('[class*="row"]').filter({ has: page.getByText('Kickaheads', { exact: true }) });
  await expect(row.locator('[class*="statValue"]')).toHaveText(['3', '6']);
});
}
