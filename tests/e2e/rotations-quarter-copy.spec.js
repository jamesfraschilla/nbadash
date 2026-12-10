import { expect, test } from "@playwright/test";
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";
import { writeFile } from "node:fs/promises";
const cells = (page, quarter) => page.locator(`td[data-quarter="${quarter}"] select`);
const values = (page, quarter) => cells(page, quarter).evaluateAll(nodes => nodes.map(n => n.value));
async function openRotations(page) {
  await page.route("**/functions/v1/**", route => route.fulfill({ status: 503, json: {} }));
  await page.route("**/rest/v1/**", route => route.fulfill({ status: 503, json: {} }));
  await page.goto("http://127.0.0.1:4174/nbadash/#/graphics?graphic=rotations");
  await page.getByRole("button", { name: "Build Custom", exact: true }).click();
  await expect(page.getByRole("button", { name: "Copy Minutes", exact: true })).toHaveCount(4);
}
async function selectPlayer(page, quarter, index, optionIndex = 0) {
  const cell = cells(page, quarter).nth(index);
  const options = await cell.locator("option").evaluateAll(nodes => nodes.map(n => n.value).filter((value) => value && value !== "__rotation_multiple_players__"));
  await cell.selectOption(options[optionIndex]);
}
test("quarter copy matches the whole pattern, disables its own period, supports Undo and preserves saved data", async ({ page }) => {
  await openRotations(page);
  await selectPlayer(page, 2, 0);
  await selectPlayer(page, 2, 6, 1);
  const source = await values(page, 2);
  const original = await values(page, 3);
  const q1 = await values(page, 1);
  const q4 = await values(page, 4);
  await page.getByRole("button", { name: "Copy Minutes", exact: true }).nth(1).click();
  const dialog = page.getByRole("dialog", { name: "Copy Q2 Minutes" });
  await expect(dialog.getByRole("button", { name: "2nd Quarter", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button")).toHaveCount(5);
  await dialog.getByRole("button", { name: "3rd Quarter", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await values(page, 3)).toEqual(source);
  expect(await values(page, 1)).toEqual(q1);
  expect(await values(page, 4)).toEqual(q4);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(await values(page, 3)).toEqual(original);
  await page.getByRole("button", { name: "Copy Minutes", exact: true }).nth(1).click();
  await page.getByRole("dialog").getByRole("button", { name: "3rd Quarter", exact: true }).click();
  await selectPlayer(page, 3, 0, 1);
  expect(await values(page, 2)).toEqual(source);
  const saved = await values(page, 3);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/rotation=[0-9a-f-]+/);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await expect(page.getByText(/Saved to My Vault as|Saved in this browser\.|Loaded WASHINGTON .* Rotations\./).first()).toBeVisible();
  await page.reload();
  await expect.poll(() => values(page, 3)).toEqual(saved);
  expect(await values(page, 2)).toEqual(source);
});
test("filled destination requires explicit overwrite and Cancel preserves its selections", async ({ page }) => {
  await openRotations(page);
  await selectPlayer(page, 2, 0);
  await selectPlayer(page, 4, 8, 1);
  const original = await values(page, 4);
  const source = await values(page, 2);
  await page.getByRole("button", { name: "Copy Minutes", exact: true }).nth(1).click();
  await page.getByRole("dialog").getByRole("button", { name: "4th Quarter", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Replace Q4 Minutes?" });
  await expect(confirmation).toBeVisible();
  expect(await values(page, 4)).toEqual(original);
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await values(page, 4)).toEqual(original);
  await page.getByRole("dialog").getByRole("button", { name: "4th Quarter", exact: true }).click();
  await page.getByRole("button", { name: "Yes, Replace Minutes", exact: true }).click();
  expect(await values(page, 4)).toEqual(source);
  await expect(page.getByRole("button", { name: "Copy Minutes", exact: true }).first()).toHaveCSS("background-color", "rgb(22, 117, 59)");
  await expect(page.getByRole("button", { name: "Reset Q1 Minutes", exact: true })).toHaveCSS("background-color", "rgb(189, 32, 40)");
});

async function shiftDrag(page, source, target, { useCellPadding = false } = {}) {
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  const origin = await source.boundingBox();
  const destination = await target.boundingBox();
  const x = useCellPadding ? 2 : origin.width / 2;
  await page.mouse.move(origin.x + x, origin.y + origin.height / 2);
  await page.keyboard.down("Shift");
  await page.mouse.down();
  await page.mouse.move(destination.x + x, destination.y + destination.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
}

test("shift-drag keeps copied names visible when the PDF duplicate-name option is enabled", async ({ page }) => {
  await openRotations(page);
  await selectPlayer(page, 1, 0);
  await page.getByRole("checkbox", { name: "Hide Names on Duplicate Rows" }).check();
  const cell = (row) => page.locator(`td[data-quarter="1"][data-minute-index="${row}"][data-position-index="0"]`);
  const player = await cell(0).locator("select").inputValue();

  await shiftDrag(page, cell(0), cell(3), { useCellPadding: true });
  for (const row of [1, 2, 3]) {
    await expect(cell(row).locator("select")).toHaveValue(player);
    await expect(cell(row).locator("select")).not.toHaveCSS("color", "rgba(0, 0, 0, 0)");
  }
  await expect(cell(3).locator("select")).not.toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(cell(0).locator("select")).toHaveValue(player);
  for (const row of [1, 2, 3]) await expect(cell(row).locator("select")).toHaveValue("");
});

test("shift-dragging a blank clears cells above and below and preserves the neighboring position", async ({ page }) => {
  await openRotations(page);
  const cell = (row, position = 0) => page.locator(`td[data-quarter="1"][data-minute-index="${row}"][data-position-index="${position}"]`);
  for (const row of [0, 1, 3, 4]) await selectPlayer(page, 1, row * 5);
  await selectPlayer(page, 1, 6, 1);
  const player = await cell(0).locator("select").inputValue();
  const neighbor = await cell(1, 1).locator("select").inputValue();

  await shiftDrag(page, cell(2), cell(0));
  for (const row of [0, 1, 2]) await expect(cell(row).locator("select")).toHaveValue("");
  await expect(cell(1, 1).locator("select")).toHaveValue(neighbor);
  await shiftDrag(page, cell(2), cell(4));
  for (const row of [2, 3, 4]) await expect(cell(row).locator("select")).toHaveValue("");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  for (const row of [3, 4]) await expect(cell(row).locator("select")).toHaveValue(player);
  await expect(cell(0).locator("select")).toHaveValue("");
});

test("duplicate-name option keeps UI names visible and hides PDF duplicates", async ({ page }, testInfo) => {
  await openRotations(page);
  const cell = (row, position) => cells(page, 1).nth(row * 5 + position);
  const players = await cell(0, 0).locator("option").evaluateAll((options) => options.map((option) => option.value).filter((value) => value && value !== "__rotation_multiple_players__").slice(0, 6));
  const [first, second, third, fourth, fifth, substitute] = players;
  const lineups = [
    [first, second, third, fourth, fifth],
    [first, substitute, third, fourth, fifth],
    [first, substitute, third, fourth, fifth],
    [substitute, first, third, fourth, fifth],
    ["", first, third, fourth, fifth],
    [substitute, first, third, fourth, fifth],
  ];
  for (const [row, lineup] of lineups.entries()) {
    for (const [position, name] of lineup.entries()) await cell(row, position).selectOption(name);
  }
  await cells(page, 2).nth(0).selectOption(substitute);
  const hideNames = page.getByRole("checkbox", { name: "Hide Names on Duplicate Rows" });
  await hideNames.check();

  const hiddenColor = "rgba(0, 0, 0, 0)";
  const displayed = [
    lineups[0],
    ["", substitute, "", "", ""],
    ["", "", "", "", ""],
    [substitute, first, "", "", ""],
    ["", "", "", "", ""],
    [substitute, "", "", "", ""],
  ];
  for (const [row, names] of lineups.entries()) {
    for (const [position, name] of names.entries()) {
      await expect(cell(row, position)).toHaveValue(name);
      await expect(cell(row, position)).not.toHaveCSS("color", hiddenColor);
    }
  }
  await cell(0, 0).locator("xpath=ancestor::table").screenshot({ path: testInfo.outputPath("rotations-stint-grid.png") });

  await page.evaluate(() => {
    window.open = () => null;
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      if (blob.type === "application/pdf") window.rotationsTestPdf = blob;
      return createObjectURL(blob);
    };
  });
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  await page.getByRole("dialog", { name: "Export PDF" }).getByRole("button", { name: "Single Card" }).click();
  await page.waitForFunction(() => Boolean(window.rotationsTestPdf));
  const bytes = Uint8Array.from(await page.evaluate(async () => [...new Uint8Array(await window.rotationsTestPdf.arrayBuffer())]));
  await writeFile(testInfo.outputPath("rotations-duplicate-names.pdf"), bytes);
  const pdf = await PDFDocument.load(bytes);
  const firstPage = pdf.getPages()[0];
  const contents = firstPage.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
  const text = streams.flatMap((ref) => {
    const stream = pdf.context.lookup(ref, PDFRawStream);
    const operators = new TextDecoder().decode(decodePDFRawStream(stream).decode());
    return [...operators.matchAll(/<([0-9a-f]+)>\s*Tj/gi)].map((match) => Buffer.from(match[1], "hex").toString("ascii"));
  });
  expect(text.filter((value) => players.includes(value))).toEqual([...displayed.flat().filter(Boolean), substitute]);
  await hideNames.uncheck();
  await expect(cell(1, 0)).not.toHaveCSS("color", hiddenColor);
  await expect(cell(1, 0).locator("..")).toHaveCSS("border-top-style", "solid");
});

test("full lineups align with substitutions and three-player cells survive drag, save and PDF export", async ({ page }, testInfo) => {
  await openRotations(page);
  const cell = (quarter, row, position) => cells(page, quarter).nth(row * 5 + position);
  const [bub, bc, tre, kg, fifth, substitute] = await cell(1, 0, 0).locator("option").evaluateAll(
    (options) => options.slice(2, 8).map(({ value }) => value),
  );
  const start = [bub, bc, tre, kg, fifth];
  const afterSub = [substitute, bc, tre, kg, fifth];
  for (const [index, lineup] of [start, start, [...start].reverse(), afterSub].entries()) {
    for (const [position, player] of lineup.entries()) await cell(1, index, position).selectOption(player);
  }
  await expect(cell(1, 3, 0).locator("option").first()).toHaveText("*Multiple*");
  const depth = page.getByRole("button", { name: "Reset Depth Chart" }).locator("xpath=ancestor::section[1]").locator("select").first();
  await expect(depth.locator("option").first()).toHaveText("*Multiple*");
  await depth.selectOption({ label: "*Multiple*" });
  const depthDialog = page.getByRole("dialog", { name: "Select multiple players" });
  await depthDialog.getByRole("combobox", { name: "First player" }).selectOption(bub);
  await depthDialog.getByRole("combobox", { name: "Second player" }).selectOption(bc);
  await depthDialog.getByRole("button", { name: "Use selected players" }).click();
  await expect(depth).toHaveValue(`${bub} / ${bc}`);
  await depth.selectOption({ label: "*Multiple*" });
  await depthDialog.getByRole("combobox", { name: "Third player (optional)" }).selectOption(tre);
  await depthDialog.getByRole("button", { name: "Use selected players" }).click();
  await expect(depth).toHaveValue(`${bub} / ${bc} / ${tre}`);
  await cell(1, 3, 0).selectOption({ label: "*Multiple*" });
  const dialog = page.getByRole("dialog", { name: "Select multiple players" });
  await expect(dialog.getByRole("combobox", { name: "First player" })).toHaveValue(substitute);
  await dialog.getByRole("combobox", { name: "Second player" }).selectOption(bub);
  const third = dialog.getByRole("combobox", { name: "Third player (optional)" });
  await expect(third.locator(`option[value="${bub}"]`)).toHaveCount(0);
  await expect(third.locator(`option[value="${substitute}"]`)).toHaveCount(0);
  await third.selectOption(bc);
  await dialog.getByRole("button", { name: "Use selected players" }).click();
  await cell(1, 3, 0).selectOption({ label: "*Multiple*" });
  await expect(third).toHaveValue(bc);
  await third.selectOption("");
  await dialog.getByRole("button", { name: "Use selected players" }).click();
  await expect(cell(1, 3, 0)).toHaveValue(`${substitute} / ${bub}`);
  await cell(1, 3, 0).selectOption({ label: "*Multiple*" });
  await third.selectOption(bc);
  await dialog.getByRole("button", { name: "Use selected players" }).click();
  const pair = `${substitute} / ${bub} / ${bc}`;
  await expect(cell(1, 3, 0)).toHaveValue(pair);
  await expect(cell(1, 0, 0)).toHaveCSS("font-size", "12.5px");
  await expect(cell(1, 3, 0)).toHaveCSS("font-size", "11.5px");
  await expect(page.getByText("Hold Shift + Drag to copy player cell", { exact: true })).toHaveCount(4);
  await shiftDrag(page, cell(1, 3, 0), cell(1, 4, 0), { useCellPadding: true });
  await expect(cell(1, 4, 0)).toHaveValue(pair);
  for (const [position, player] of start.entries()) await cell(2, 0, position).selectOption(player);

  await page.getByRole("checkbox", { name: "Show Full Lineups on page" }).check();
  const q1 = cell(1, 0, 0).locator("xpath=ancestor::table");
  await expect(q1.getByRole("columnheader", { name: "Full Lineups", exact: true })).toHaveCount(0);
  await expect(q1.locator("thead tr")).toHaveCount(1);
  await expect(q1.locator("tbody tr")).toHaveCount(12);

  await page.evaluate(() => {
    window.open = () => null;
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      if (blob.type === "application/pdf") window.rotationsTestPdf = blob;
      return createObjectURL(blob);
    };
  });
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  const exportDialog = page.getByRole("dialog", { name: "Export PDF" });
  await expect(exportDialog.getByRole("button", { name: "Double Card" })).toBeDisabled();
  await exportDialog.getByRole("button", { name: "Single Card" }).click();
  await page.waitForFunction(() => Boolean(window.rotationsTestPdf));
  const bytes = Uint8Array.from(await page.evaluate(async () => [...new Uint8Array(await window.rotationsTestPdf.arrayBuffer())]));
  await writeFile(testInfo.outputPath("rotations-full-lineups.pdf"), bytes);
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBe(2);
  const firstPage = pdf.getPage(0);
  const contents = firstPage.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
  const text = streams.flatMap((ref) => {
    const stream = pdf.context.lookup(ref, PDFRawStream);
    const operators = new TextDecoder().decode(decodePDFRawStream(stream).decode());
    return [...operators.matchAll(/<([0-9a-f]+)>\s*Tj/gi)].map((match) => Buffer.from(match[1], "hex").toString("ascii"));
  });
  expect(text).toContain("1st Quarter - Full Lineups");
  expect(text.filter((value) => value === "9")).toHaveLength(3);
  expect(text).not.toContain("9:00");
  expect(text.some((value) => value.includes("Hold Shift"))).toBe(false);
  expect(text).not.toContain(pair);
  expect(text.join(" / ")).toContain(pair);

  await page.getByRole("checkbox", { name: "Show Full Lineups on page" }).uncheck();
  await page.evaluate(() => { window.rotationsTestPdf = null; });
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  await exportDialog.getByRole("button", { name: "Single Card" }).click();
  await page.waitForFunction(() => Boolean(window.rotationsTestPdf));
  const standardBytes = Uint8Array.from(await page.evaluate(async () => [...new Uint8Array(await window.rotationsTestPdf.arrayBuffer())]));
  await writeFile(testInfo.outputPath("rotations-stacked-names.pdf"), standardBytes);

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/rotation=[0-9a-f-]+/);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await page.reload();
  await expect(q1.getByRole("columnheader", { name: "Full Lineups", exact: true })).toHaveCount(0);
  await expect(cell(1, 4, 0)).toHaveValue(pair);
  await expect(depth).toHaveValue(`${bub} / ${bc} / ${tre}`);
});
