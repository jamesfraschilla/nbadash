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
  const header = page.getByLabel("Graphic header", { exact: true });
  await page.getByLabel("Header preset").selectOption("Off-Ball + DHO");
  await expect(header).toHaveValue("Off-Ball + DHO");
  await header.fill("Late Clock | Matchup Plan");

  const first = page.getByRole("group", { name: "Column 1", exact: true });
  const playerPicker = first.getByRole("combobox", { name: "Add player", exact: true });
  await expect(playerPicker.locator("option").nth(2)).toBeAttached();
  const personIds = await playerPicker.locator("option").evaluateAll((options) => options.slice(1, 3).map(({ value }) => value));
  await playerPicker.selectOption(personIds[0]);
  await first.getByRole("combobox", { name: "Add second player", exact: true }).selectOption(personIds[1]);
  await first.getByRole("combobox", { name: "Coverage", exact: true }).selectOption("vol-1");
  await first.getByRole("button", { name: "Add second coverage" }).click();
  await first.getByRole("combobox", { name: "Second coverage", exact: true }).selectOption("late-red");
  await first.getByLabel("Connect with arrow").check();

  await page.getByRole("button", { name: "Add column" }).click();
  const second = page.getByRole("group", { name: "Column 2", exact: true });
  await second.getByRole("combobox", { name: "Add player", exact: true }).selectOption(personIds[0]);
  await second.getByRole("combobox", { name: "Coverage", exact: true }).selectOption("war");

  const canvas = page.getByRole("img", { name: "Coverage graphic preview" });
  const exportButton = page.getByRole("button", { name: "Export PNG" });
  await expect(exportButton).toBeEnabled();
  await expect.poll(() => canvas.evaluate((element) => {
    const data = element.getContext("2d").getImageData(0, 260, 1920, 390).data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 66 && data[i + 1] === 191 && data[i + 2] === 255) return true;
    }
    return false;
  })).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("coverages-2-spotlight.png"), fullPage: true });

  await page.getByRole("combobox", { name: "Layout", exact: true }).selectOption("review");
  const left = page.getByRole("group", { name: "Assignment 1", exact: true });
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
  await expect(page.getByLabel("Graphic header", { exact: true })).toHaveCount(0);
});
