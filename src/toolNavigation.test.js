import assert from "node:assert/strict";
import test from "node:test";
import {
  GRAPHIC_TOOL_TABS,
  COACHING_TOOL_TABS,
  normalizeCoachingToolTab,
  TOOL_TABS,
  isGraphicToolTab,
  normalizeGraphicToolTab,
} from "./toolNavigation.js";

test("coaching tools are ordered and default to no selection", () => {
  assert.deepEqual(COACHING_TOOL_TABS.map((tab) => tab.label), ["Playcalls", "Custom Requests", "Visual Drill"]);
  for (const value of [undefined, "", "analytics-report", "scouting", "late-game", "unknown"]) {
    assert.equal(normalizeCoachingToolTab(value), "");
  }
  assert.equal(normalizeCoachingToolTab("playcalls"), "playcalls");
});

test("all configured graphic tabs are accepted by shared navigation helpers", () => {
  const expected = [
    TOOL_TABS.ROTATIONS,
    TOOL_TABS.MATCHUP,
    TOOL_TABS.COVERAGE,
    TOOL_TABS.COVERAGES_2,
    TOOL_TABS.COURT_TIME,
    TOOL_TABS.PERSONNEL,
    TOOL_TABS.DEPTH_CHART,
    TOOL_TABS.TABLE,
    TOOL_TABS.REFEREES,
  ];

  assert.deepEqual(GRAPHIC_TOOL_TABS.map((tab) => tab.key), expected);
  expected.forEach((tab) => {
    assert.equal(isGraphicToolTab(tab), true);
    assert.equal(normalizeGraphicToolTab(tab), tab);
  });
});

test("unknown graphic tabs fall back to Match-Up", () => {
  assert.equal(isGraphicToolTab("unknown"), false);
  assert.equal(normalizeGraphicToolTab("unknown"), TOOL_TABS.MATCHUP);
});
