import { expect, test } from "@playwright/test";

test("published Cup assignments replace cached TBD opponents beyond the eight-day scoreboard window", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T12:00:00-05:00"));
  const was = { teamId: 1610612764, teamTricode: "WAS", teamCity: "Washington", teamName: "Wizards" };
  const ind = { teamId: 1610612754, teamTricode: "IND", teamCity: "Indiana", teamName: "Pacers" };
  const game = { gameId: "0022601218", gameDate: "2026-12-10", gameStatus: 1, gameStatusText: "7:00 pm ET", seasonType: "Regular Season", homeTeam: was, awayTeam: ind };
  const placeholder = { ...game, awayTeam: { teamId: 0, teamTricode: "TBD" } };
  await page.addInitScript(old => {
    const payload = JSON.stringify({ updatedAt: Date.now(), games: [old] });
    localStorage.setItem("nba-dashboard-team-season-games:v2:2026-27:1610612764", payload);
    localStorage.setItem("nba-dashboard-season-games:v2:2026-27", payload);
  }, placeholder);
  await page.route("**/functions/v1/**", route => route.fulfill({ status: 503, json: {} }));
  await page.route("**/functions/v1/scoreboard", route => route.fulfill({ json: [] }));
  await page.route("**/functions/v1/team-games?**", route => route.fulfill({ json: { games: [game] } }));
  await page.goto("#/?team=1610612764");
  const card = page.locator('a[href*="/g/0022601218?"]');
  await expect(card).toContainText("IND");
  await expect(card).not.toContainText("TBD");
  // A date view must include the published fixture even if the daily scoreboard
  // has not yet added it.
  const games = await page.evaluate(async () => {
    const { fetchGamesByDate } = await import("/nbadash/src/api.js");
    return fetchGamesByDate("2026-12-10");
  });
  expect(games.map(row => row.gameId)).toEqual([game.gameId]);
  expect(games[0].awayTeam.teamTricode).toBe("IND");
});
