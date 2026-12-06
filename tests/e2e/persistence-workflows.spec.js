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

test("Rotations reopens the guest user's most recently saved Graphics draft", async ({ page }) => {
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  // This is a guest/local-persistence test. A successful empty remote vault
  // response authoritatively clears local drafts, racing the simulated save.
  await page.route("**/rest/v1/**", (route) => route.fulfill({
    status: route.request().url().includes("user_tool_records") ? 503 : 200,
    contentType: "application/json", body: "[]",
  }));
  await page.goto(appUrl("/graphics?graphic=rotations"));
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
  await page.goto(appUrl("/graphics?graphic=rotations"));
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
  const charts = page.getByRole("combobox", { name: "Rotation chart", exact: true });
  const custom = page.getByRole("textbox", { name: "Opponent line", exact: true });
  await expect(charts).toHaveValue("");
  await custom.fill("Separate custom plan");
  await expect(charts.getByRole("option", { name: "12/6/26 · @ NYK" })).toHaveCount(1);
  await expect(charts.getByRole("option", { name: "12/10/26 · @ IND" })).toHaveCount(1);
  await charts.selectOption(game.gameId);
  const versions = page.getByRole("group", { name: "Rotation versions" });
  await expect(versions.getByRole("button", { name: "Final", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(custom).toHaveCount(0);

  const addVersion = versions.getByRole("button", { name: "Add rotation version" });
  await addVersion.click();
  await page.getByRole("textbox", { name: "Version name" }).fill("No Alex");
  await page.getByRole("button", { name: "Copy Current Version" }).click();
  await expect(versions.getByRole("button", { name: "No Alex", exact: true })).toHaveAttribute("aria-pressed", "true");
  const firstCell = page.locator('td[data-quarter="1"] select').first();
  const playerId = await firstCell.locator("option").nth(1).getAttribute("value");
  await firstCell.selectOption(playerId);
  await charts.selectOption("");
  await expect(custom).toHaveValue("Separate custom plan");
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
