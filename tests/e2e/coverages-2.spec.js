import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("Coverages 2.0 edits preset headers, renders assignments and keeps its own draft", async ({ page }, testInfo) => {
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, json: {} }));
  const portrait = (route) => {
    const url = new URL(route.request().url());
    const imageUrl = url.searchParams.get("url") || url.href;
    if (!imageUrl.includes("/headshots/") || imageUrl.includes("fallback.png")) return route.fulfill({ status: 404 });
    return route.fulfill({
      contentType: "image/svg+xml",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="190"><path fill="#42bfff" d="M20 190c0-120 220-120 220 0z"/><circle cx="130" cy="55" r="45" fill="#ebc1a5"/></svg>',
    });
  };
  await page.route("**/headshots/**", portrait);
  await page.route("**/functions/v1/export-image?**", portrait);
  await page.goto("#/graphics?graphic=coverages-2");
  await expect(page.getByRole("button", { name: "Coverages 2.0", exact: true })).toBeVisible();
  const headerPreset = page.getByRole("combobox", { name: "Graphic Header", exact: true });
  const header = page.getByRole("textbox", { name: "Custom header", exact: true });
  await expect(headerPreset).toHaveValue("P/R");
  await expect(header).toHaveCount(0);
  await headerPreset.selectOption("Off-Ball + DHO");
  await expect(header).toHaveCount(0);
  await headerPreset.selectOption({ label: "Custom" });
  await header.fill("Late Clock | Matchup Plan");
  await headerPreset.selectOption("P/R");
  await expect(header).toHaveCount(0);
  await headerPreset.selectOption({ label: "Custom" });
  await expect(header).toHaveValue("Late Clock | Matchup Plan");

  const first = page.getByRole("group", { name: "Column 1", exact: true });
  await expect(first.getByRole("combobox", { name: "Subject", exact: true }).locator("option:checked")).toHaveText("Player(s)");
  const playerPicker = first.getByRole("combobox", { name: "Add player", exact: true });
  await expect(playerPicker.locator("option").nth(2)).toBeAttached();
  const personIds = await playerPicker.locator("option").evaluateAll((options) => options.slice(1, 3).map(({ value }) => value));
  await playerPicker.selectOption(personIds[0]);
  await first.getByRole("button", { name: "Add second player (same column)", exact: true }).click();
  await first.getByRole("combobox", { name: "Second player", exact: true }).selectOption(personIds[1]);
  await first.getByRole("combobox", { name: "Coverage", exact: true }).selectOption("vol-1");
  await first.getByRole("button", { name: "Add second coverage" }).click();
  await first.getByRole("combobox", { name: "Second coverage", exact: true }).selectOption("late-red");
  await first.getByLabel("Text Above (Optional)").first().fill("Handling");
  await first.getByLabel("Text Above (Optional)").last().fill("Late clock");
  await first.getByLabel("Connect with arrow").check();

  await page.getByRole("button", { name: "Add column" }).click();
  const second = page.getByRole("group", { name: "Column 2", exact: true });
  await second.getByRole("combobox", { name: "Add player", exact: true }).selectOption(personIds[0]);
  await second.getByRole("combobox", { name: "Coverage", exact: true }).selectOption("war");
  await expect(first.getByRole("button", { name: "Move Left", exact: true })).toBeDisabled();
  await first.getByRole("button", { name: "Move Right", exact: true }).click();
  await expect(first.getByRole("combobox", { name: "Coverage", exact: true })).toHaveValue("war");
  await second.getByRole("button", { name: "Move Left", exact: true }).click();

  const canvas = page.getByRole("img", { name: "Coverage graphic preview" });
  const exportButton = page.getByRole("button", { name: "Export PNG" });
  await expect(exportButton).toBeEnabled();
  const portraitBounds = await canvas.evaluate((element) => {
    const context = element.getContext("2d");
    return [[64, 448], [512, 448], [960, 896]].map(([left, width]) => {
      const { data } = context.getImageData(left, 265, width, 383);
      let minX = width;
      let maxX = -1;
      let minY = 383;
      let maxY = -1;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] !== 66 || data[i + 1] !== 191 || data[i + 2] !== 255) continue;
        const x = (i / 4) % width;
        const y = Math.floor(i / 4 / width);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      return { width: maxX - minX + 1, height: maxY - minY + 1, bottom: maxY, center: left + (minX + maxX) / 2 };
    });
  });
  expect(portraitBounds[0].width).toBeGreaterThan(300);
  for (const portrait of portraitBounds.slice(1)) {
    expect(Math.abs(portrait.width - portraitBounds[0].width)).toBeLessThanOrEqual(2);
    expect(Math.abs(portrait.height - portraitBounds[0].height)).toBeLessThanOrEqual(2);
    expect(portrait.bottom).toBe(portraitBounds[0].bottom);
  }
  expect(portraitBounds[2].center).toBeCloseTo(1408, -1);
  const arrowWidth = await canvas.evaluate((element) => {
    const pixels = element.getContext("2d").getImageData(470, 851, 84, 1).data;
    let white = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 245 && pixels[i + 1] > 245 && pixels[i + 2] > 245) white += 1;
    }
    return white;
  });
  expect(arrowWidth).toBeGreaterThan(34);
  expect(arrowWidth).toBeLessThanOrEqual(46);
  const captions = await canvas.evaluate((element) => {
    const context = element.getContext("2d");
    return [333, 691].map((center) => {
      const { data } = context.getImageData(center - 100, 660, 200, 65);
      const textRows = new Set();
      const tagRows = new Set();
      for (let i = 0; i < data.length; i += 4) {
        const row = 660 + Math.floor(i / 800);
        if (data[i] === 238 && data[i + 1] === 241 && data[i + 2] === 246) textRows.add(row);
        if (data[i] === 24 && data[i + 1] === 30 && data[i + 2] === 41) tagRows.add(row);
      }
      return { textRows: [...textRows], tagRows: [...tagRows] };
    });
  });
  for (const { textRows, tagRows } of captions) {
    expect(textRows.length).toBeGreaterThan(8);
    expect(Math.max(...tagRows)).toBeGreaterThan(700);
    expect(Math.max(...tagRows)).toBeLessThan(709);
  }
  expect(Math.max(...captions[0].tagRows)).toBe(Math.max(...captions[1].tagRows));
  await page.screenshot({ path: testInfo.outputPath("coverages-2-spotlight.png"), fullPage: true });

  await page.getByRole("combobox", { name: "Layout", exact: true }).selectOption("review");
  const left = page.getByRole("group", { name: "Assignment 1", exact: true });
  await expect(left.getByRole("button", { name: "Move Up", exact: true })).toBeDisabled();
  await expect(left.getByRole("button", { name: "Move Down", exact: true })).toBeDisabled();
  await left.getByRole("combobox", { name: "Add player", exact: true }).selectOption(personIds[0]);
  await expect(left.getByLabel("Show player names")).toBeChecked();
  await left.getByRole("combobox", { name: "Subject", exact: true }).selectOption("label");
  await left.getByLabel("Assignment label").fill("2–4");
  await left.getByRole("combobox", { name: "Coverage", exact: true }).selectOption("red");
  await page.getByRole("button", { name: "Add assignment" }).last().click();
  const right = page.getByRole("group", { name: "Assignment 1", exact: true }).last();
  await right.getByRole("combobox", { name: "Subject", exact: true }).selectOption("label");
  await right.getByLabel("Assignment label").fill("Low man");
  await right.getByRole("combobox", { name: "Coverage", exact: true }).selectOption("big-blitz");

  await expect(exportButton).toBeEnabled();
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
  expect(download.suggestedFilename()).toBe("late-clock-matchup-plan-2.png");
  const png = await readFile(await download.path());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1920, 1080]);

  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Draft saved in this browser.")).toBeVisible();
  await page.reload();
  await expect(header).toHaveValue("Late Clock | Matchup Plan");
  await expect(page.getByRole("combobox", { name: "Layout", exact: true })).toHaveValue("review");
  await expect(page.getByLabel("Assignment label").first()).toHaveValue("2–4");
  await page.getByRole("combobox", { name: "Layout", exact: true }).selectOption("spotlight");
  await expect(first.getByRole("combobox", { name: "Second coverage", exact: true })).toHaveValue("late-red");

  await page.getByRole("button", { name: "Coverage", exact: true }).click();
  await expect(page.getByLabel("Column header").first()).toHaveValue("P/R");
  await expect(headerPreset).toHaveCount(0);
});

