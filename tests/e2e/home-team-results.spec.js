import { expect, test } from "@playwright/test";

test("team view repairs legacy cached fixtures with finals and retains results after reload", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-26T12:00:00-04:00"));
  const team = (teamId, teamTricode, score = 0) => ({ teamId, teamTricode, score });
  const fixtures = [
    { gameId: "0022600086", gameDate: "2026-10-21", awayTeam: team(1610612749, "MIL"), homeTeam: team(1610612764, "WAS") },
    { gameId: "0022600097", gameDate: "2026-10-23", awayTeam: team(1610612761, "TOR"), homeTeam: team(1610612764, "WAS") },
    { gameId: "0022600108", gameDate: "2026-10-24", awayTeam: team(1610612764, "WAS"), homeTeam: team(1610612741, "CHI") },
    { gameId: "0022600129", gameDate: "2026-10-28", awayTeam: team(1610612764, "WAS"), homeTeam: team(1610612739, "CLE") },
  ].map((game) => ({ ...game, gameStatus: 1, gameStatusText: "7:00 pm ET", seasonType: "Regular Season" }));
  await page.addInitScript((games) => {
    localStorage.setItem("nba-dashboard-season-games:v2:2026-27", JSON.stringify({ updatedAt: Date.now(), games }));
    const key = "nba-dashboard-team-season-games:v2:2026-27:1610612764";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ updatedAt: Date.now(), games }));
  }, fixtures);
  await page.route("**/functions/v1/team-games?**", route => route.fulfill({ json: { games: fixtures } }));
  const dates = [];
  await page.route("**/functions/v1/scoreboard", (route) => {
    const date = route.request().postDataJSON().date;
    dates.push(date);
    const games = fixtures.filter((game) => game.gameDate === date).map((game) => ({ ...game,
      gameStatus: 3, gameStatusText: "Final", homeTeam: { ...game.homeTeam, score: 128 }, awayTeam: { ...game.awayTeam, score: 116 } }));
    return route.fulfill({ json: games });
  });
  await page.goto("#/?team=1610612764");
  const card = (id) => page.locator(`a[href*="/g/${id}?"]`);
  for (const game of fixtures.slice(0, 3)) {
    await expect(card(game.gameId).locator('[class*="statusLabel"]')).toHaveText("F");
    await expect(card(game.gameId)).toContainText("128");
    await expect(card(game.gameId)).toContainText("116");
  }
  await expect(card(fixtures[3].gameId)).toContainText("7:00 pm ET");
  expect(dates).not.toContain("2026-10-28");
  dates.length = 0;
  await page.reload();
  await expect(card(fixtures[0].gameId).locator('[class*="statusLabel"]')).toHaveText("F");
  expect(dates.filter((date) => ["2026-10-21", "2026-10-23", "2026-10-24"].includes(date))).toEqual([]);
});

test("newly announced NBA Cup window fixtures appear in team schedules and set the coverage roster", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-05T12:00:00-05:00"));
  const wizards = { teamId: 1610612764, teamTricode: "WAS" };
  const game = (gameId, gameDate, gameTimeUTC, homeTeam, awayTeam) => ({
    gameId, gameDate, gameTimeUTC, homeTeam, awayTeam, gameStatus: 1, gameStatusText: "7:00 pm ET", seasonType: "Regular Season",
  });
  const knicks = game("0022601208", "2026-12-06", "2026-12-06T23:00:00Z", { teamId: 1610612752, teamTricode: "NYK" }, wizards);
  const pacers = game("0022601218", "2026-12-10", "2026-12-11T00:00:00Z", wizards, { teamId: 1610612754, teamTricode: "IND" });
  const hornets = game("0022600342", "2026-12-12", "2026-12-13T00:00:00Z", wizards, { teamId: 1610612766, teamTricode: "CHA" });
  await page.addInitScript((fixture) => {
    const key = "nba-dashboard-team-season-games:v2:2026-27:1610612764";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ updatedAt: Date.now(), games: [fixture] }));
  }, hornets);
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/functions/v1/scoreboard", (route) => {
    const { date } = route.request().postDataJSON();
    return route.fulfill({ json: [knicks, pacers, hornets].filter((fixture) => fixture.gameDate === date) });
  });

  await page.goto("#/graphics?graphic=coverages-2");
  await expect(page.getByRole("combobox", { name: "Player roster", exact: true })).toHaveValue("1610612752");

  await page.goto("#/?team=1610612764");
  for (const fixture of [knicks, pacers, hornets]) {
    await expect(page.locator(`a[href*="/g/${fixture.gameId}?"]`)).toHaveCount(1);
  }
});
