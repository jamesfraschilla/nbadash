import { expect, test } from "@playwright/test";

const appUrl = (hash) => `http://127.0.0.1:4174/nbadash/#${hash}`;

test("Vault Notes remains selected when Graphics access is enabled", async ({ page }) => {
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await page.route("**/rest/v1/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.goto(appUrl("/me?tab=graphics"));
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await expect(page).toHaveURL(/tab=notes/);
  await expect(page.getByText("You have not saved any notes yet.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("You have not saved any notes yet.", { exact: true })).toBeVisible();
});

test("Graphics opens on a neutral landing page with Rotations first", async ({ page }) => {
  await page.goto(appUrl("/graphics"));
  const tabs = page.locator('[aria-label="Graphic tools"] button');
  await expect(tabs.first()).toHaveText("Rotations");
  await expect(page.getByText("Select a graphics tool from above.", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#\/graphics$/);
});

test("Rotations reopens the guest user's saved Graphics draft from its direct link", async ({ page }) => {
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  // This is a guest/local-persistence test. A successful empty remote vault
  // response authoritatively clears local drafts, racing the simulated save.
  await page.route("**/rest/v1/**", (route) => route.fulfill({
    status: route.request().url().includes("user_tool_records") ? 503 : 200,
    contentType: "application/json", body: "[]",
  }));
  await page.goto(appUrl("/graphics?graphic=rotations"));
  await page.getByRole("button", { name: "Build Custom" }).click();
  await page.getByLabel("Opponent line").fill("VS PERSISTENCE TEST");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/rotation=[0-9a-f-]+/);
  // The redirect can happen before the async save handler finishes refreshing
  // its queries. Wait for completion before unloading the document, rather
  // than testing an interrupted save on a busy CI runner.
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await expect(page.getByText(/Saved to My Vault as|Saved in this browser\.|Loaded WASHINGTON VS PERSISTENCE TEST Rotations\./).first()).toBeVisible();
  const savedId = new URLSearchParams(page.url().split("?")[1]).get("rotation");
  const localDraft = () => page.evaluate(async (id) => {
    const { getSavedToolRecord } = await import("/nbadash/src/toolVault.js");
    return getSavedToolRecord("guest", id)?.payload?.opponentLine;
  }, savedId);
  await expect.poll(localDraft).toBe("VS PERSISTENCE TEST");

  await page.goto(appUrl("/tools?tab=visual-drill"));
  await expect(page.getByRole("heading", { name: "Visual Drill", exact: true })).toBeVisible();
  await page.goto(appUrl(`/graphics?graphic=rotations&rotation=${savedId}`));
  await expect.poll(localDraft).toBe("VS PERSISTENCE TEST");

  await expect(page).toHaveURL(/rotation=[0-9a-f-]+/);
  await expect(page.getByLabel("Opponent line")).toHaveValue("VS PERSISTENCE TEST");
});

test("legacy Rotations tool links redirect into Graphics", async ({ page }) => {
  await page.goto(appUrl("/tools?tab=rotations"));
  await expect(page).toHaveURL(/\/graphics\?graphic=rotations/);
  await expect(page.getByRole("button", { name: "Rotations", exact: true })).toBeVisible();
});

test("saved Court Time graphics refresh their players from the shared roster", async ({ page }) => {
  await page.route("**/rest/v1/rotations_shared_state**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "content-range": "0-0/0" },
        body: "[]",
      });
      return;
    }
    await route.continue();
  });
  await page.goto(appUrl("/graphics?graphic=court-time"));
  await page.evaluate(() => {
    window.localStorage.setItem("pregame:players:v2:washington", JSON.stringify({
      updatedAt: Date.now(),
      players: [{ id: "existing", name: "EXISTING PLAYER", display: "EXISTING", personId: "", cap: 48 }],
    }));
  });
  await page.reload();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/courtTime=[0-9a-f-]+/);

  await page.evaluate(() => {
    window.localStorage.setItem("pregame:players:v2:washington", JSON.stringify({
      updatedAt: Date.now() + 1000,
      players: [
        { id: "existing", name: "EXISTING PLAYER", display: "EXISTING", personId: "", cap: 48 },
        { id: "new-player", name: "NEW ROSTER PLAYER", display: "NEW PLAYER", personId: "", cap: 48 },
      ],
    }));
  });
  await page.reload();
  await page.getByRole("button", { name: "Edit Players" }).click();

  await expect.poll(() => page.locator("input").evaluateAll((inputs) => (
    inputs.some((input) => input.value === "NEW ROSTER PLAYER")
  ))).toBe(true);
});