test("Coverages 2.0 keeps the preview pinned and updates automatic logos and legacy player labels", async ({ page }) => {
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/headshots/**", (route) => route.fulfill({ status: 404 }));
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => {
    const players = [
      { personId: "1626157", teamId: "1610612752", fullName: "Karl-Anthony Towns" },
      { personId: "1629638", teamId: "1610612737", fullName: "Nickeil Alexander-Walker" },
      { personId: "1628976", teamId: "1610612753", fullName: "Wendell Carter Jr." },
    ];
    const spotlight = players.map((player) => [{
      id: player.personId,
      subject: "players",
      players: [{ ...player, displayName: "" }],
      label: "",
      badges: [{ key: "vol-1", situation: "" }],
      progression: false,
      showNames: true,
    }]);
    localStorage.setItem("nba-dashboard:coverages-2:guest", JSON.stringify({
      version: 1, header: "P/R", league: "nba", roster: "1610612752",
      logo: "1610612764", layout: "spotlight", spotlight, review: [[], []],
    }));
    window.coverageLabels = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (label, ...args) {
      window.coverageLabels.push(label);
      return fillText.call(this, label, ...args);
    };
  });
  await page.goto("#/graphics?graphic=coverages-2");

  const logo = page.getByRole("combobox", { name: "Slide logo", exact: true });
  const roster = page.getByRole("combobox", { name: "Player roster", exact: true });
  await expect(logo.locator("option:checked")).toHaveText("Match player roster (New York Knicks)");
  await roster.selectOption({ label: "Atlanta Hawks" });
  await expect(logo.locator("option:checked")).toHaveText("Match player roster (Atlanta Hawks)");
  await logo.selectOption({ label: "Washington Wizards" });
  await roster.selectOption({ label: "Orlando Magic" });
  await expect(logo.locator("option:checked")).toHaveText("Washington Wizards");
  await logo.selectOption("roster");
  await expect(logo.locator("option:checked")).toHaveText("Match player roster (Orlando Magic)");

  for (const [player, caption] of [
    ["Karl-Anthony Towns", "#32 TOWNS"],
    ["Nickeil Alexander-Walker", "#7 ALEXANDER-WALKER"],
    ["Wendell Carter Jr.", "#34 CARTER JR."],
  ]) {
    await page.getByRole("button", { name: `Edit ${player}`, exact: true }).click();
    await expect(page.getByPlaceholder(caption)).toHaveCount(1);
    await page.getByRole("button", { name: `Done editing ${player}`, exact: true }).click();
  }
  await expect.poll(() => page.evaluate(() => window.coverageLabels)).toEqual(expect.arrayContaining([
    "#32 TOWNS", "#7 ALEXANDER-WALKER", "#34 CARTER JR.",
  ]));

  const preview = page.getByRole("img", { name: "Coverage graphic preview" });
  for (const width of [1280, 800]) {
    await page.setViewportSize({ width, height: 820 });
    const setup = page.getByRole("combobox", { name: "Graphic Header", exact: true }).locator("../..");
    const setupBounds = await setup.boundingBox();
    const previewBounds = await preview.boundingBox();
    expect(Math.abs(setupBounds.x - previewBounds.x)).toBeLessThan(1);
    expect(Math.abs(setupBounds.width - previewBounds.width)).toBeLessThan(1);
    await page.evaluate(() => window.scrollTo(0, 0));
    const start = await preview.evaluate((canvas) => canvas.getBoundingClientRect().top);
    await page.evaluate((y) => window.scrollTo(0, y), start);
    const pinnedY = (await preview.boundingBox()).y;
    const scrollY = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => window.scrollBy(0, 200));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollY + 100);
    await expect.poll(async () => Math.abs((await preview.boundingBox()).y - pinnedY)).toBeLessThan(2);
    expect(pinnedY).toBeGreaterThanOrEqual(await page.locator("header").evaluate((header) => header.getBoundingClientRect().bottom));
  }
});

test("Coverages 2.0 replaces selected players and exports intentional blanks in place", async ({ page }) => {
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/headshots/**", (route) => route.fulfill({ status: 404 }));
  await page.goto("#/graphics?graphic=coverages-2");
  const column = (number) => page.getByRole("group", { name: `Column ${number}`, exact: true });
  const choice = (number, name) => column(number).getByRole("combobox", { name, exact: true });
  const addPlayer = choice(1, "Add player");
  await expect(addPlayer.locator("option").nth(3)).toBeAttached();
  const [first, partner, replacement] = await addPlayer.locator("option").evaluateAll((options) =>
    options.slice(1, 4).map((option) => ({ name: option.textContent, id: option.value })));
  await addPlayer.selectOption(first.id);
  await column(1).getByRole("button", { name: "Add second player (same column)", exact: true }).click();
  await choice(1, "Second player").selectOption(partner.id);

  const playerSelect = choice(1, "Player");
  await expect(playerSelect).toHaveValue(first.id);
  await expect(playerSelect.locator(`option[value="${partner.id}"]`)).toHaveCount(0);
  await expect(column(1).getByLabel("Display name")).toHaveCount(0);
  await column(1).getByRole("button", { name: `Edit ${first.name}`, exact: true }).click();
  await column(1).getByLabel("Display name").fill("Custom caption");
  await playerSelect.selectOption(replacement.id);
  await expect(playerSelect).toHaveValue(replacement.id);
  await expect(choice(1, "Second player")).toHaveValue(partner.id);
  await expect(column(1).getByLabel("Display name")).toHaveCount(0);
  await column(1).getByRole("button", { name: `Edit ${replacement.name}`, exact: true }).click();
  await expect(column(1).getByLabel("Display name")).toHaveValue("");

  await choice(1, "Coverage").selectOption("blank");
  await column(1).getByRole("button", { name: "Add second coverage" }).click();
  await choice(1, "Second coverage").selectOption("late-red");
  await expect(column(1).getByLabel("Connect with arrow")).toBeDisabled();
  await page.getByRole("button", { name: "Add column" }).click();
  await choice(2, "Subject").selectOption("blank");
  await choice(2, "Coverage").selectOption("blank");
  await page.getByRole("button", { name: "Add column" }).click();
  await choice(3, "Subject").selectOption("blank");
  await choice(3, "Coverage").selectOption("red");
  await expect(choice(3, "Add player")).toHaveCount(0);

  await expect(page.getByRole("button", { name: "Export PNG" })).toBeEnabled();
  const pixels = await page.getByRole("img", { name: "Coverage graphic preview" }).evaluate((canvas) => {
    const context = canvas.getContext("2d");
    return [[661, 500], [1258, 500], [275, 850], [550, 850], [1010, 850]].map(([x, y]) =>
      [...context.getImageData(x, y, 1, 1).data]);
  });
  expect(pixels[0].slice(0, 3).every((value) => value > 220)).toBe(true);
  expect(pixels[1].slice(0, 3).every((value) => value > 220)).toBe(true);
  expect(pixels[2].slice(0, 3).every((value) => value < 100)).toBe(true);
  expect(pixels[3][0]).toBeGreaterThan(240);
  expect(pixels[3][1]).toBeLessThan(20);
  expect(pixels[4].slice(0, 3).every((value) => value < 100)).toBe(true);

  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Draft saved in this browser.")).toBeVisible();
  await page.reload();
  await expect(choice(1, "Player")).toHaveValue(replacement.id);
  await expect(choice(1, "Coverage")).toHaveValue("blank");
  await expect(choice(2, "Subject")).toHaveValue("blank");
});

test("Coverages 2.0 starts with the next Wizards opponent and keeps saved roster choices", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-05T21:00:00-05:00"));
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.addInitScript(() => {
    const wizards = { teamId: "1610612764" };
    const game = (gameId, gameDate, gameTimeUTC, gameStatus, homeTeam, awayTeam) => ({
      gameId, gameDate, gameTimeUTC, gameStatus, homeTeam, awayTeam,
    });
    const games = [
      game("0022600648", "2026-12-08", "2026-12-09T00:00:00Z", 1, wizards, { teamId: "1610612738" }),
      game("0022600640", "2026-12-05", "2026-12-06T00:00:00Z", 1, wizards, { teamId: "1610612752" }),
      game("0022600641", "2026-12-05", "2026-12-06T03:00:00Z", 2, wizards, { teamId: "1610612761" }),
      game("0022600644", "2026-12-06", "2026-12-06T23:00:00Z", 1, { teamId: "1610612753" }, wizards),
    ];
    localStorage.setItem("nba-dashboard-team-season-games:v2:2026-27:1610612764",
      JSON.stringify({ updatedAt: Date.now(), games }));
  });
  await page.goto("#/graphics?graphic=coverages-2");
  const roster = page.getByRole("combobox", { name: "Player roster", exact: true });
  const logo = page.getByRole("combobox", { name: "Slide logo", exact: true });
  await expect(roster).toHaveValue("1610612753");
  await expect(logo.locator("option:checked")).toHaveText("Match player roster (Orlando Magic)");

  await roster.selectOption({ label: "Washington Wizards" });
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page.reload();
  await expect(roster).toHaveValue("1610612764");
  await expect(logo.locator("option:checked")).toHaveText("Match player roster (Washington Wizards)");
});

test("Coverages 2.0 marks only missing required assignment fields", async ({ page }) => {
  await page.route("**/functions/v1/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/headshots/**", (route) => route.fulfill({ status: 404 }));
  await page.goto("#/graphics?graphic=coverages-2");
  const column = page.getByRole("group", { name: "Column 1", exact: true });
  const subject = column.getByRole("combobox", { name: "Subject", exact: true });
  const coverage = column.getByRole("combobox", { name: "Coverage", exact: true });
  const player = column.getByRole("combobox", { name: "Add player", exact: true });
  const mark = (field) => field.locator("..").getByText("*", { exact: true });
  const exportButton = page.getByRole("button", { name: "Export PNG" });

  await expect(mark(player)).toBeVisible();
  await expect(mark(coverage)).toBeVisible();
  const markBox = await mark(coverage).boundingBox();
  const coverageBox = await coverage.boundingBox();
  expect(markBox.x + markBox.width).toBeLessThanOrEqual(coverageBox.x);
  expect(markBox.y).toBeGreaterThan(coverageBox.y);

  await expect(player.locator("option").nth(1)).toBeAttached();
  await player.selectOption({ index: 1 });
  const addSecondPlayer = column.getByRole("button", { name: "Add second player (same column)", exact: true });
  const secondPlayer = column.getByRole("combobox", { name: "Second player", exact: true });
  await expect(addSecondPlayer).toHaveAttribute("aria-expanded", "false");
  await expect(secondPlayer).toHaveCount(0);
  await addSecondPlayer.click();
  await expect(addSecondPlayer).toHaveAttribute("aria-expanded", "true");
  await expect(secondPlayer).toBeVisible();
  await expect(mark(secondPlayer)).toHaveCount(0);
  await expect(exportButton).toBeDisabled();
  await coverage.selectOption("blank");
  await expect(mark(coverage)).toHaveCount(0);
  await expect(exportButton).toBeEnabled();

  await coverage.selectOption("");
  await subject.selectOption("label");
  const text = column.getByRole("textbox", { name: "Assignment label" });
  await expect(mark(text)).toBeVisible();
  await expect(mark(coverage)).toBeVisible();
  await text.fill("2–4");
  await expect(mark(text)).toHaveCount(0);
  await subject.selectOption("blank");
  await expect(mark(coverage)).toHaveCount(0);
  await expect(coverage).not.toHaveAttribute("required");
});
