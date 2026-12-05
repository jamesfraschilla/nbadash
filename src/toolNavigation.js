export const TOOL_TABS = {
  PLAYCALLS: "playcalls",
  GRAPHICS: "graphics",
  MATCHUP: "matchup",
  COVERAGE: "coverage",
  COVERAGES_2: "coverages-2",
  COURT_TIME: "court-time",
  PERSONNEL: "personnel",
  DEPTH_CHART: "depth-chart",
  TABLE: "table",
  REFEREES: "referees",
  ROTATIONS: "rotations",
  ANALYTICS_REPORT: "analytics-report",
  SCOUTING: "scouting",
  LATE_GAME: "late-game",
  CUSTOM_REQUESTS: "custom-requests",
  VISUAL_DRILL: "visual-drill",
};

export const COACHING_TOOL_TABS = [
  { key: TOOL_TABS.PLAYCALLS, label: "Playcalls" },
  { key: TOOL_TABS.CUSTOM_REQUESTS, label: "Custom Requests" },
  { key: TOOL_TABS.VISUAL_DRILL, label: "Visual Drill" },
];

export function normalizeCoachingToolTab(value) {
  return COACHING_TOOL_TABS.some((tab) => tab.key === value) ? value : "";
}

export const GRAPHIC_TOOL_TABS = [
  { key: TOOL_TABS.ROTATIONS, label: "Rotations", title: "Rotations Graphics" },
  { key: TOOL_TABS.MATCHUP, label: "Match-Up", title: "Match-Up Graphics" },
  { key: TOOL_TABS.COVERAGE, label: "Coverage", title: "Coverage Graphics" },
  { key: TOOL_TABS.COVERAGES_2, label: "Coverages 2.0", title: "Coverages 2.0" },
  { key: TOOL_TABS.COURT_TIME, label: "Court Time", title: "Court Time Graphics" },
  { key: TOOL_TABS.PERSONNEL, label: "Personnel", title: "Personnel Graphics" },
  { key: TOOL_TABS.DEPTH_CHART, label: "Depth Chart", title: "Depth Chart Graphics" },
  { key: TOOL_TABS.TABLE, label: "Table", title: "Table Graphics" },
  { key: TOOL_TABS.REFEREES, label: "Referees", title: "Referee Graphics" },
];

const GRAPHIC_TOOL_TAB_KEYS = new Set(GRAPHIC_TOOL_TABS.map((tab) => tab.key));

export function isGraphicToolTab(value) {
  return GRAPHIC_TOOL_TAB_KEYS.has(String(value || "").trim());
}

export function normalizeGraphicToolTab(value, fallback = TOOL_TABS.MATCHUP) {
  const normalized = String(value || "").trim();
  return isGraphicToolTab(normalized) ? normalized : fallback;
}
