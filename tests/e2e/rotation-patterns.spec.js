import { expect, test } from "@playwright/test";
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";
import { minutesFixture } from "../fixtures/minutesExplorer.js";

async function setup(page, status = 2, periods = null) {
  const { minutes, game } = minutesFixture();
  for (const data of [minutes, game]) {
    data.gameStatus = status;
    data.gameDate = "2026-12-10";
    data.awayTeam = { ...data.awayTeam, teamId: 1610612752, teamCity: "New York", teamTricode: "NYK" };
    data.homeTeam = { ...data.homeTeam, teamId: 1610612764, teamCity: "Washington", teamTricode: "WAS" };
  }
  if (periods) minutes.periods = periods;
  const history = [
    { ...game, gameId: "0022600013", gameDate: "2026-12-08", gameStatus: 3 },
    { ...game, gameId: "0022600014", gameDate: "2026-12-09", gameStatus: 3 },
    { ...game, gameId: "0022600016", gameDate: "2026-12-11", gameStatus: 3 },
  ];
  await page.addInitScript(games => localStorage.setItem("nba-dashboard-season-games:v2:2026-27", JSON.stringify({ updatedAt: Date.now(), games })), history);
  const minuteRequests = [];
  await page.route("**/functions/v1/**", route => route.fulfill({ status: 503, json: {} }));
  await page.route("**/rest/v1/**", route => route.fulfill({ status: 503, json: {} }));
  await page.route("**/functions/v1/team-games?**", route => route.fulfill({ json: { games: history } }));
  await page.route("**/functions/v1/scoreboard**", route => route.fulfill({ json: [] }));
  await page.route("**/functions/v1/game-metadata", route => {
    const body = route.request().postDataJSON();
    if (body.minutesGameId) {
      minuteRequests.push(body.minutesGameId);
      return route.fulfill({ json: { minutes: { ...minutes, gameId: body.minutesGameId, gameStatus: body.minutesGameId === game.gameId ? status : 3 } } });
    }
    if (body.primaryGameId || body.liveGameId) return route.fulfill({ json: { game: { ...game, gameId: body.primaryGameId || body.liveGameId } } });
    if (body.primaryPlayByPlayGameId || body.playByPlayGameId) return route.fulfill({ json: { game: { gameId: game.gameId, actions: game.playByPlayActions } } });
    return route.fulfill({ json: { games: [] } });
  });
  await page.goto("#/g/0022600015/rotations");
  await expect(page.getByRole("button", { name: "Depth Chart", exact: true })).toBeVisible();
  return minuteRequests;
}

test("table collapse choices follow the user across games and reloads", async ({ page }) => {
  await setup(page);
  const depth = () => page.getByRole("button", { name: "Depth Chart", exact: true }).locator("xpath=ancestor::section[1]").locator("table");
  const totals = () => page.getByRole("button", { name: "Restrictions / Totals", exact: true }).locator("xpath=ancestor::section[1]").locator("table");
  await expect(depth()).toBeVisible();
  await page.getByRole("button", { name: "Depth Chart", exact: true }).click();
  await page.goto("#/g/0022600017/rotations");
  await expect(depth()).toHaveCount(0);
  await expect(totals()).toBeVisible();
  await page.getByRole("button", { name: "Restrictions / Totals", exact: true }).click();
  await page.reload();
  await expect(depth()).toHaveCount(0);
  await expect(totals()).toHaveCount(0);
  await page.getByRole("button", { name: "Depth Chart", exact: true }).click();
  await page.goto("#/g/0022600015/rotations");
  await expect(depth()).toBeVisible();
  await expect(totals()).toHaveCount(0);
});

