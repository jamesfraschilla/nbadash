import { expect, test } from "@playwright/test";
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";
import { minutesFixture } from "../fixtures/minutesExplorer.js";

async function setup(page, status = 2) {
  const { minutes, game } = minutesFixture();
  for (const data of [minutes, game]) {
    data.gameStatus = status;
    data.gameDate = "2026-12-10";
    data.awayTeam = { ...data.awayTeam, teamId: 1610612752, teamCity: "New York", teamTricode: "NYK" };
    data.homeTeam = { ...data.homeTeam, teamId: 1610612764, teamCity: "Washington", teamTricode: "WAS" };
  }
  const history = [
    { ...game, gameId: "0022600013", gameDate: "2026-12-08", gameStatus: 3 },
    { ...game, gameId: "0022600014", gameDate: "2026-12-09", gameStatus: 3 },
    { ...game, gameId: "0022600016", gameDate: "2026-12-11", gameStatus: 3 },
  ];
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
  const actual = page.getByRole("complementary", { name: "Actual Lineups" });
  await expect(actual.locator("tbody tr")).toHaveCount(1);
  await expect(actual).toContainText("-2");
  const firstQuarter = page.getByRole("button", { name: /1st Quarter Hold Shift/ }).locator("xpath=ancestor::section[1]");
  const left = await firstQuarter.boundingBox(), right = await actual.boundingBox();
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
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
  await page.screenshot({ path: testInfo.outputPath("opponent-sub-patterns.png"), fullPage: true });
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
