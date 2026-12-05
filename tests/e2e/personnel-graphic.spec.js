import { expect, test } from "@playwright/test";

async function readStoredZipNames(download) {
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  const names = [];
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    const size = bytes.readUInt32LE(offset + 18);
    const nameLength = bytes.readUInt16LE(offset + 26);
    const extraLength = bytes.readUInt16LE(offset + 28);
    names.push(bytes.subarray(offset + 30, offset + 30 + nameLength).toString("utf8"));
    offset += 30 + nameLength + extraLength + size;
  }
  return names;
}

async function getPersonnelStatOrder(page) {
  return page.$$eval("[data-personnel-stat-header-key]", (elements) => (
    elements.map((element) => element.getAttribute("data-personnel-stat-header-key"))
  ));
}

async function dragPersonnelStatColumn(page, sourceKey, targetKey, placement = "before") {
  const sourceBox = await page.locator(`[data-personnel-stat-header-key="${sourceKey}"]`).boundingBox();
  const targetBox = await page.locator(`[data-personnel-stat-header-key="${targetKey}"]`).boundingBox();
  if (!sourceBox || !targetBox) throw new Error(`Unable to drag ${sourceKey} to ${targetKey}`);

  const sourceX = sourceBox.x + sourceBox.width / 2;
  const sourceY = sourceBox.y + sourceBox.height / 2;
  const targetX = placement === "before" ? targetBox.x + 2 : targetBox.x + targetBox.width - 2;
  const targetY = targetBox.y + targetBox.height / 2;

  await page.mouse.move(sourceX, sourceY);
  await page.mouse.down();
  await page.mouse.move(sourceX + 12, sourceY, { steps: 2 });
  await page.mouse.move(targetX, targetY, { steps: 18 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}

test.beforeEach(async ({ page }) => {
  await page.goto("visual-test.html");
});

test("personnel export matches the approved rendered image", async ({ page }) => {
  test.skip(Boolean(process.env.CI), "Golden image is generated with local macOS font rendering.");
  await page.evaluate(() => window.renderPersonnelGolden());
  await expect(page.locator("#personnel-golden")).toHaveScreenshot("personnel-golden.png");
});

test("personnel stat columns default, bulk-toggle, and drag in export order", async ({ page }) => {
  await page.route("**/functions/v1/nba-rosters", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({
        season: "2026-27",
        fetchedAt: "2026-07-23T12:00:00.000Z",
        teams: {
          "1610612764": {
            teamId: "1610612764",
            teamAbbreviation: "WAS",
            players: [
              { personId: "1", fullName: "Alpha Player", familyName: "Player", jerseyNum: "1", teamId: "1610612764" },
              { personId: "2", fullName: "Beta Player", familyName: "Player", jerseyNum: "2", teamId: "1610612764" },
            ],
          },
        },
      }),
    });
  });
  await page.route("**/functions/v1/gleague-rosters", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({ season: "2025-26", teams: {} }),
    });
  });
  await page.route("**/functions/v1/nba-player-stats**", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({
        season: "2026-27",
        source: "nba",
        players: {
          "1": { personId: "1", fullName: "Alpha Player", ppg: 10, threePointPercentage: 35, rpg: 4, apg: 3 },
          "2": { personId: "2", fullName: "Beta Player", ppg: 12, threePointPercentage: 38, rpg: 5, apg: 2 },
        },
      }),
    });
  });

  await page.goto("http://127.0.0.1:4174/nbadash/#/tools?tab=graphics&graphic=personnel");
  const headers = page.locator('[role="columnheader"]');
  await expect(headers).toHaveCount(8);
  for (const [index, label] of ["PPG", "3P%", "RPG", "APG", "BPG", "SPG", "FTA", "Custom"].entries()) {
    await expect(headers.nth(index)).toContainText(label);
  }
  await expect.poll(() => getPersonnelStatOrder(page)).toEqual([
    "ppg",
    "threePointPercentage",
    "rpg",
    "apg",
    "bpg",
    "spg",
    "fta",
    "custom",
  ]);

  await page.getByLabel("NBA Team").selectOption("1610612764");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Tags", exact: true }).first().click();
  const tagsDialog = page.getByRole("dialog");
  await tagsDialog.getByLabel("Hide 3P color bar", { exact: true }).check();
  await tagsDialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Tags (1)", exact: true }).click();
  await expect(tagsDialog.getByLabel("Hide 3P color bar", { exact: true })).toBeChecked();
  await tagsDialog.getByLabel("Hide 3P color bar", { exact: true }).uncheck();
  const lateRed = tagsDialog.getByLabel("Late Red", { exact: true });
  await lateRed.check();
  await expect(lateRed.locator("..").locator("canvas")).toBeVisible();
  await tagsDialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Tags (1)", exact: true }).click();
  await expect(lateRed).toBeChecked();
  await tagsDialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: /^3P color:/ }).first().click();
  const colorDialog = page.getByRole("dialog");
  await expect(colorDialog.getByText("Bar volume: 0.0%", { exact: true })).toBeVisible();
  await colorDialog.getByLabel("3FGA", { exact: true }).fill("40");
  await colorDialog.getByLabel("Total FGA", { exact: true }).fill("100");
  await colorDialog.getByLabel("Yellow", { exact: true }).check();
  await expect(colorDialog.getByText("Bar volume: 40.0%", { exact: true })).toBeVisible();
  await colorDialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "3P color: Yellow", exact: true }).click();
  await expect(colorDialog.getByLabel("3FGA", { exact: true })).toHaveValue("40");
  await expect(colorDialog.getByLabel("Total FGA", { exact: true })).toHaveValue("100");
  await colorDialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: /^3P color:/ }).nth(1).click();
  await expect(colorDialog.getByLabel("3FGA", { exact: true })).toHaveValue("");
  await colorDialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByLabel("Unselect APG for all players").click();
  await expect(page.getByLabel("APG", { exact: true }).nth(0)).not.toBeChecked();
  await expect(page.getByLabel("APG", { exact: true }).nth(1)).not.toBeChecked();
  await page.getByLabel("Select BPG for all players").click();
  await expect(page.getByLabel("BPG", { exact: true }).nth(0)).toBeChecked();
  await expect(page.getByLabel("BPG", { exact: true }).nth(1)).toBeChecked();
  await page.getByLabel("BPG", { exact: true }).nth(0).click();
  await page.getByLabel("Custom stat abbreviation for Alpha Player").fill("MIN");
  await page.getByLabel("Custom stat value for Alpha Player").fill("28.4");
  await page.getByLabel("Custom stat for Alpha Player").check();
  await expect(page.getByLabel("Custom stat abbreviation for Alpha Player")).toHaveValue("MIN");
  await expect(page.getByLabel("Custom stat value for Alpha Player")).toHaveValue("28.4");
  await expect(page.getByLabel("Custom stat for Alpha Player")).toBeChecked();

  await dragPersonnelStatColumn(page, "fta", "ppg", "before");
  await expect.poll(() => getPersonnelStatOrder(page)).toEqual([
    "fta",
    "ppg",
    "threePointPercentage",
    "rpg",
    "apg",
    "bpg",
    "spg",
    "custom",
  ]);

  await dragPersonnelStatColumn(page, "fta", "spg", "after");
  await expect.poll(() => getPersonnelStatOrder(page)).toEqual([
    "ppg",
    "threePointPercentage",
    "rpg",
    "apg",
    "bpg",
    "spg",
    "fta",
    "custom",
  ]);
});