test("actual lineups toggle to the right, merge same-team stints and never enter the PDF", async ({ page }, testInfo) => {
  const requests = await setup(page);
  expect(requests).toHaveLength(0);
  const toggle = page.getByRole("button", { name: "Actual Lineups", exact: true });
  await toggle.click();
  const actual = page.getByRole("region", { name: "Actual Lineups Q1", exact: true });
  await expect(actual.getByRole("group")).toHaveCount(1);
  await expect(actual).toContainText("-2");
  const firstQuarter = page.getByRole("button", { name: /1st Quarter Hold Shift/ }).locator("xpath=ancestor::section[1]");
  const firstRow = firstQuarter.locator("tbody tr").first();
  const left = await firstRow.locator("td").nth(5).boundingBox(), right = await actual.boundingBox();
  expect(right.x).toBeGreaterThan(left.x + left.width);
  expect(Math.abs(right.y - (await firstRow.boundingBox()).y)).toBeLessThan(2);
  await page.screenshot({ path: testInfo.outputPath("actual-lineups.png"), fullPage: true });
  await page.evaluate(() => {
    window.open = () => null;
    URL.createObjectURL = blob => { if (blob.type === "application/pdf") window.rotationPdf = blob; return "blob:test"; };
  });
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  await page.getByRole("dialog", { name: "Export PDF" }).getByRole("button", { name: "Single Card" }).click();
  await page.waitForFunction(() => Boolean(window.rotationPdf));
  const bytes = await page.evaluate(async () => [...new Uint8Array(await window.rotationPdf.arrayBuffer())]);
  const pdf = await PDFDocument.load(Uint8Array.from(bytes));
  const text = pdf.getPages().flatMap(page => {
    const contents = page.node.Contents();
    return (contents instanceof PDFArray ? contents.asArray() : [contents]).flatMap(ref => {
      const stream = pdf.context.lookup(ref, PDFRawStream);
      return [...new TextDecoder().decode(decodePDFRawStream(stream).decode()).matchAll(/<([0-9a-f]+)>\s*Tj/gi)]
        .map(match => Buffer.from(match[1], "hex").toString("ascii"));
    });
  }).join(" ");
  expect(text).not.toContain("Actual Lineups");
  expect(text).not.toContain("P. Player11");
  await toggle.click();
  await expect(actual).toHaveCount(0);
});