test("Graphics Rotations and the game dashboard share every named version", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-06T13:00:00-05:00"));
  const game = {
    gameId: "0022601208", gameDate: "2026-12-06", gameTimeUTC: "2026-12-06T23:00:00Z",
    gameStatus: 1, period: 0, gameStatusText: "6:00 pm ET",
    awayTeam: { teamId: "1610612764", teamCity: "Washington", teamName: "Wizards", teamTricode: "WAS" },
    homeTeam: { teamId: "1610612752", teamCity: "New York", teamName: "Knicks", teamTricode: "NYK" },
    boxScore: { away: { players: [] }, home: { players: [] } },
  };
  const other = { ...game, gameId: "0022601218", gameDate: "2026-12-10",
    homeTeam: { teamId: "1610612754", teamTricode: "IND" } };
  await page.addInitScript(games => localStorage.setItem("nba-dashboard-season-games:v2:2026-27", JSON.stringify({ updatedAt: Date.now(), games })), [game, other]);
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/functions/v1/team-games?**", (route) => route.fulfill({ json: { games: [game, other] } }));
  await page.route("**/functions/v1/game-metadata", (route) => route.fulfill({ json: { game } }));
  await page.route("**/rest/v1/**", (route) => route.fulfill({ json: [] }));
  const remote = new Map();
  await page.route("**/rest/v1/rotations_shared_state**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const method = route.request().method();
    if (method === "GET") {
      const key = `${params.get("scope_type")}:${params.get("scope_key")}`;
      return route.fulfill({ json: remote.has(key) ? [remote.get(key)] : [] });
    }
    const body = route.request().postDataJSON();
    const key = method === "POST"
      ? `eq.${body.scope_type}:eq.${body.scope_key}`
      : `${params.get("scope_type")}:${params.get("scope_key")}`;
    const stored = { payload: body.payload, updated_at: new Date().toISOString() };
    remote.set(key, stored);
    return route.fulfill({ json: stored });
  });

  await page.goto(appUrl("/graphics?graphic=rotations"));
  const charts = page.getByRole("combobox", { name: "Select Game", exact: true });
  const custom = page.getByRole("textbox", { name: "Opponent line", exact: true });
  await expect(charts).toHaveValue(game.gameId);
  await expect(page.getByRole("checkbox", { name: "Show Full Lineups on page" })).toBeVisible();
  await page.getByRole("button", { name: "Build Custom" }).click();
  await custom.fill("Separate custom plan");
  await expect(charts.getByRole("option", { name: "12/6/26 · @ NYK" })).toHaveCount(1);
  await expect(charts.getByRole("option", { name: "12/10/26 · @ IND" })).toHaveCount(1);
  await charts.selectOption(game.gameId);
  const versions = page.getByRole("group", { name: "Version", exact: true });
  await expect(versions.getByText("Version", { exact: true })).toBeVisible();
  await expect(versions.getByRole("button", { name: "Final", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(custom).toHaveCount(0);

  const addVersion = versions.getByRole("button", { name: "Add rotation version" });
  await addVersion.click();
  await page.getByRole("textbox", { name: "Version name" }).fill("No Alex");
  await page.getByRole("button", { name: "Copy Current Version" }).click();
  await expect(versions.getByRole("button", { name: "No Alex", exact: true })).toHaveAttribute("aria-pressed", "true");
  const firstCell = page.locator('td[data-quarter="1"] select').first();
  const playerId = await firstCell.locator("option").nth(2).getAttribute("value");
  await firstCell.selectOption(playerId);
  await expect.poll(async () => {
    const raw = await page.evaluate((id) => localStorage.getItem(`rotations:game:v1:${id}`), game.gameId);
    return Boolean(raw?.includes(playerId));
  }).toBe(true);
  await page.getByRole("button", { name: "Build Custom" }).click();
  await expect(custom).toHaveValue("VS OPPONENT");
  const remoteGame = () => remote.get(`eq.game:eq.${game.gameId}`)?.payload;
  await expect.poll(() => remoteGame()?.versions.map(({ name }) => name)).toEqual(["Final", "No Alex"]);

  await page.evaluate((id) => localStorage.removeItem(`rotations:game:v1:${id}`), game.gameId);
  await page.goto(appUrl(`/g/${game.gameId}/rotations?d=${game.gameDate}`));
  await expect(versions.getByRole("button", { name: "No Alex", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(firstCell).toHaveValue(playerId);
  await versions.getByRole("button", { name: "Final", exact: true }).click();
  await expect(firstCell).toHaveValue("");
  await addVersion.click();
  await page.getByRole("textbox", { name: "Version name" }).fill("Dashboard Plan");
  await page.getByRole("button", { name: "Start From Blank" }).click();
  await expect.poll(() => remoteGame()?.versions.map(({ name }) => name)).toEqual(["Final", "No Alex", "Dashboard Plan"]);
  await page.evaluate((id) => localStorage.removeItem(`rotations:game:v1:${id}`), game.gameId);
  await page.goto(appUrl(`/graphics?graphic=rotations&rotationsGame=${game.gameId}&d=${game.gameDate}`));
  await expect(versions.getByRole("button", { name: "Dashboard Plan", exact: true })).toHaveAttribute("aria-pressed", "true");
  await versions.getByRole("button", { name: "No Alex", exact: true }).click();
  await expect(firstCell).toHaveValue(playerId);
});

test("Select Game stays mounted while loading and follows the live Wizards game until final", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-06T20:00:00-05:00") });
  const awayTeam = { teamId: "1610612764", teamTricode: "WAS", teamCity: "Washington" };
  const fixture = (gameId, gameDate, tricode, teamId, gameStatus, gameTimeUTC) => ({
    gameId, gameDate, gameTimeUTC, awayTeam, homeTeam: { teamId, teamTricode: tricode, teamCity: tricode },
    gameStatus, gameStatusText: "", period: gameStatus === 2 ? 4 : 0,
    playByPlayActions: gameStatus === 2
      ? [{ actionNumber: 1, actionType: "jumpball", period: 1, clock: "PT12M00.00S", teamId: awayTeam.teamId }]
      : [],
    boxScore: { away: { players: [] }, home: { players: [] } },
  });
  const past = fixture("0022600108", "2026-10-24", "CHI", "1610612741", 3, "2026-10-25T00:00:00Z");
  const live = fixture("0022601208", "2026-12-06", "NYK", "1610612752", 2, "2026-12-06T23:00:00Z");
  const next = fixture("0022601218", "2026-12-10", "IND", "1610612754", 1, "2026-12-11T00:00:00Z");
  let final = false;
  let releaseNextLoad;
  const nextLoad = new Promise((resolve) => { releaseNextLoad = resolve; });
  await page.addInitScript(games => localStorage.setItem("nba-dashboard-season-games:v2:2026-27", JSON.stringify({ updatedAt: Date.now(), games })), [past, live, next]);
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/functions/v1/team-games?**", (route) => route.fulfill({ json: { games: [past, { ...live, gameStatus: 1 }, next] } }));
  await page.route("**/functions/v1/scoreboard", (route) => route.fulfill({ json: route.request().postDataJSON().date === live.gameDate
    ? [{ ...live, gameStatus: final ? 3 : 2 }] : [] }));
  await page.route("**/functions/v1/game-metadata", async (route) => {
    const { primaryGameId, liveGameId } = route.request().postDataJSON();
    const id = primaryGameId || liveGameId;
    if (id === next.gameId) await nextLoad;
    const game = [past, live, next].find((candidate) => candidate.gameId === id);
    return route.fulfill({ json: game ? { game } : {} });
  });
  await page.route("**/rest/v1/**", (route) => route.fulfill({ json: [] }));

  await page.goto(appUrl("/graphics?graphic=rotations"));
  const chart = page.getByRole("combobox", { name: "Select Game", exact: true });
  await expect(chart).toHaveValue(live.gameId);
  await expect(chart.locator("option:checked")).toHaveText("12/6/26 · @ NYK");
  await expect(page.getByRole("checkbox", { name: "Hide Names on Duplicate Rows" })).toBeVisible();
  const original = await chart.elementHandle();
  const position = await chart.boundingBox();
  final = true;
  await page.clock.fastForward(31_000);
  try {
    await expect(chart).toHaveValue(next.gameId);
    await expect(page.getByText("Loading rotations...", { exact: true })).toBeVisible();
    expect(await original.evaluate((node, active) => node === active, await chart.elementHandle())).toBe(true);
    expect(await chart.boundingBox()).toEqual(position);
  } finally {
    releaseNextLoad();
  }
  await expect(page.getByRole("checkbox", { name: "Show Full Lineups on page" })).toBeVisible();
  expect(await chart.boundingBox()).toEqual(position);
});

test("the Custom selector lists and opens only the signed-in owner's rotation charts", async ({ page }) => {
  const records = [
    { id: "00000000-0000-4000-8000-000000000011", owner_id: "00000000-0000-4000-8000-000000000001", title: "My custom rotation" },
    { id: "00000000-0000-4000-8000-000000000022", owner_id: "00000000-0000-4000-8000-000000000002", title: "Other user's rotation" },
  ].map((record) => ({
    ...record, type: "rotations_tool", created_at: "2026-12-05T12:00:00Z", updated_at: "2026-12-05T12:00:00Z",
    payload: { opponentLine: record.title, teamScope: "washington", periodMinutes: 12 },
  }));
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/rest/v1/**", (route) => route.fulfill({ json: [] }));
  await page.route("**/rest/v1/user_tool_records?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("owner_id")).toBe(`eq.${records[0].owner_id}`);
    const match = records.filter((record) => params.get("owner_id") === `eq.${record.owner_id}`
      && (!params.has("id") || params.get("id") === `eq.${record.id}`));
    return route.fulfill({ json: match });
  });
  await page.goto("visual-test.html#/graphics?graphic=rotations");
  await page.evaluate((id) => window.renderOwnedRotationsFixture(id), records[0].owner_id);
  const custom = page.getByRole("combobox", { name: "Custom", exact: true });
  await expect(custom.getByRole("option", { name: records[0].title })).toHaveCount(1);
  await expect(custom.getByRole("option", { name: records[1].title })).toHaveCount(0);
  await custom.selectOption(records[0].id);
  await expect(page.getByRole("textbox", { name: "Opponent line", exact: true })).toHaveValue(records[0].title);
  await page.getByRole("button", { name: "Build Custom" }).click();
  await expect(page.getByRole("textbox", { name: "Opponent line", exact: true })).toHaveValue("VS OPPONENT");
  await expect(custom).toHaveValue("");
});