test("multiple personnel exports download once as a ZIP", async ({ page }) => {
  await page.evaluate(() => { delete window.showSaveFilePicker; });
  const downloadPromise = page.waitForEvent("download");
  await page.evaluate(() => window.exportPersonnelGoldenZip());
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("tst-personnel-graphics.zip");
  expect(await readStoredZipNames(download)).toEqual([
    "tst-27-riley-personnel.png",
    "tst-5-sample-personnel.png",
  ]);
});

test("fire personnel tag forces the exported 3P bar to bright green", async ({ page }) => {
  expect(await page.evaluate(() => window.renderPersonnelFireColorRegression())).toEqual({
    r: 0,
    g: 255,
    b: 0,
    a: 255,
  });
});

test("Late Red renders as a compact, centered Personnel export tag", async ({ page }) => {
  const pixels = await page.evaluate(async () => {
    const { renderPersonnelGraphic } = await import("/nbadash/src/pages/personnelGraphicExport.js");
    const canvas = await renderPersonnelGraphic({
      player: { fullName: "Test Player", headshotHidden: true },
      stats: { threePointAttempts: 4, fieldGoalAttempts: 10 },
      selectedStats: ["ppg", "threePointPercentage", "rpg", "apg"],
      threePointColor: "dark_green",
      tags: ["late_red"],
      tagImages: {},
    });
    const context = canvas.getContext("2d");
    return [[920, 959], [1000, 959], [900, 959], [600, 850]].map(([x, y]) =>
      [...context.getImageData(x, y, 1, 1).data]);
  });
  expect(pixels.slice(0, 2)).toEqual([[255, 8, 8, 255], [255, 8, 8, 255]]);
  expect(pixels[2]).not.toEqual(pixels[0]);
  expect(pixels[3]).toEqual([0, 140, 0, 255]);
});