test("pregame hides Actual Lineups while opponent history defaults to the latest previous game and combines selections", async ({ page }, testInfo) => {
  const requests = await setup(page, 1);
  await expect(page.getByRole("button", { name: "Actual Lineups", exact: true })).toHaveCount(0);
  const opener = page.getByRole("button", { name: "New York Sub Patterns" });
  await opener.click();
  const modal = page.getByRole("dialog", { name: "New York Sub Patterns" });
  const latest = modal.getByRole("checkbox", { name: /2026-12-09/ });
  await expect(latest).toBeChecked();
  await expect(modal.getByRole("checkbox" )).toHaveCount(2);
  await expect(modal.getByRole("table")).toBeVisible();
  expect(requests).toEqual(["0022600014"]);
  await modal.getByRole("checkbox", { name: /2026-12-08/ }).check();
  await expect(modal).toContainText("2 of 2 games selected");
  await expect(modal.getByRole("table")).toBeVisible();
  await expect(modal.getByRole("cell", { name: "+4", exact: true }).first()).toBeVisible();
  await modal.screenshot({ path: testInfo.outputPath("opponent-sub-patterns-light.png") });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await modal.screenshot({ path: testInfo.outputPath("opponent-sub-patterns-dark.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await modal.screenshot({ path: testInfo.outputPath("opponent-sub-patterns-mobile.png") });
  expect((await modal.boundingBox()).width).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await latest.uncheck();
  await modal.getByRole("checkbox", { name: /2026-12-08/ }).uncheck();
  await expect(modal).toContainText("Select one or more games.");
  const archived = await page.evaluate(async () => {
    const { readArchivedMinutes } = await import("/nbadash/src/minutesArchive.js");
    const data = await readArchivedMinutes("0022600014");
    return [data?.homeTeam?.teamId, data?.awayTeam?.teamId];
  });
  expect(archived).toEqual([1610612764, 1610612752]);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("different signed-in users keep independent section choices, including on a shared browser", async ({ page }) => {
  await page.goto("visual-test.html");
  await page.evaluate(async () => {
    const reactModule = await import("/nbadash/node_modules/.vite/deps/react.js");
    const React = reactModule.default || reactModule;
    const rootModule = await import("/nbadash/node_modules/.vite/deps/react-dom_client.js");
    const createRoot = rootModule.createRoot || rootModule.default.createRoot;
    const { AuthContext } = await import("/nbadash/src/auth/AuthProvider.jsx");
    const { useRotationSectionPreferences } = await import("/nbadash/src/useRotationSectionPreferences.js");
    const host = document.createElement("div"); document.body.replaceChildren(host);
    const root = createRoot(host);
    const user = id => ({ id, user_metadata: {} });
    const render = id => root.render(React.createElement(AuthContext.Provider, { value: { user: user(id), accountsEnabled: true } }, React.createElement(Probe)));
    function Probe() {
      const [prefs, toggle] = useRotationSectionPreferences();
      return React.createElement("div", null,
        React.createElement("button", { onClick: () => toggle("depth"), "aria-pressed": prefs.depth }, "Depth"),
        ...["a", "b", "c"].map(id => React.createElement("button", { key: id, onClick: () => render(id) }, `User ${id}`)));
    }
    render("a");
  });
  const depth = page.getByRole("button", { name: "Depth", exact: true });
  await expect(depth).toHaveAttribute("aria-pressed", "false");
  await depth.click();
  await expect(depth).toHaveAttribute("aria-pressed", "true");
  for (const user of ["b", "c"]) {
    await page.getByRole("button", { name: `User ${user}` }).click();
    await expect(depth).toHaveAttribute("aria-pressed", "false");
  }
  await page.getByRole("button", { name: "User a" }).click();
  await expect(depth).toHaveAttribute("aria-pressed", "true");
});

test("actual quarters share the scripted minute grid, fractional substitutions, positions, and collapsed periods", async ({ page }, testInfo) => {
  const { minutes } = minutesFixture();
  const original = minutes.periods[0].stints[0];
  const newPlayers = [{ personId: 16, nameI: "P. Player16" }, ...original.playersHome.slice(1)];
  const periods = [1, 2, 3, 4].map(period => ({ period, stints: [
    { ...original, startClock: "12:00", endClock: "6:14", plusMinus: 2 },
    { ...original, startClock: "6:14", endClock: "0:00", playersHome: newPlayers, plusMinus: -1 },
  ] }));
  await page.addInitScript(() => localStorage.setItem("pregame:players:v2:washington", JSON.stringify({ updatedAt: Date.now(), players: [11,12,13,14,15,16].map(personId => ({ id: `p${personId}`, personId: String(personId), name: `P${personId}`, display: `P${personId}`, cap: 48 })) })));
  await setup(page, 2, periods);
  await expect(page.getByRole("button", { name: "Add rotation version", exact: true })).toBeEnabled();
  const order = [12,11,13,14,15];
  for (const [index, personId] of order.entries()) await page.locator('td[data-quarter="1"][data-minute-index="0"] select').nth(index).selectOption(`P${personId}`);
  await page.getByRole("button", { name: "Actual Lineups", exact: true }).click();
  for (const quarter of [1,2,3,4]) {
    const actual = page.getByRole("region", { name: `Actual Lineups Q${quarter}`, exact: true });
    await expect(actual.getByRole("group")).toHaveCount(2);
    const scriptedFirst = await page.locator(`td[data-quarter="${quarter}"][data-minute-index="0"]`).first().boundingBox();
    const body = await actual.boundingBox();
    expect(Math.abs(body.y - scriptedFirst.y)).toBeLessThan(2);
    const scriptedSix = await page.locator(`td[data-quarter="${quarter}"][data-minute-index="6"]`).first().boundingBox();
    const tickSix = await actual.locator('[data-minute="6"]').boundingBox();
    expect(Math.abs(tickSix.y - scriptedSix.y)).toBeLessThan(2);
    const substitution = await actual.locator('[data-start-seconds="374"]').boundingBox();
    expect(Math.abs(substitution.y - (body.y + body.height * (720 - 374) / 720))).toBeLessThan(1);
  }
  expect(await page.getByRole("region", { name: "Actual Lineups Q1", exact: true }).getByRole("group").first().locator("[data-person-id]").evaluateAll(nodes => nodes.map(node => Number(node.dataset.personId)))).toEqual(order);
  await page.screenshot({ path: testInfo.outputPath("actual-aligned-quarters.png"), fullPage: true });
  await page.getByRole("button", { name: /2nd Quarter Hold Shift/ }).click();
  await expect(page.getByRole("region", { name: "Actual Lineups Q2", exact: true })).toHaveCount(0);
  const q3 = await page.getByRole("region", { name: "Actual Lineups Q3", exact: true }).boundingBox();
  const scriptedQ3 = await page.locator('td[data-quarter="3"][data-minute-index="0"]').first().boundingBox();
  expect(Math.abs(q3.y - scriptedQ3.y)).toBeLessThan(2);
});

test("one unavailable history game leaves successfully loaded games visible", async ({ page }) => {
  await setup(page, 1);
  await page.route("**/functions/v1/game-metadata", async route => {
    const body = route.request().postDataJSON();
    if (body.minutesGameId === "0022600013") return route.fulfill({ status: 503, json: { error: "Source unavailable" } });
    return route.fallback();
  });
  await page.getByRole("button", { name: "New York Sub Patterns" }).click();
  const modal = page.getByRole("dialog", { name: "New York Sub Patterns" });
  await expect(modal.getByRole("table")).toBeVisible();
  await modal.getByRole("checkbox", { name: /2026-12-08/ }).check();
  await expect(modal.getByRole("alert")).toContainText("Showing 1 of 2 selected games");
  await expect(modal.getByRole("table")).toBeVisible();
});