test("hide 3P bar removes its label and fill even with Fire while retaining stats and tags", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { renderPersonnelGraphic } = await import("/nbadash/src/pages/personnelGraphicExport.js");
    const { PERSONNEL_LAYOUT } = await import("/nbadash/src/personnelGraphicLayout.js");
    const image = document.createElement("canvas"); image.width = 10; image.height = 10;
    image.getContext("2d").fillRect(0, 0, 10, 10);
    const options = { player: { fullName: "Test Player", headshotHidden: true },
      stats: { ppg: 10, threePointPercentage: 35, rpg: 4, apg: 2, threePointAttempts: 4, fieldGoalAttempts: 10 },
      selectedStats: ["ppg", "threePointPercentage", "rpg", "apg"], logoImage: image, tagImages: { fire: image } };
    const normal = await renderPersonnelGraphic({ ...options, tags: ["fire"] });
    const labels = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) { labels.push(text); return original.call(this, text, ...args); };
    let hidden;
    try { hidden = await renderPersonnelGraphic({ ...options, tags: ["fire", "hide_three_point_bar"] }); }
    finally { CanvasRenderingContext2D.prototype.fillText = original; }
    const pixels = (canvas, y, height) => [...canvas.getContext("2d").getImageData(0, y, canvas.width, height).data];
    return { labelHidden: !labels.includes("3P"), statsRetained: labels.includes("3P%"),
      statsUnchanged: JSON.stringify(pixels(normal, 620, 190)) === JSON.stringify(pixels(hidden, 620, 190)),
      tagsUnchanged: JSON.stringify(pixels(normal, PERSONNEL_LAYOUT.tags.y, 78)) === JSON.stringify(pixels(hidden, PERSONNEL_LAYOUT.tags.y, 78)),
      barRemoved: JSON.stringify(pixels(normal, 830, 42)) !== JSON.stringify(pixels(hidden, 830, 42)) };
  });
  expect(result).toEqual({ labelHidden: true, statsRetained: true, statsUnchanged: true, tagsUnchanged: true, barRemoved: true });
});

test("complete Edge stats skip every browser-scraping fallback", async ({ page }) => {
  let fallbackRequests = 0;
  await page.route("**/functions/v1/nba-player-stats**", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({
        season: "2026-27",
        source: "nba",
        players: {
          "1": { personId: "1", fullName: "Alpha Player", pointsPerGame: 10 },
          "2": { personId: "2", fullName: "Beta Player", pointsPerGame: 12 },
        },
      }),
    });
  });
  await page.route("https://r.jina.ai/**", async (route) => {
    fallbackRequests += 1;
    await route.abort();
  });
  const result = await page.evaluate(() => window.fetchPersonnelStatsForTest({
    teamId: "1610612764",
    season: "2026-27",
    players: [
      { personId: "1", fullName: "Alpha Player" },
      { personId: "2", fullName: "Beta Player" },
    ],
  }));
  expect(result.count).toBe(2);
  expect(fallbackRequests).toBe(0);
});

test("season changes clear overrides without losing a G League roster selection", async ({ page }) => {
  expect(await page.evaluate(() => window.runPersonnelStateRegression())).toEqual({
    league: "gleague",
    teamId: "1612709928",
    season: "2026-27",
    personId: "g-1",
    statOverrides: {},
  });
});

test("G League personnel exposes the four requested stats seasons", async ({ page }) => {
  await page.route("**/functions/v1/**", route => route.fulfill({ json: { teams: {}, players: {} } }));
  await page.goto("http://127.0.0.1:4174/nbadash/#/tools?tab=graphics&graphic=personnel");
  await page.getByRole("combobox", { name: "League" }).selectOption("gleague");
  const season = page.getByRole("combobox", { name: "Stats Season" });
  await expect(season.locator("option")).toHaveText([
    "2026-27 (Full Season)", "2026-27 (Showcase)",
    "2026-27 (Regular Season)", "2025-26 (Full Season)",
  ]);
  await season.selectOption("2026-27|showcase");
  await expect(season).toHaveValue("2026-27|showcase");
});

test("autosaves finish in the order they were queued", async ({ page }) => {
  expect(await page.evaluate(() => window.runAutosaveOrderRegression())).toEqual(["first", "second"]);
});

test("Supabase revision conflicts become an actionable client error", async ({ page }) => {
  await page.route("**/rest/v1/rpc/save_user_tool_record_atomic", async (route) => {
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({ code: "40001", message: "TOOL_RECORD_CONFLICT", details: null, hint: null }),
    });
  });
  expect(await page.evaluate(() => window.runToolConflictRegression())).toContain("changed in another browser");
});
