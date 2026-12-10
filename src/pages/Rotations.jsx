import { Link, useParams, useSearchParams } from "react-router-dom";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../auth/useAuth.js";
import { useGame, useGamesByDate, useMinutes } from "../queries.js";
import { fetchTeamSeasonFixtures } from "../api.js";
import { formatDateInputInTimeZone, formatGameDateLabel } from "../utils.js";
import {
  fetchRemotePregamePlayers,
  getTeamBoxScorePlayers,
  isSummerLeagueRosterGame,
  linkPregamePlayersToApiPlayers,
  loadPregamePlayersPayload,
  normalizePregamePlayers,
  persistPregamePlayers,
  resolveSharedPregamePlayersPayload,
  saveRemotePregamePlayers,
} from "../pregamePlayers.js";
import { readLocalStorage, writeLocalStorage } from "../storage.js";
import { supabase } from "../supabaseClient.js";
import {
  getSavedToolRecord,
  getSavedToolRecordRemote,
  listSavedToolRecords,
  listSavedToolRecordsRemote,
  saveToolRecord,
  saveToolRecordRemote,
  TOOL_RECORD_TYPES,
} from "../toolVault.js";
import { createSerialTaskQueue } from "../serialTaskQueue.js";
import { copyQuarterMinutes, quarterHasMinutes } from "../rotationQuarterCopy.js";
import { ActualLineups, SubPatternsModal } from "../components/RotationGameLineups.jsx";
import { useRotationSectionPreferences } from "../useRotationSectionPreferences.js";
import rosterData from "../data/rosters.json";
import styles from "./Rotations.module.css";

const GAME_STORAGE_PREFIX = "rotations:game:v1:";
const SECTION_STATE_STORAGE_PREFIX = "rotations:sections:v1:";
const ROTATIONS_TABLE = "rotations_shared_state";
const ROTATIONS_SCOPE_PLAYERS = "players";
const ROTATIONS_SCOPE_DEPTH_TEMPLATE = "depth_template";
const ROTATIONS_SCOPE_GAME = "game";
const ROTATIONS_SCOPE_SAVED_LINEUPS = "saved_lineups";
const ROTATIONS_SCOPE_PUBLIC_VERSIONS = "public_versions";
const FINAL_VERSION_ID = "final";
const QUARTERS = [1, 2, 3, 4];
const DEFAULT_PERIOD_MINUTES = 12;
const SUMMER_LEAGUE_PERIOD_MINUTES = 10;
const buildMinuteLabels = (periodMinutes = DEFAULT_PERIOD_MINUTES) => (
  Array.from({ length: periodMinutes }, (_, index) => periodMinutes - index)
);
const DEFAULT_MINUTES = buildMinuteLabels(DEFAULT_PERIOD_MINUTES);
const POSITION_COLUMNS = [1, 2, 3, 4, 5];
const MAX_LINEUP_HISTORY = 100;
const DRAG_FILL_FEEDBACK_MS = 1800;
const LONG_PRESS_DURATION_MS = 700;
const TOUCH_FILL_MOVE_TOLERANCE_PX = 16;
const DEPTH_OUT_PRESS_DURATION_MS = 1000;
const DEPTH_PRESS_RELEASE_LOCK_MS = 120;
const ROTATIONS_REMOTE_SAVE_DEBOUNCE_MS = 750;
const ROTATIONS_STANDALONE_VAULT_AUTOSAVE_DEBOUNCE_MS = 900;
const ROTATIONS_LIVE_REMOTE_POLL_INTERVAL_MS = 5000;
const ROTATIONS_REMOTE_REFERENCE_STALE_TIME_MS = 60_000;
const ROTATIONS_TEMPLATE_REMOTE_STALE_TIME_MS = 5 * 60 * 1000;
const ROTATIONS_PUBLIC_VERSIONS_STALE_TIME_MS = 60_000;
const ROTATIONS_PUBLIC_VERSION_LIMIT = 100;
const ROTATIONS_VAULT_VERSION_LIST_OPTIONS = {
  types: [TOOL_RECORD_TYPES.ROTATIONS_TOOL],
  limit: 100,
};
const STANDALONE_ROTATIONS_GAME_ID = "standalone-rotations";
const STANDALONE_ROTATIONS_GAME = {
  gameId: STANDALONE_ROTATIONS_GAME_ID,
  gameTimeUTC: new Date().toISOString(),
  gameEt: new Date().toISOString(),
  homeTeam: { teamId: "1610612764", teamTricode: "WAS", teamCity: "Washington", teamName: "Wizards" },
  awayTeam: { teamId: "0", teamTricode: "OPP", teamCity: "Opponent", teamName: "" },
};
const DEFAULT_VERSION_OPTIONS = {
  hideNamesOnDuplicateRows: false,
  showFullLineups: false,
};
const DEPTH_OUT_PREFIX = "__OUT__:";
const MULTIPLE_PLAYERS_OPTION = "__rotation_multiple_players__";
const PLAYER_PAIR_SEPARATOR = " / ";

const TEAM_ROTATIONS_CONFIG = {
  washington: {
    key: "washington",
    label: "WASHINGTON",
    matches(team) {
      const tricode = String(team?.teamTricode || "").toUpperCase();
      const name = `${team?.teamCity || ""} ${team?.teamName || ""}`.toLowerCase();
      return tricode === "WAS" || name.includes("washington") || name.includes("wizards");
    },
    defaultPlayers: [
      { id: "p1", name: "BUB", cap: 48 },
      { id: "p2", name: "BC", cap: 48 },
      { id: "p3", name: "TRE", cap: 48 },
      { id: "p4", name: "KG", cap: 48 },
      { id: "p5", name: "JC", cap: 48 },
      { id: "p6", name: "ALEX", cap: 48 },
      { id: "p7", name: "TV", cap: 48 },
      { id: "p8", name: "SC", cap: 48 },
      { id: "p9", name: "WR", cap: 48 },
      { id: "p10", name: "JW", cap: 48 },
      { id: "p11", name: "AG", cap: 48 },
      { id: "p12", name: "JH", cap: 48 },
      { id: "p13", name: "JR", cap: 48 },
      { id: "p14", name: "LB", cap: 48 },
      { id: "p15", name: "", cap: 48 },
      { id: "p16", name: "", cap: 48 },
      { id: "p17", name: "", cap: 48 },
    ],
    defaultDepthRows: [
      ["TRAE", "TRE", "BC", "LB", "JR"],
      ["SC", "BUB", "JH", "WR", "AG"],
      ["", "", "", "", ""],
      ["", "", "", "", ""],
    ],
  },
  washington_summer: {
    key: "washington_summer",
    label: "SUMMER LEAGUE",
    matches() {
      return false;
    },
    defaultPlayers: [
      { id: "p1", name: "BUB", cap: 48 },
      { id: "p2", name: "BC", cap: 48 },
      { id: "p3", name: "TRE", cap: 48 },
      { id: "p4", name: "KG", cap: 48 },
      { id: "p5", name: "JC", cap: 48 },
      { id: "p6", name: "ALEX", cap: 48 },
      { id: "p7", name: "TV", cap: 48 },
      { id: "p8", name: "SC", cap: 48 },
      { id: "p9", name: "WR", cap: 48 },
      { id: "p10", name: "JW", cap: 48 },
      { id: "p11", name: "AG", cap: 48 },
      { id: "p12", name: "JH", cap: 48 },
      { id: "p13", name: "JR", cap: 48 },
      { id: "p14", name: "LB", cap: 48 },
      { id: "p15", name: "", cap: 48 },
      { id: "p16", name: "", cap: 48 },
      { id: "p17", name: "", cap: 48 },
    ],
    defaultDepthRows: [
      ["TRAE", "TRE", "BC", "LB", "JR"],
      ["SC", "BUB", "JH", "WR", "AG"],
      ["", "", "", "", ""],
      ["", "", "", "", ""],
    ],
  },
  capital_city: {
    key: "capital_city",
    label: "CAPITAL CITY",
    matches(team) {
      const tricode = String(team?.teamTricode || "").toUpperCase();
      const name = `${team?.teamCity || ""} ${team?.teamName || ""}`.toLowerCase();
      return tricode === "CCG" || name.includes("capital city") || name.includes("go-go") || name.includes("gogo");
    },
    defaultPlayers: Array.from({ length: 17 }, (_, index) => ({
      id: `p${index + 1}`,
      name: "",
      cap: 48,
    })),
    defaultDepthRows: Array.from({ length: 4 }, () => POSITION_COLUMNS.map(() => "")),
  },
};

const DEPTH_ROW_INDICES = TEAM_ROTATIONS_CONFIG.washington.defaultDepthRows.map((_, index) => index);

function getRotationsTeamConfig(team) {
  return Object.values(TEAM_ROTATIONS_CONFIG).find((config) => config.matches(team)) || null;
}

function getRotationsScopeForGame(game) {
  if (isSummerLeagueRosterGame(game)) {
    const washingtonTeam = TEAM_ROTATIONS_CONFIG.washington.matches(game?.homeTeam)
      || TEAM_ROTATIONS_CONFIG.washington.matches(game?.awayTeam);
    if (washingtonTeam) {
      return TEAM_ROTATIONS_CONFIG.washington_summer;
    }
  }
  return getRotationsTeamConfig(game?.homeTeam) || getRotationsTeamConfig(game?.awayTeam);
}

function getRotationPeriodMinuteCount(game) {
  return isSummerLeagueRosterGame(game) ? SUMMER_LEAGUE_PERIOD_MINUTES : DEFAULT_PERIOD_MINUTES;
}

function getTotalPerQuarter(minuteLabels) {
  return (minuteLabels?.length || DEFAULT_PERIOD_MINUTES) * POSITION_COLUMNS.length;
}

function playersStorageKey(teamScope) {
  return `rotations:${teamScope}:players:v1`;
}

function depthTemplateStorageKey(teamScope) {
  return `rotations:${teamScope}:depth-template:v1`;
}

function savedLineupsStorageKey(teamScope) {
  return `rotations:${teamScope}:saved-lineups:v1`;
}

function globalScopeKey(teamScope) {
  return `${teamScope}:global`;
}

const createDefaultQuarterLineups = (periodMinutes = DEFAULT_PERIOD_MINUTES) => {
  const minuteLabels = buildMinuteLabels(periodMinutes);
  return {
    1: minuteLabels.map(() => Array.from({ length: POSITION_COLUMNS.length }, () => "")),
    2: minuteLabels.map(() => Array.from({ length: POSITION_COLUMNS.length }, () => "")),
    3: minuteLabels.map(() => Array.from({ length: POSITION_COLUMNS.length }, () => "")),
    4: minuteLabels.map(() => Array.from({ length: POSITION_COLUMNS.length }, () => "")),
  };
};

const createDefaultPlayers = (teamScope = "washington") => (
  (TEAM_ROTATIONS_CONFIG[teamScope]?.defaultPlayers || TEAM_ROTATIONS_CONFIG.washington.defaultPlayers)
    .map((player) => ({ ...player }))
);

const createDefaultDepthChart = (teamScope = "washington") => (
  (TEAM_ROTATIONS_CONFIG[teamScope]?.defaultDepthRows || TEAM_ROTATIONS_CONFIG.washington.defaultDepthRows)
    .map((row) => row.slice())
);

function createVersionState({
  id,
  name,
  depthChart = createDefaultDepthChart(),
  lineups = createDefaultQuarterLineups(),
  inheritDepthTemplate = false,
  options = DEFAULT_VERSION_OPTIONS,
  teamScope = "washington",
  periodMinutes = DEFAULT_PERIOD_MINUTES,
  visibility = "private",
  ownerId = "",
  ownerLabel = "",
  sourceRecordId = "",
  sourceVersionId = "",
  createdAt = "",
  updatedAt = "",
}) {
  const versionId = String(id || (typeof crypto !== "undefined" ? crypto.randomUUID() : `version-${Date.now()}`));
  const normalizedTeamScope = String(teamScope || "washington").trim() || "washington";
  const normalizedPeriodMinutes = Number.isFinite(Number(periodMinutes))
    ? Number(periodMinutes)
    : DEFAULT_PERIOD_MINUTES;
  return {
    id: versionId,
    name: String(name || "Version").trim() || "Version",
    depthChart: normalizeDepthChart(depthChart, normalizedTeamScope),
    lineups: normalizeLineups(lineups, normalizedPeriodMinutes),
    inheritDepthTemplate: Boolean(inheritDepthTemplate),
    options: normalizeVersionOptions(options),
    teamScope: normalizedTeamScope,
    periodMinutes: normalizedPeriodMinutes,
    visibility: visibility === "public" ? "public" : "private",
    ownerId: String(ownerId || "").trim(),
    ownerLabel: String(ownerLabel || "").trim(),
    sourceRecordId: String(sourceRecordId || "").trim(),
    sourceVersionId: String(sourceVersionId || versionId).trim() || versionId,
    createdAt: String(createdAt || "").trim(),
    updatedAt: String(updatedAt || "").trim(),
  };
}

const createDefaultGameState = (teamScope = "washington", periodMinutes = DEFAULT_PERIOD_MINUTES) => ({
  activeVersionId: FINAL_VERSION_ID,
  versions: [
    createVersionState({
      id: FINAL_VERSION_ID,
      name: "Final",
      depthChart: createDefaultDepthChart(teamScope),
      lineups: createDefaultQuarterLineups(periodMinutes),
      inheritDepthTemplate: true,
      teamScope,
      periodMinutes,
    }),
  ],
});

function safeParseJson(raw, fallback) {
  try {
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function normalizeName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toUpperCase();
}

function splitLineupCell(value) {
  return normalizeName(value).split(PLAYER_PAIR_SEPARATOR).filter(Boolean);
}

function hasPairedLineupCells(rows) {
  return rows.some((row) => row.some((value) => splitLineupCell(value).length > 1));
}

function getFullLineupRows(rows, minuteLabels) {
  const stints = [];
  let previousKey;
  minuteLabels.forEach((minute, index) => {
    const players = POSITION_COLUMNS.map((_, position) => normalizeName(rows?.[index]?.[position]));
    const key = JSON.stringify(players.map((value) => splitLineupCell(value).sort().join(PLAYER_PAIR_SEPARATOR)).sort());
    if (key === previousKey) {
      stints[stints.length - 1].length += 1;
      return;
    }
    stints.push({ index, time: index === 0 || players.some(Boolean) ? String(minute) : "", players, length: 1 });
    previousKey = key;
  });
  return stints;
}

function parseDepthChartCell(value) {
  const raw = String(value || "").trim();
  if (!raw) return { raw: "", name: "", isOut: false };
  if (raw.startsWith(DEPTH_OUT_PREFIX)) {
    const name = normalizeName(raw.slice(DEPTH_OUT_PREFIX.length));
    return {
      raw: name ? `${DEPTH_OUT_PREFIX}${name}` : "",
      name,
      isOut: Boolean(name),
    };
  }
  const name = normalizeName(raw);
  return { raw: name, name, isOut: false };
}

function normalizeDepthChartCell(value) {
  const parsed = parseDepthChartCell(value);
  return parsed.raw;
}

function markDepthChartCellOut(value) {
  const parsed = parseDepthChartCell(value);
  if (!parsed.name) return "";
  return `${DEPTH_OUT_PREFIX}${parsed.name}`;
}

function markDepthChartCellActive(value) {
  return parseDepthChartCell(value).name;
}

function getDepthChartCellDisplay(value) {
  return parseDepthChartCell(value).name;
}

function isDepthChartCellOut(value) {
  return parseDepthChartCell(value).isOut;
}

function getDepthChartLineupValue(value) {
  const parsed = parseDepthChartCell(value);
  return parsed.isOut ? "" : parsed.name;
}

function normalizePlayerNameInput(value) {
  return String(value || "").toUpperCase();
}

function normalizePlayers(rawPlayers, teamScope = "washington") {
  const normalized = (Array.isArray(rawPlayers) ? rawPlayers : []).map((player, index) => ({
    id: String(player?.id || `p${index + 1}`),
    name: normalizePlayerNameInput(player?.name),
    display: normalizePlayerNameInput(player?.display || player?.name),
    personId: String(player?.personId || "").trim(),
    cap: player?.cap === "" ? "" : (Number.isFinite(Number(player?.cap)) ? Number(player.cap) : 48),
  }));
  while (normalized.length < 17) {
    normalized.push({ id: `p${normalized.length + 1}`, name: "", display: "", personId: "", cap: 48 });
  }
  const defaults = createDefaultPlayers(teamScope);
  return normalized.map((player, index) => ({
    ...defaults[index],
    ...player,
  }));
}

function buildPlayerNameDrafts(players) {
  return Object.fromEntries((players || []).map((player) => [player.id, String(player?.name || "")]));
}

function normalizeDepthChart(rawDepth, teamScope = "washington") {
  const fallback = createDefaultDepthChart(teamScope);
  if (!Array.isArray(rawDepth)) return fallback;
  return DEPTH_ROW_INDICES.map((rowIndex) => {
    const row = Array.isArray(rawDepth[rowIndex]) ? rawDepth[rowIndex] : [];
    return POSITION_COLUMNS.map((_, columnIndex) => normalizeDepthChartCell(row[columnIndex] || ""));
  });
}

function normalizeLineups(rawLineups, periodMinutes = DEFAULT_PERIOD_MINUTES) {
  const minuteLabels = buildMinuteLabels(periodMinutes);
  const fallback = createDefaultQuarterLineups(periodMinutes);
  const result = {};
  QUARTERS.forEach((quarter) => {
    const rows = Array.isArray(rawLineups?.[quarter]) ? rawLineups[quarter] : fallback[quarter];
    result[quarter] = minuteLabels.map((_, minuteIndex) => {
      const row = Array.isArray(rows?.[minuteIndex]) ? rows[minuteIndex] : [];
      return POSITION_COLUMNS.map((_, columnIndex) => normalizeName(row[columnIndex] || ""));
    });
  });
  return result;
}

function normalizeSavedLineups(rawLineups) {
  return (Array.isArray(rawLineups) ? rawLineups : []).map((lineup, index) => ({
    id: String(lineup?.id || `saved-lineup-${index + 1}`),
    name: String(lineup?.name || "").trim(),
    players: POSITION_COLUMNS.map((_, playerIndex) => normalizeName(lineup?.players?.[playerIndex] || "")),
  })).filter((lineup) => lineup.name);
}

function normalizeVersionOptions(rawOptions) {
  return {
    hideNamesOnDuplicateRows: Boolean(rawOptions?.hideNamesOnDuplicateRows),
    showFullLineups: Boolean(rawOptions?.showFullLineups),
  };
}

function hasAnyFilledLineups(lineups) {
  return QUARTERS.some((quarter) => (
    (lineups?.[quarter] || []).some((row) => row.some((value) => normalizeName(value)))
  ));
}

function normalizeGameState(rawState, teamScope = "washington", periodMinutes = DEFAULT_PERIOD_MINUTES) {
  if (!rawState || typeof rawState !== "object") return createDefaultGameState(teamScope, periodMinutes);

  if (Array.isArray(rawState.versions)) {
    const normalizedVersions = rawState.versions.map((version, index) => createVersionState({
      id: version?.id || `version-${index + 1}`,
      name: version?.name || `Version ${index + 1}`,
      depthChart: version?.depthChart,
      lineups: version?.lineups,
      inheritDepthTemplate:
        typeof version?.inheritDepthTemplate === "boolean"
          ? version.inheritDepthTemplate
          : version?.id === FINAL_VERSION_ID,
      options: version?.options,
      teamScope,
      periodMinutes,
      visibility: version?.visibility,
      ownerId: version?.ownerId,
      ownerLabel: version?.ownerLabel,
      sourceRecordId: version?.sourceRecordId,
      sourceVersionId: version?.sourceVersionId,
      createdAt: version?.createdAt,
      updatedAt: version?.updatedAt,
    }));

    const finalVersion = normalizedVersions.find((version) => version.id === FINAL_VERSION_ID)
      || createVersionState({
        id: FINAL_VERSION_ID,
        name: "Final",
        depthChart: rawState.depthChart,
        lineups: rawState.lineups,
        inheritDepthTemplate: rawState.inheritDepthTemplate ?? true,
        options: rawState.options,
        teamScope,
        periodMinutes,
      });

    const otherVersions = normalizedVersions.filter((version) => version.id !== FINAL_VERSION_ID);
    const versions = [finalVersion, ...otherVersions];
    const activeVersionId = versions.some((version) => version.id === rawState.activeVersionId)
      ? rawState.activeVersionId
      : FINAL_VERSION_ID;

    return { activeVersionId, versions };
  }

  // Backward compatibility with older payload that included players.
  const depthSource = Array.isArray(rawState.depthChart)
    ? rawState.depthChart
    : (rawState.depthChart?.[1] || rawState.depthChart);

  return {
    activeVersionId: FINAL_VERSION_ID,
    versions: [
      createVersionState({
        id: FINAL_VERSION_ID,
        name: "Final",
        depthChart: normalizeDepthChart(depthSource, teamScope),
        lineups: normalizeLineups(rawState.lineups),
        inheritDepthTemplate:
          typeof rawState.inheritDepthTemplate === "boolean"
            ? rawState.inheritDepthTemplate
            : !hasAnyFilledLineups(rawState.lineups),
        options: rawState.options,
        teamScope,
        periodMinutes,
      }),
    ],
  };
}

function getVersionById(gameState, versionId, teamScope = "washington", periodMinutes = DEFAULT_PERIOD_MINUTES) {
  return gameState?.versions?.find((version) => version.id === versionId)
    || gameState?.versions?.[0]
    || createDefaultGameState(teamScope, periodMinutes).versions[0];
}

function loadLegacyPlayersPayload(teamScope) {
  if (typeof window === "undefined" || !teamScope) return null;
  const raw = readLocalStorage(playersStorageKey(teamScope));
  if (!raw) return null;
  const parsed = safeParseJson(raw, null);
  if (Array.isArray(parsed)) {
    return { updatedAt: 0, players: normalizePlayers(parsed, teamScope) };
  }
  if (!parsed || typeof parsed !== "object") return null;
  return {
    updatedAt: Number(parsed.updatedAt || 0),
    players: normalizePlayers(parsed.players, teamScope),
  };
}

function loadDepthTemplatePayload(teamScope) {
  if (typeof window === "undefined" || !teamScope) return null;
  const raw = readLocalStorage(depthTemplateStorageKey(teamScope));
  if (!raw) return null;
  const parsed = safeParseJson(raw, null);
  if (!parsed || typeof parsed !== "object") return null;
  if (Array.isArray(parsed)) {
    return { updatedAt: 0, depthChart: normalizeDepthChart(parsed, teamScope), sourceGameId: "" };
  }
  return {
    updatedAt: Number(parsed.updatedAt || 0),
    depthChart: normalizeDepthChart(parsed.depthChart, teamScope),
    sourceGameId: String(parsed.sourceGameId || ""),
  };
}

function persistDepthTemplate(teamScope, depthChart, updatedAt = Date.now(), sourceGameId = "") {
  if (typeof window === "undefined" || !teamScope) return;
  writeLocalStorage(depthTemplateStorageKey(teamScope), JSON.stringify({
    updatedAt,
    depthChart: normalizeDepthChart(depthChart, teamScope),
    sourceGameId: String(sourceGameId || ""),
  }));
}

function loadSavedLineupsPayload(teamScope) {
  if (typeof window === "undefined" || !teamScope) return null;
  const raw = readLocalStorage(savedLineupsStorageKey(teamScope));
  if (!raw) return null;
  const parsed = safeParseJson(raw, null);
  if (Array.isArray(parsed)) {
    return { updatedAt: 0, lineups: normalizeSavedLineups(parsed) };
  }
  if (!parsed || typeof parsed !== "object") return null;
  return {
    updatedAt: Number(parsed.updatedAt || 0),
    lineups: normalizeSavedLineups(parsed.lineups),
  };
}

function persistSavedLineups(teamScope, lineups, updatedAt = Date.now()) {
  if (typeof window === "undefined" || !teamScope) return;
  writeLocalStorage(savedLineupsStorageKey(teamScope), JSON.stringify({
    updatedAt,
    lineups: normalizeSavedLineups(lineups),
  }));
}

function gameStorageKey(gameId) {
  return `${GAME_STORAGE_PREFIX}${gameId}`;
}

function sectionStateStorageKey(gameId) {
  return `${SECTION_STATE_STORAGE_PREFIX}${gameId}`;
}

function loadGamePayload(gameId) {
  if (typeof window === "undefined" || !gameId) return null;
  const raw = readLocalStorage(gameStorageKey(gameId));
  if (!raw) return null;
  const parsed = safeParseJson(raw, null);
  if (!parsed || typeof parsed !== "object") return null;
  return {
    updatedAt: Number(parsed.updatedAt || 0),
    state: parsed.state || parsed,
  };
}

function persistGameState(gameId, state, updatedAt = Date.now()) {
  if (typeof window === "undefined" || !gameId) return;
  writeLocalStorage(gameStorageKey(gameId), JSON.stringify({
    updatedAt,
    state,
  }));
}

function parseSharedStateRow(row) {
  const updatedAt = row?.updated_at ? new Date(row.updated_at).getTime() : 0;
  const payload = row?.payload && typeof row.payload === "object" ? row.payload : null;
  return { updatedAt, payload };
}

function playersStateKey(players) {
  return JSON.stringify(
    (players || []).map((player) => ({
      id: String(player?.id || ""),
      name: String(player?.name || ""),
      display: String(player?.display || ""),
      personId: String(player?.personId || ""),
      cap: player?.cap === "" ? "" : Number(player?.cap || 0),
    }))
  );
}

function mergePlayersWithPregameRoster(currentPlayers, rosterPlayers, teamScope = "washington") {
  const normalizedCurrent = normalizePlayers(currentPlayers, teamScope);
  const normalizedRoster = normalizePregamePlayers(rosterPlayers).map((player) => ({
    id: String(player.id || ""),
    name: normalizePlayerNameInput(player.name),
    display: normalizePlayerNameInput(player.display || player.name),
    personId: String(player.personId || "").trim(),
    cap: player?.cap === "" ? "" : (Number.isFinite(Number(player?.cap)) ? Number(player.cap) : 48),
  }));

  if (!normalizedRoster.length) return normalizedCurrent;

  const currentById = new Map(normalizedCurrent.map((player) => [String(player.id || ""), player]));
  const currentByDisplay = new Map(
    normalizedCurrent
      .map((player) => [normalizePlayerNameInput(player.display || player.name), player])
      .filter(([display]) => display)
  );

  const merged = normalizedRoster.map((player, index) => {
    const existing = currentById.get(player.id) || currentByDisplay.get(player.display) || normalizedCurrent[index];
    return {
      id: player.id || existing?.id || `p${index + 1}`,
      name: player.name,
      display: player.display,
      personId: String(player.personId || existing?.personId || "").trim(),
      cap: player.cap === "" ? "" : (Number.isFinite(Number(player.cap)) ? Number(player.cap) : (
        existing?.cap === "" ? "" : (Number.isFinite(Number(existing?.cap)) ? Number(existing.cap) : 48)
      )),
    };
  });

  return normalizePlayers(merged, teamScope);
}

function depthChartStateKey(depthChart) {
  return JSON.stringify(depthChart || []);
}

function savedLineupsStateKey(lineups) {
  return JSON.stringify(normalizeSavedLineups(lineups || []));
}

function gameStateKey(state) {
  return JSON.stringify(state || {});
}

function timestampMs(value) {
  const numericValue = Number(value);
  if (Number.isFinite(numericValue) && numericValue > 0) return numericValue;
  const parsedValue = Date.parse(String(value || ""));
  return Number.isFinite(parsedValue) ? parsedValue : 0;
}

function chooseNewestToolRecord(firstRecord, secondRecord) {
  if (!firstRecord) return secondRecord || null;
  if (!secondRecord) return firstRecord;
  return timestampMs(secondRecord.updatedAt) > timestampMs(firstRecord.updatedAt)
    ? secondRecord
    : firstRecord;
}

function buildRotationsVaultPayload({
  opponentLine,
  teamScope,
  periodMinutes,
  players,
  savedLineups,
  depthTemplate,
  gameState,
}) {
  const normalizedTeamScope = String(teamScope || "washington").trim() || "washington";
  const normalizedPeriodMinutes = Number.isFinite(Number(periodMinutes))
    ? Number(periodMinutes)
    : DEFAULT_PERIOD_MINUTES;
  return {
    opponentLine: String(opponentLine || "VS OPPONENT").trim() || "VS OPPONENT",
    teamScope: normalizedTeamScope,
    periodMinutes: normalizedPeriodMinutes,
    players: normalizePlayers(players, normalizedTeamScope),
    savedLineups: normalizeSavedLineups(savedLineups),
    depthTemplate: normalizeDepthChart(depthTemplate, normalizedTeamScope),
    gameState: normalizeGameState(gameState, normalizedTeamScope, normalizedPeriodMinutes),
  };
}

function rotationsVaultPayloadKey(payload) {
  return JSON.stringify(buildRotationsVaultPayload(payload || {}));
}

function publicVersionsScopeKey(teamScope) {
  return `${globalScopeKey(teamScope || "washington")}:standalone`;
}

function normalizeSharedRotationVersion(rawVersion, teamScope = "washington", periodMinutes = DEFAULT_PERIOD_MINUTES) {
  if (!rawVersion || typeof rawVersion !== "object") return null;
  const id = String(rawVersion.id || rawVersion.sourceVersionId || "").trim();
  if (!id || id === FINAL_VERSION_ID) return null;
  const normalizedTeamScope = String(rawVersion.teamScope || teamScope || "washington").trim() || "washington";
  const normalizedPeriodMinutes = Number.isFinite(Number(rawVersion.periodMinutes))
    ? Number(rawVersion.periodMinutes)
    : periodMinutes;
  return createVersionState({
    id,
    name: rawVersion.name,
    depthChart: rawVersion.depthChart,
    lineups: rawVersion.lineups,
    inheritDepthTemplate: false,
    options: rawVersion.options,
    teamScope: normalizedTeamScope,
    periodMinutes: normalizedPeriodMinutes,
    visibility: rawVersion.visibility === "public" ? "public" : "private",
    ownerId: rawVersion.ownerId,
    ownerLabel: rawVersion.ownerLabel,
    sourceRecordId: rawVersion.sourceRecordId,
    sourceVersionId: rawVersion.sourceVersionId || id,
    createdAt: rawVersion.createdAt,
    updatedAt: rawVersion.updatedAt,
  });
}

function mergeRotationVersions(currentState, incomingVersions, teamScope = "washington", periodMinutes = DEFAULT_PERIOD_MINUTES) {
  const targetTeamScope = String(teamScope || "washington").trim() || "washington";
  const targetPeriodMinutes = Number.isFinite(Number(periodMinutes))
    ? Number(periodMinutes)
    : DEFAULT_PERIOD_MINUTES;
  const incoming = (Array.isArray(incomingVersions) ? incomingVersions : [])
    .map((version) => normalizeSharedRotationVersion(version, targetTeamScope, targetPeriodMinutes))
    .filter((version) => (
      version
      && version.teamScope === targetTeamScope
      && Number(version.periodMinutes) === targetPeriodMinutes
    ));
  if (!incoming.length) return currentState;

  let changed = false;
  const versions = Array.isArray(currentState?.versions) ? currentState.versions : [];
  const nextVersions = [...versions];
  const versionIds = new Set(nextVersions.map((version) => String(version.id || "")));

  incoming.forEach((version) => {
    if (versionIds.has(version.id)) return;
    versionIds.add(version.id);
    nextVersions.push(version);
    changed = true;
  });

  if (!changed) return currentState;
  const activeVersionId = nextVersions.some((version) => version.id === currentState?.activeVersionId)
    ? currentState.activeVersionId
    : FINAL_VERSION_ID;
  return { ...currentState, activeVersionId, versions: nextVersions };
}

function extractRotationVersionsFromToolRecords(records, teamScope = "washington", periodMinutes = DEFAULT_PERIOD_MINUTES, ownerId = "") {
  const versions = [];
  const targetTeamScope = String(teamScope || "washington").trim() || "washington";
  const targetPeriodMinutes = Number.isFinite(Number(periodMinutes))
    ? Number(periodMinutes)
    : DEFAULT_PERIOD_MINUTES;
  (Array.isArray(records) ? records : []).forEach((record) => {
    if (record?.type !== TOOL_RECORD_TYPES.ROTATIONS_TOOL) return;
    const payload = record.payload && typeof record.payload === "object" ? record.payload : {};
    const recordTeamScope = String(payload.teamScope || teamScope || "washington").trim() || "washington";
    const recordPeriodMinutes = Number(payload.periodMinutes || periodMinutes || DEFAULT_PERIOD_MINUTES);
    if (recordTeamScope !== targetTeamScope || recordPeriodMinutes !== targetPeriodMinutes) return;
    const state = normalizeGameState(payload.gameState, recordTeamScope, recordPeriodMinutes);
    state.versions
      .filter((version) => version.id !== FINAL_VERSION_ID)
      .forEach((version) => {
        versions.push(createVersionState({
          ...version,
          visibility: version.visibility === "public" ? "public" : "private",
          ownerId: version.ownerId || ownerId,
          sourceRecordId: version.sourceRecordId || record.id,
          sourceVersionId: version.sourceVersionId || version.id,
          updatedAt: version.updatedAt || record.updatedAt,
          createdAt: version.createdAt || record.createdAt,
          teamScope: recordTeamScope,
          periodMinutes: recordPeriodMinutes,
        }));
      });
  });
  return versions;
}

async function fetchRemotePublicRotationVersions(teamScope, periodMinutes = DEFAULT_PERIOD_MINUTES) {
  if (!supabase || !teamScope) return [];
  const { data, error } = await supabase
    .from(ROTATIONS_TABLE)
    .select("payload,updated_at")
    .eq("scope_type", ROTATIONS_SCOPE_PUBLIC_VERSIONS)
    .eq("scope_key", publicVersionsScopeKey(teamScope))
    .maybeSingle();
  if (error) throw error;
  if (!data?.payload) return [];
  const parsed = parseSharedStateRow(data);
  return (Array.isArray(parsed.payload?.versions) ? parsed.payload.versions : [])
    .map((version) => normalizeSharedRotationVersion(version, teamScope, periodMinutes))
    .filter(Boolean);
}

async function publishRemotePublicRotationVersion({
  teamScope,
  periodMinutes,
  version,
  ownerId,
  ownerLabel,
  sourceRecordId,
  updatedAt = Date.now(),
}) {
  if (!supabase || !teamScope || !version || !ownerId) return null;
  const publicVersion = createVersionState({
    ...version,
    visibility: "public",
    ownerId,
    ownerLabel,
    sourceRecordId,
    sourceVersionId: version.sourceVersionId || version.id,
    createdAt: version.createdAt || new Date(updatedAt).toISOString(),
    updatedAt: new Date(updatedAt).toISOString(),
    teamScope,
    periodMinutes,
  });
  return writeSharedPayloadWithRetry(
    ROTATIONS_SCOPE_PUBLIC_VERSIONS,
    publicVersionsScopeKey(teamScope),
    (currentPayload) => {
      const existingVersions = (Array.isArray(currentPayload?.versions) ? currentPayload.versions : [])
        .map((candidate) => normalizeSharedRotationVersion(candidate, teamScope, periodMinutes))
        .filter(Boolean)
        .filter((candidate) => candidate.id !== publicVersion.id);
      return {
        versions: [publicVersion, ...existingVersions]
          .sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt))
          .slice(0, ROTATIONS_PUBLIC_VERSION_LIMIT),
      };
    },
    updatedAt,
    4,
    { mergeWithNewerPayload: true },
  );
}

async function fetchLegacyRemotePlayers(teamScope) {
  if (!supabase || !teamScope) return null;
  const { data, error } = await supabase
    .from(ROTATIONS_TABLE)
    .select("payload,updated_at")
    .eq("scope_type", ROTATIONS_SCOPE_PLAYERS)
    .eq("scope_key", globalScopeKey(teamScope))
    .maybeSingle();
  if (error) throw error;
  if (!data?.payload) return null;
  const parsed = parseSharedStateRow(data);
  return {
    updatedAt: parsed.updatedAt,
    players: normalizePlayers(parsed.payload?.players, teamScope),
  };
}

async function fetchRemoteSavedLineups(teamScope) {
  if (!supabase || !teamScope) return null;
  const { data, error } = await supabase
    .from(ROTATIONS_TABLE)
    .select("payload,updated_at")
    .eq("scope_type", ROTATIONS_SCOPE_SAVED_LINEUPS)
    .eq("scope_key", globalScopeKey(teamScope))
    .maybeSingle();
  if (error) throw error;
  if (!data?.payload) return null;
  const parsed = parseSharedStateRow(data);
  return {
    updatedAt: parsed.updatedAt,
    lineups: normalizeSavedLineups(parsed.payload?.lineups),
  };
}

async function writeSharedPayloadWithRetry(
  scopeType,
  scopeKey,
  payloadBuilder,
  requestedUpdatedAt = Date.now(),
  maxAttempts = 4,
  options = {},
) {
  if (!supabase || !scopeType || !scopeKey) return null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const { data: currentRow, error: readError } = await supabase
      .from(ROTATIONS_TABLE)
      .select("payload,updated_at")
      .eq("scope_type", scopeType)
      .eq("scope_key", scopeKey)
      .maybeSingle();

    if (readError) throw readError;

    const currentPayload = currentRow?.payload && typeof currentRow.payload === "object"
      ? currentRow.payload
      : null;
    const currentPayloadUpdatedAt = Number(currentPayload?.updatedAt || 0);
    if (!options.mergeWithNewerPayload && currentPayloadUpdatedAt > Number(requestedUpdatedAt || 0)) {
      throw new Error("This shared Rotations state changed in another browser. Reload before saving again.");
    }

    const nextPayload = {
      ...payloadBuilder(currentPayload),
      updatedAt: requestedUpdatedAt,
    };

    if (currentRow?.updated_at) {
      const { data: updatedRow, error: updateError } = await supabase
        .from(ROTATIONS_TABLE)
        .update({ payload: nextPayload })
        .eq("scope_type", scopeType)
        .eq("scope_key", scopeKey)
        .eq("updated_at", currentRow.updated_at)
        .select("payload")
        .maybeSingle();

      if (updateError) throw updateError;
      if (updatedRow?.payload) {
        return updatedRow.payload;
      }
      continue;
    }

    const { data: insertedRow, error: insertError } = await supabase
      .from(ROTATIONS_TABLE)
      .insert({
        scope_type: scopeType,
        scope_key: scopeKey,
        payload: nextPayload,
      })
      .select("payload")
      .maybeSingle();

    if (!insertError && insertedRow?.payload) {
      return insertedRow.payload;
    }
    if (insertError?.code !== "23505") {
      throw insertError;
    }
  }

  throw new Error("Unable to save shared rotations state after multiple retries.");
}

async function saveRemoteSavedLineups(teamScope, lineups, updatedAt = Date.now()) {
  if (!supabase || !teamScope) return;
  await writeSharedPayloadWithRetry(
    ROTATIONS_SCOPE_SAVED_LINEUPS,
    globalScopeKey(teamScope),
    () => ({
      lineups: normalizeSavedLineups(lineups),
    }),
    updatedAt,
  );
}

async function fetchRemoteGameState(gameId, teamScope, periodMinutes = DEFAULT_PERIOD_MINUTES) {
  if (!supabase || !gameId || !teamScope) return null;
  const { data, error } = await supabase
    .from(ROTATIONS_TABLE)
    .select("payload,updated_at")
    .eq("scope_type", ROTATIONS_SCOPE_GAME)
    .eq("scope_key", String(gameId))
    .maybeSingle();
  if (error) throw error;
  if (!data?.payload) return null;
  const parsed = parseSharedStateRow(data);
  return {
    updatedAt: Number(parsed.payload?.updatedAt || parsed.updatedAt || 0),
    state: normalizeGameState(parsed.payload, teamScope, periodMinutes),
  };
}

async function saveRemoteGameState(gameId, state, updatedAt = Date.now()) {
  if (!supabase || !gameId) return;
  await writeSharedPayloadWithRetry(
    ROTATIONS_SCOPE_GAME,
    String(gameId),
    () => ({
      ...state,
    }),
    updatedAt,
  );
}

async function fetchRemoteDepthTemplate(teamScope) {
  if (!supabase || !teamScope) return null;
  const { data, error } = await supabase
    .from(ROTATIONS_TABLE)
    .select("payload,updated_at")
    .eq("scope_type", ROTATIONS_SCOPE_DEPTH_TEMPLATE)
    .eq("scope_key", globalScopeKey(teamScope))
    .maybeSingle();
  if (error) throw error;
  if (!data?.payload) return null;
  const parsed = parseSharedStateRow(data);
  return {
    updatedAt: parsed.updatedAt,
    depthChart: normalizeDepthChart(parsed.payload?.depthChart, teamScope),
    sourceGameId: String(parsed.payload?.sourceGameId || ""),
  };
}

async function saveRemoteDepthTemplate(teamScope, depthChart, updatedAt = Date.now(), sourceGameId = "") {
  if (!supabase || !teamScope) return;
  await writeSharedPayloadWithRetry(
    ROTATIONS_SCOPE_DEPTH_TEMPLATE,
    globalScopeKey(teamScope),
    () => ({
      depthChart: normalizeDepthChart(depthChart, teamScope),
      sourceGameId: String(sourceGameId || ""),
    }),
    updatedAt,
  );
}

function buildOpponentLine(game, monitoredTeam) {
  const away = game?.awayTeam;
  const home = game?.homeTeam;
  const monitoredAway = monitoredTeam?.matches(away);
  const opponent = monitoredAway ? home : away;
  const city = String(opponent?.teamCity || "Opponent").trim().toUpperCase();
  return monitoredAway ? `@ ${city}` : `VS ${city}`;
}

function quarterLabel(quarter) {
  if (quarter === 1) return "1st";
  if (quarter === 2) return "2nd";
  if (quarter === 3) return "3rd";
  return "4th";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderExportDepthChart(depthChart) {
  return `
    <section class="export-section">
      <div class="export-section-title">Depth Chart</div>
      <table class="export-table">
        <colgroup>
          ${POSITION_COLUMNS.map(() => "<col />").join("")}
        </colgroup>
        <thead>
          <tr>${POSITION_COLUMNS.map((position) => `<th>${position}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${DEPTH_ROW_INDICES.map((rowIndex) => `
            <tr>
              ${POSITION_COLUMNS.map((_, columnIndex) => {
                const cell = parseDepthChartCell(depthChart?.[rowIndex]?.[columnIndex] || "");
                return `<td class="export-player-cell ${cell.isOut ? "export-player-out" : ""}">${escapeHtml(cell.name)}</td>`;
              }).join("")}
            </tr>
          `).join("")}
        </tbody>
      </table>
    </section>
  `;
}

function getExportRowValues(lineups, quarter, minuteIndex) {
  return lineups?.[quarter]?.[minuteIndex] || [];
}

function getExportPreviousRowValues(lineups, quarter, minuteIndex, minuteLabels = DEFAULT_MINUTES) {
  if (minuteIndex > 0) return getExportRowValues(lineups, quarter, minuteIndex - 1);
  if (quarter > 1) return getExportRowValues(lineups, quarter - 1, minuteLabels.length - 1);
  return null;
}

function getExportNextRowValues(lineups, quarter, minuteIndex, minuteLabels = DEFAULT_MINUTES) {
  if (minuteIndex < minuteLabels.length - 1) return getExportRowValues(lineups, quarter, minuteIndex + 1);
  if (quarter < 4) return getExportRowValues(lineups, quarter + 1, 0);
  return null;
}

function getQuarterCellState({ rowValues, previousRowValues, nextRowValues, positionIndex, hideNamesOnDuplicateRows, minuteIndex, minuteCount }) {
  const value = rowValues[positionIndex] || "";
  const normalizedValue = normalizeName(value);
  const nonBlank = rowValues.map(normalizeName).filter(Boolean);
  const hasDuplicate = new Set(nonBlank).size !== nonBlank.length;
  const cellPlayers = splitLineupCell(value);
  const changedPlayers = (row) => row && cellPlayers.some((player) => !row.flatMap(splitLineupCell).includes(player));
  const isSubIn = Boolean(changedPlayers(previousRowValues));
  const isSubOut = Boolean(changedPlayers(nextRowValues));
  const showStints = hideNamesOnDuplicateRows && Boolean(normalizedValue);
  const hideName = Boolean(
    showStints
    && minuteIndex > 0
    && normalizedValue === normalizeName(previousRowValues?.[positionIndex])
  );
  const continuesNextMinute = Boolean(
    showStints
    && minuteIndex < minuteCount - 1
    && normalizedValue === normalizeName(nextRowValues?.[positionIndex])
  );

  return {
    value,
    normalizedValue,
    hasDuplicate,
    isSubIn,
    isSubOut,
    hideName,
    continuesNextMinute,
  };
}

function getExportQuarterCellState(lineups, quarter, minuteIndex, positionIndex, hideNamesOnDuplicateRows, minuteLabels) {
  return getQuarterCellState({
    rowValues: getExportRowValues(lineups, quarter, minuteIndex),
    previousRowValues: getExportPreviousRowValues(lineups, quarter, minuteIndex, minuteLabels),
    nextRowValues: getExportNextRowValues(lineups, quarter, minuteIndex, minuteLabels),
    positionIndex,
    hideNamesOnDuplicateRows,
    minuteIndex,
    minuteCount: minuteLabels.length,
  });
}

function getExportQuarterCellClass(cellState) {
  if (cellState.hideName) return "export-stint-continuation";
  if (!cellState.normalizedValue) return "";
  if (cellState.isSubOut) return "export-sub-out";
  if (cellState.isSubIn) return "export-sub-in";
  if (cellState.hasDuplicate) return "export-duplicate";
  return "";
}

function renderExportQuarterTable(quarter, lineups, hideNamesOnDuplicateRows = false, minuteLabels = DEFAULT_MINUTES) {
  return `
    <section class="export-section">
      <div class="export-section-title">${quarterLabel(quarter)} Quarter</div>
      <table class="export-table">
        <colgroup>
          <col class="export-quarter-time-col" />
          ${POSITION_COLUMNS.map(() => '<col class="export-quarter-player-col" />').join("")}
        </colgroup>
        <thead>
          <tr>
            <th></th>
            ${POSITION_COLUMNS.map((position) => `<th>${position}</th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${minuteLabels.map((minute, minuteIndex) => `
            <tr>
              <td>${minute}</td>
              ${POSITION_COLUMNS.map((_, columnIndex) => {
                const cellState = getExportQuarterCellState(lineups, quarter, minuteIndex, columnIndex, hideNamesOnDuplicateRows, minuteLabels);
                return `
                  <td class="export-player-cell ${getExportQuarterCellClass(cellState)}">
                    ${escapeHtml(cellState.hideName ? "" : cellState.value)}
                  </td>
                `;
              }).join("")}
            </tr>
          `).join("")}
        </tbody>
      </table>
    </section>
  `;
}

function hexToRgbColor(rgbBuilder, hex) {
  const normalized = String(hex || "").replace("#", "");
  const expanded = normalized.length === 3
    ? normalized.split("").map((char) => `${char}${char}`).join("")
    : normalized;
  const safeHex = expanded.padEnd(6, "0").slice(0, 6);
  const value = Number.parseInt(safeHex, 16);
  const red = ((value >> 16) & 255) / 255;
  const green = ((value >> 8) & 255) / 255;
  const blue = (value & 255) / 255;
  return rgbBuilder(red, green, blue);
}

function buildPdfColors(rgbBuilder) {
  return {
    black: hexToRgbColor(rgbBuilder, "#000000"),
    red: hexToRgbColor(rgbBuilder, "#c8102e"),
    white: hexToRgbColor(rgbBuilder, "#ffffff"),
    border: hexToRgbColor(rgbBuilder, "#8c8c8c"),
    headerFill: hexToRgbColor(rgbBuilder, "#efefef"),
    bodyText: hexToRgbColor(rgbBuilder, "#111111"),
    duplicateFill: hexToRgbColor(rgbBuilder, "#fff2cc"),
    subInFill: hexToRgbColor(rgbBuilder, "#d9ead3"),
    subOutFill: hexToRgbColor(rgbBuilder, "#f4cccc"),
  };
}

const PDF_QUARTER_TIME_COL_WIDTH = 24;
const PDF_BASE_QUARTER_NAME_FONT_SIZE = 12;
const PDF_MIN_PLAYER_NAME_FONT_SIZE = 1;
const PDF_PLAYER_TEXT_HORIZONTAL_PADDING = 6;
const PDF_QUARTER_OUTER_MARGIN = 0.25 * 72;
const PDF_QUARTER_CENTER_GAP = 8;
const PDF_QUARTER_TITLE_HEIGHT = 20;
const PDF_QUARTER_HEADER_HEIGHT = 18;

function getExportPlayerNames(lineups) {
  return Object.values(lineups || {}).flatMap((quarterRows) => (
    Array.isArray(quarterRows)
      ? quarterRows.flat().filter((value) => normalizeName(value))
      : []
  ));
}

function getFittedPdfPlayerNameFontSize(font, playerNames, cellWidth) {
  const names = playerNames.filter(Boolean);
  if (!names.length) {
    return PDF_BASE_QUARTER_NAME_FONT_SIZE;
  }

  const availableWidth = Math.max(1, cellWidth - PDF_PLAYER_TEXT_HORIZONTAL_PADDING);
  const longestNameWidthAtUnitSize = names.reduce((maxWidth, name) => (
    Math.max(maxWidth, font.widthOfTextAtSize(String(name), 1))
  ), 0);

  if (!longestNameWidthAtUnitSize) {
    return PDF_BASE_QUARTER_NAME_FONT_SIZE;
  }

  const maxAllowedFontSize = availableWidth / longestNameWidthAtUnitSize;
  return Math.max(PDF_MIN_PLAYER_NAME_FONT_SIZE, Math.min(PDF_BASE_QUARTER_NAME_FONT_SIZE, maxAllowedFontSize));
}

// Three alternatives fit more legibly on two balanced lines than on one tiny line.
function getPdfPlayerNameLines(font, value) {
  const names = splitLineupCell(value);
  if (names.length !== 3) return [value];
  const candidates = [
    [names[0], names.slice(1).join(PLAYER_PAIR_SEPARATOR)],
    [names.slice(0, 2).join(PLAYER_PAIR_SEPARATOR), names[2]],
  ];
  const width = (lines) => Math.max(...lines.map((line) => font.widthOfTextAtSize(line, 1)));
  return width(candidates[0]) <= width(candidates[1]) ? candidates[0] : candidates[1];
}

function drawPdfCell(page, {
  x,
  y,
  width,
  height,
  text = "",
  font,
  fontSize = 10,
  textLines = [text],
  fillColor,
  textColor,
  borderColor,
  drawTopBorder = true,
  drawBottomBorder = true,
  drawSideBorders = true,
  strikeThrough = false,
  textRowHeight = height,
}) {
  const drawFullBorder = drawTopBorder && drawBottomBorder && drawSideBorders;
  page.drawRectangle({
    x,
    y,
    width,
    height,
    color: fillColor,
    borderColor: drawFullBorder ? borderColor : undefined,
    borderWidth: drawFullBorder ? 1 : 0,
  });
  if (!drawFullBorder) {
    const drawBorder = (startX, startY, endX, endY) => page.drawLine({
      start: { x: startX, y: startY },
      end: { x: endX, y: endY },
      thickness: 1,
      color: borderColor,
    });
    if (drawSideBorders) {
      drawBorder(x, y, x, y + height);
      drawBorder(x + width, y, x + width, y + height);
    }
    if (drawTopBorder) drawBorder(x, y + height, x + width, y + height);
    if (drawBottomBorder) drawBorder(x, y, x + width, y);
  }

  if (text) {
    const lineHeight = fontSize * 1.1;
    const blockHeight = fontSize + (textLines.length - 1) * lineHeight;
    const firstBaseline = y + height - (textRowHeight + blockHeight) / 2 + 1
      + blockHeight - fontSize;
    textLines.forEach((line, index) => {
      const textWidth = font.widthOfTextAtSize(line, fontSize);
      const textX = x + Math.max(0, (width - textWidth) / 2);
      const textY = firstBaseline - index * lineHeight;
      page.drawText(line, {
        x: textX,
        y: textY,
        size: fontSize,
        font,
        color: textColor,
      });

      if (strikeThrough) {
        page.drawLine({
          start: { x: textX, y: textY + (fontSize * 0.45) },
          end: { x: textX + textWidth, y: textY + (fontSize * 0.45) },
          thickness: 1,
          color: textColor,
        });
      }
    });
  }
}

function getExportCellDisplay(cellState, pdfColors) {
  if (!cellState.normalizedValue || cellState.hideName) {
    return { text: "", fillColor: pdfColors.white };
  }

  if (cellState.isSubOut) {
    return { text: cellState.value, fillColor: pdfColors.subOutFill };
  }
  if (cellState.isSubIn) {
    return { text: cellState.value, fillColor: pdfColors.subInFill };
  }
  if (cellState.hasDuplicate) {
    return { text: cellState.value, fillColor: pdfColors.duplicateFill };
  }
  return { text: cellState.value, fillColor: pdfColors.white };
}

function drawPdfQuarterTable(page, font, x, topY, width, quarter, lineups, hideNamesOnDuplicateRows, playerFontSize, pdfColors, minuteLabels = DEFAULT_MINUTES, rowHeight = 18, fullLineups = false) {
  const titleHeight = PDF_QUARTER_TITLE_HEIGHT;
  const headerHeight = PDF_QUARTER_HEADER_HEIGHT;
  const timeColWidth = PDF_QUARTER_TIME_COL_WIDTH;
  const playerColWidth = (width - timeColWidth) / POSITION_COLUMNS.length;
  const nameSize = hasPairedLineupCells(lineups[quarter]) ? Math.min(playerFontSize, 11) : playerFontSize;

  page.drawRectangle({
    x,
    y: topY - titleHeight,
    width,
    height: titleHeight,
    color: pdfColors.red,
    borderColor: pdfColors.border,
    borderWidth: 1,
  });
  page.drawText(`${quarterLabel(quarter)} Quarter${fullLineups ? " - Full Lineups" : ""}`, {
    x: x + 6,
    y: topY - titleHeight + 4,
    size: 12,
    font,
    color: pdfColors.white,
  });

  const headerY = topY - titleHeight - headerHeight;
  drawPdfCell(page, {
    x,
    y: headerY,
    width: timeColWidth,
    height: headerHeight,
    text: fullLineups ? "Time" : "",
    font,
    fontSize: fullLineups ? 8.5 : 10.5,
    fillColor: pdfColors.headerFill,
    textColor: pdfColors.bodyText,
    borderColor: pdfColors.border,
  });
  POSITION_COLUMNS.forEach((position, index) => {
    drawPdfCell(page, {
      x: x + timeColWidth + (index * playerColWidth),
      y: headerY,
      width: playerColWidth,
      height: headerHeight,
      text: String(position),
      font,
      fontSize: 10.5,
      fillColor: pdfColors.headerFill,
      textColor: pdfColors.bodyText,
      borderColor: pdfColors.border,
    });
  });

  const rows = fullLineups
    ? getFullLineupRows(lineups[quarter], minuteLabels)
    : minuteLabels.map((minute, index) => ({ minute, index, length: 1 }));
  for (const row of rows) {
    const height = row.length * rowHeight;
    const rowY = headerY - row.index * rowHeight - height;
    drawPdfCell(page, {
      x,
      y: rowY,
      width: timeColWidth,
      height,
      textRowHeight: rowHeight,
      text: fullLineups ? row.time : String(row.minute),
      font,
      fontSize: 10.5,
      fillColor: pdfColors.white,
      textColor: pdfColors.bodyText,
      borderColor: pdfColors.border,
    });

    POSITION_COLUMNS.forEach((_, index) => {
      const cellState = fullLineups ? null : getExportQuarterCellState(lineups, quarter, row.index, index, hideNamesOnDuplicateRows, minuteLabels);
      const display = fullLineups ? { text: row.players[index], fillColor: pdfColors.white } : getExportCellDisplay(cellState, pdfColors);
      const textLines = getPdfPlayerNameLines(font, display.text);
      const fittedSize = getFittedPdfPlayerNameFontSize(font, textLines, playerColWidth);
      const heightLimit = textLines.length > 1 ? (rowHeight - 4) / 2.1 : nameSize;
      drawPdfCell(page, {
        x: x + timeColWidth + index * playerColWidth,
        y: rowY,
        width: playerColWidth,
        height,
        textRowHeight: rowHeight,
        text: display.text,
        font,
        textLines,
        fontSize: Math.min(nameSize, fittedSize, heightLimit),
        fillColor: display.fillColor,
        textColor: pdfColors.bodyText,
        borderColor: pdfColors.border,
        drawTopBorder: !cellState?.hideName,
        drawBottomBorder: !cellState?.continuesNextMinute,
        drawSideBorders: !fullLineups,
      });
    });
  }

  if (fullLineups) {
    page.drawLine({
      start: { x: x + width, y: headerY },
      end: { x: x + width, y: headerY - rowHeight * minuteLabels.length },
      thickness: 1,
      color: pdfColors.border,
    });
  }

  return titleHeight + headerHeight + (rowHeight * minuteLabels.length);
}

function drawRotationsPdfColumn(page, { lineups, font, side, quarters, hideNamesOnDuplicateRows, pdfColors, minuteLabels = DEFAULT_MINUTES, fullLineups = false }) {
  const pageWidth = page.getWidth();
  const pageHeight = page.getHeight();
  const columnWidth = 4.05 * 72;
  const columnX = side === "left" ? (0.1 * 72) : (pageWidth - (0.1 * 72) - columnWidth);
  const foldY = pageHeight / 2;
  const quarterTableHeight = (
    pageHeight
    - (PDF_QUARTER_OUTER_MARGIN * 2)
    - PDF_QUARTER_CENTER_GAP
  ) / 2;
  const quarterRowHeight = (
    quarterTableHeight
    - PDF_QUARTER_TITLE_HEIGHT
    - PDF_QUARTER_HEADER_HEIGHT
  ) / minuteLabels.length;
  const upperQuarterTop = pageHeight - PDF_QUARTER_OUTER_MARGIN;
  const lowerQuarterTop = foldY - (PDF_QUARTER_CENTER_GAP / 2);
  const quarterPlayerColWidth = (columnWidth - PDF_QUARTER_TIME_COL_WIDTH) / POSITION_COLUMNS.length;
  const playerFontSize = getFittedPdfPlayerNameFontSize(
    font,
    getExportPlayerNames(lineups).filter((name) => splitLineupCell(name).length === 1),
    quarterPlayerColWidth
  );

  drawPdfQuarterTable(
    page,
    font,
    columnX,
    upperQuarterTop,
    columnWidth,
    quarters[0],
    lineups,
    hideNamesOnDuplicateRows,
    playerFontSize,
    pdfColors,
    minuteLabels,
    quarterRowHeight,
    fullLineups
  );
  drawPdfQuarterTable(
    page,
    font,
    columnX,
    lowerQuarterTop,
    columnWidth,
    quarters[1],
    lineups,
    hideNamesOnDuplicateRows,
    playerFontSize,
    pdfColors,
    minuteLabels,
    quarterRowHeight,
    fullLineups
  );
}

function buildRotationsPdfHtml({
  headerLine,
  depthChart,
  lineups,
  logoUrl,
  fontUrl,
  hideNamesOnDuplicateRows = false,
  playerFontSize = PDF_BASE_QUARTER_NAME_FONT_SIZE,
  minuteLabels = DEFAULT_MINUTES,
}) {
  const quarterPlayerColWidthPercent = ((100 - ((PDF_QUARTER_TIME_COL_WIDTH / (4.05 * 72)) * 100)) / POSITION_COLUMNS.length);
  const pageMarkup = (quarters, side) => `
    <section class="pdf-page ${side}">
      <div class="pdf-header">${escapeHtml(headerLine)}</div>
      <div class="pdf-column">
        <div class="pdf-sections">
        ${renderExportDepthChart(depthChart)}
        ${quarters.map((quarter) => renderExportQuarterTable(quarter, lineups, hideNamesOnDuplicateRows, minuteLabels)).join("")}
        </div>
        <div class="pdf-logo-wrap">
          <img class="pdf-logo" src="${escapeHtml(logoUrl)}" alt="Washington Wizards" />
        </div>
      </div>
    </section>
  `;

  return `
    <!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>Rotations PDF Export</title>
        <style>
          @page {
            size: 8.5in 11in;
            margin: 0;
          }

          @font-face {
            font-family: "DIN Export";
            src: url("${escapeHtml(fontUrl)}") format("truetype");
          }

          * {
            box-sizing: border-box;
          }

          html, body {
            margin: 0;
            padding: 0;
            background: #ffffff;
            color: #111111;
            font-family: "DIN Export", "DIN", sans-serif;
          }

          body {
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }

          .pdf-page {
            position: relative;
            width: 8.5in;
            height: 11in;
            page-break-after: always;
            overflow: hidden;
          }

          .pdf-page:last-child {
            page-break-after: auto;
          }

          .pdf-column {
            position: absolute;
            top: 0.72in;
            bottom: 0.3in;
            width: 4.12in;
          }

          .pdf-page.left .pdf-column {
            left: 0.1in;
          }

          .pdf-page.right .pdf-column {
            right: 0.1in;
          }

          .pdf-header {
            position: absolute;
            top: 0.28in;
            width: 4.12in;
            font-size: 24px;
            font-weight: 700;
            text-align: center;
          }

          .pdf-page.left .pdf-header {
            left: 0.1in;
          }

          .pdf-page.right .pdf-header {
            right: 0.1in;
          }

          .pdf-sections {
            padding-bottom: 0.95in;
          }

          .export-section {
            margin-bottom: 0.12in;
          }

          .export-section-title {
            background: #000000;
            color: #ffffff;
            font-size: 16px;
            font-weight: 700;
            text-align: left;
            padding: 6px 8px;
          }

          .export-table {
            width: 100%;
            border-collapse: collapse;
            table-layout: fixed;
          }

          .export-quarter-time-col {
            width: ${(PDF_QUARTER_TIME_COL_WIDTH / (4.05 * 72)) * 100}%;
          }

          .export-quarter-player-col {
            width: ${quarterPlayerColWidthPercent}%;
          }

          .export-table th,
          .export-table td {
            border: 1px solid #8c8c8c;
            text-align: center;
            vertical-align: middle;
            padding: 4px 3px;
            height: 24px;
            font-size: 12px;
          }

          .export-table thead th {
            background: #efefef;
            color: #111111;
            font-weight: 700;
          }

          .export-player-cell {
            font-size: ${playerFontSize}px;
          }
          .export-table td.export-stint-continuation {
            border-top-style: hidden;
          }

          .export-duplicate {
            background: #fff2cc;
            color: #111111;
          }

          .export-sub-in {
            background: #d9ead3;
            color: #111111;
          }

          .export-sub-out {
            background: #f4cccc;
            color: #111111;
          }

          .export-player-out {
            color: #c8102e;
            font-weight: 700;
            text-decoration: line-through;
          }

          .pdf-logo-wrap {
            position: absolute;
            left: 0;
            right: 0;
            bottom: 0.22in;
            display: flex;
            justify-content: center;
          }

          .pdf-logo {
            width: 0.62in;
            height: 0.62in;
            object-fit: contain;
          }
        </style>
      </head>
      <body>
        ${pageMarkup([1, 2], "left")}
        ${pageMarkup([3, 4], "right")}
      </body>
    </html>
  `;
}

export default function Rotations({ standalone = false }) {
  return standalone ? <GraphicsRotations /> : <RotationsEditor />;
}

function useOwnedRotationRecords(vaultUserId, remote, enabled = true) {
  return useQuery({
    queryKey: ["standalone-rotations-owned-records", vaultUserId],
    queryFn: async () => {
      if (remote) {
        try {
          return await listSavedToolRecordsRemote(vaultUserId, ROTATIONS_VAULT_VERSION_LIST_OPTIONS);
        } catch (error) {
          console.error("Failed to load saved rotations from My Vault.", error);
        }
      }
      return listSavedToolRecords(vaultUserId, ROTATIONS_VAULT_VERSION_LIST_OPTIONS);
    },
    enabled: Boolean(enabled && vaultUserId),
    staleTime: ROTATIONS_REMOTE_REFERENCE_STALE_TIME_MS,
    refetchOnWindowFocus: true,
  });
}

function GraphicsRotations() {
  const [params, setParams] = useSearchParams();
  const { accountsEnabled, user } = useAuth();
  const selectedGameId = params.get("rotationsGame") || "";
  const recordId = selectedGameId ? "" : params.get("rotation") || "";
  const newCustomId = selectedGameId || recordId ? "" : params.get("rotationCustom") || "";
  const custom = Boolean(recordId || newCustomId);
  const pendingSave = useRef(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const [customTitles] = useState(() => new Map());
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);
  const { data: games = [], isPending, isError } = useQuery({
    queryKey: ["rotations-wizards-fixtures"],
    queryFn: () => fetchTeamSeasonFixtures("1610612764"),
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: false,
  });
  const { data: ownedRecords = [], isPending: ownedPending } = useOwnedRotationRecords(user?.id, accountsEnabled);
  const today = formatDateInputInTimeZone(new Date(now));
  const yesterday = formatDateInputInTimeZone(new Date(now - 24 * 60 * 60_000));
  const washington = TEAM_ROTATIONS_CONFIG.washington;
  const isWizards = (game) => washington.matches(game.awayTeam) || washington.matches(game.homeTeam);
  const scoreboard = useGamesByDate(today, { retry: false, refetchInterval: 30_000 });
  const previousScoreboard = useGamesByDate(yesterday, {
    enabled: games.some((game) => game.gameDate === yesterday && isWizards(game)
      && now - Date.parse(game.gameTimeUTC) < 8 * 60 * 60_000),
    retry: false,
    refetchInterval: 30_000,
  });
  const byId = new Map(games.filter(isWizards).map((game) => [game.gameId, game]));
  for (const game of [...(previousScoreboard.data || []), ...(scoreboard.data || [])].filter(isWizards)) {
    byId.set(game.gameId, { ...byId.get(game.gameId), ...game });
  }
  const options = [...byId.values()].sort((left, right) => (
    String(left.gameDate).localeCompare(String(right.gameDate)) || String(left.gameTimeUTC).localeCompare(String(right.gameTimeUTC))
  )).flatMap((game) => {
    const away = washington.matches(game.awayTeam);
    const opponent = away ? game.homeTeam : game.awayTeam;
    if (!Number(opponent?.teamId)) return [];
    return [{
      id: game.gameId,
      date: game.gameDate,
      status: Number(game.gameStatus),
      statusText: String(game.gameStatusText || ""),
      tip: Date.parse(game.gameTimeUTC),
      label: `${formatGameDateLabel(game.gameDate)} · ${away ? "@" : "VS"} ${opponent.teamTricode || opponent.teamName}`,
    }];
  });
  const awaitingSchedule = isPending || scoreboard.isLoading || previousScoreboard.isLoading;
  const available = (option) => !/cancel|postpon|suspend/i.test(option.statusText);
  const nextGame = options.find((option) => option.status === 2 && option.date >= yesterday && available(option))
    || options.find((option) => option.status === 1 && option.date >= today && available(option)
      && (!Number.isFinite(option.tip) || option.tip >= now - 4 * 60 * 60_000));
  const fallbackGameId = awaitingSchedule ? "" : nextGame?.id || "";
  const [automaticGameId, setAutomaticGameId] = useState("");
  useEffect(() => {
    if (selectedGameId || custom || awaitingSchedule || fallbackGameId === automaticGameId) return undefined;
    let active = true;
    Promise.resolve(pendingSave.current?.()).then(() => {
      if (active) {
        setAutomaticGameId(fallbackGameId);
        setSwitchError("");
      }
    }).catch((error) => {
      if (active) setSwitchError(error?.message || "Unable to sync rotations state.");
    });
    return () => { active = false; };
  }, [automaticGameId, awaitingSchedule, custom, fallbackGameId, selectedGameId]);
  const gameId = selectedGameId || (!custom ? automaticGameId : "");
  const gameDate = options.find(({ id }) => id === gameId)?.date || params.get("d") || "";
  const selectChart = async ({ game = "", record = "", newCustom = "" }) => {
    if (switching) return;
    setSwitching(true);
    setSwitchError("");
    try {
      await pendingSave.current?.();
      const next = new URLSearchParams(params);
      for (const key of ["rotationsGame", "rotation", "rotationCustom", "d"]) next.delete(key);
      if (game) next.set("rotationsGame", game);
      if (record) next.set("rotation", record);
      if (newCustom) next.set("rotationCustom", newCustom);
      const date = options.find(({ id }) => id === game)?.date;
      if (date) next.set("d", date);
      setParams(next);
    } catch (error) {
      setSwitchError(error?.message || "Unable to sync rotations state.");
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div className={`${styles.page} ${styles.graphicsShell}`}>
      <div className={styles.chartSelectors}>
        <label className={styles.gamePicker}>
          Select Game
          <select value={gameId} disabled={switching} onChange={(event) => void selectChart({ game: event.target.value })}>
            <option value="" disabled>{awaitingSchedule ? "Loading Wizards schedule…" : "Choose a Wizards game"}</option>
            {gameId && !options.some(({ id }) => id === gameId) && <option value={gameId}>Selected game</option>}
            {options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <button className={styles.secondaryButton} type="button" disabled={switching}
          onClick={() => void selectChart({ newCustom: crypto.randomUUID() })}>Build Custom</button>
        <label className={styles.gamePicker}>
          Custom
          <select value={recordId} disabled={switching || !user?.id} onChange={(event) => void selectChart({ record: event.target.value })}>
            <option value="" disabled>{!user?.id ? "Sign in to view your charts" : ownedPending ? "Loading your charts…" : "Choose a saved custom chart"}</option>
            {recordId && !ownedRecords.some(({ id }) => id === recordId) && <option value={recordId}>Selected custom chart</option>}
            {ownedRecords.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select>
        </label>
      </div>
      {switchError && <div className={styles.stateMessage} role="status">Sync issue: {switchError}</div>}
      {gameId || custom ? (
        <RotationsEditor key={gameId || recordId || newCustomId} standalone={custom} linkedGameId={gameId}
          linkedGameDate={gameDate} inGraphics customTitles={customTitles} sharedPendingSave={pendingSave} />
      ) : (
        <div className={styles.stateMessage} role="status">{awaitingSchedule ? "Loading rotation chart…" :
          isError ? "Wizards schedule unavailable." : "Select a game or build a custom chart."}</div>
      )}
    </div>
  );
}

function RotationsEditor({ standalone = false, linkedGameId, linkedGameDate, inGraphics, customTitles, sharedPendingSave }) {
  const versionLabelId = useId();
  const { accountsEnabled, user } = useAuth();
  const queryClient = useQueryClient();
  const { gameId: routeGameId } = useParams();
  const gameId = linkedGameId || routeGameId;
  const [params, setParams] = useSearchParams();
  const dateParam = linkedGameDate || params.get("d");
  const rotationParam = String(params.get("rotation") || "").trim();
  const customDraftKey = rotationParam || params.get("rotationCustom") || "draft";
  const effectiveGameId = standalone ? `${STANDALONE_ROTATIONS_GAME_ID}:${customDraftKey}` : gameId;
  const vaultUserId = user?.id || (!accountsEnabled ? "guest" : "");
  const backUrl = standalone ? "/graphics?graphic=rotations" : (dateParam ? `/g/${gameId}?d=${dateParam}` : `/g/${gameId}`);

  const [players, setPlayers] = useState(createDefaultPlayers());
  const [playerNameDrafts, setPlayerNameDrafts] = useState(() => buildPlayerNameDrafts(createDefaultPlayers()));
  const [savedLineups, setSavedLineups] = useState([]);
  const [depthTemplate, setDepthTemplate] = useState(createDefaultDepthChart());
  const [gameState, setGameState] = useState(createDefaultGameState());
  const [playersOpen, setPlayersOpen] = useState(false);
  const [editingPlayerId, setEditingPlayerId] = useState(null);
  const [playerDrafts, setPlayerDrafts] = useState({});
  const [newPlayerDraft, setNewPlayerDraft] = useState({ name: "", display: "", personId: "" });
  const [playersHydrated, setPlayersHydrated] = useState(false);
  const [savedLineupsHydrated, setSavedLineupsHydrated] = useState(false);
  const [depthTemplateHydrated, setDepthTemplateHydrated] = useState(false);
  const [gameHydrated, setGameHydrated] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [confirmResetTarget, setConfirmResetTarget] = useState(null);
  const [copyMinutesTarget, setCopyMinutesTarget] = useState(null);
  const [multipleTarget, setMultipleTarget] = useState(null);
  const [optionsOpen, setOptionsOpen] = useState(true);
  const [createVersionOpen, setCreateVersionOpen] = useState(false);
  const [createVersionName, setCreateVersionName] = useState("");
  const [createVersionPublic, setCreateVersionPublic] = useState(false);
  const [deleteVersionTarget, setDeleteVersionTarget] = useState(null);
  const [savedLineupMenu, setSavedLineupMenu] = useState(null);
  const [createSavedLineupTarget, setCreateSavedLineupTarget] = useState(null);
  const [savedLineupName, setSavedLineupName] = useState("");
  const [deleteSavedLineupTarget, setDeleteSavedLineupTarget] = useState(null);
  const [depthCellConfirmTarget, setDepthCellConfirmTarget] = useState(null);
  const [isDepthCellPressActive, setIsDepthCellPressActive] = useState(false);
  const [isTouchFillActive, setIsTouchFillActive] = useState(false);
  const [undoDepth, setUndoDepth] = useState(0);
  const [syncError, setSyncError] = useState("");
  const [standaloneOpponentLine, setStandaloneOpponentLine] = useState(() => customTitles?.get(customDraftKey) ?? "VS OPPONENT");
  const [standaloneRecordId, setStandaloneRecordId] = useState("");
  const [vaultStatus, setVaultStatus] = useState("");
  const [vaultSaving, setVaultSaving] = useState(false);
  const [sectionPreferences, toggleSectionPreference, sectionPreferenceError] = useRotationSectionPreferences();
  const [showActualLineups, setShowActualLineups] = useState(false);
  const [showSubPatterns, setShowSubPatterns] = useState(false);
  const [quarterCollapsed, setCollapsed] = useState({
    restrictions: false,
    depth: false,
    q1: false,
    q2: false,
    q3: false,
    q4: false,
  });

  const collapsed = { ...quarterCollapsed, ...sectionPreferences };

  const playersUpdatedAtRef = useRef(0);
  const savedLineupsUpdatedAtRef = useRef(0);
  const editingPlayerNameIdRef = useRef(null);
  const depthTemplateUpdatedAtRef = useRef(0);
  const depthTemplateSourceGameIdRef = useRef("");
  const gameUpdatedAtRef = useRef(0);
  const playersStateKeyRef = useRef(playersStateKey(createDefaultPlayers()));
  const savedLineupsStateKeyRef = useRef(savedLineupsStateKey([]));
  const depthTemplateStateKeyRef = useRef(depthChartStateKey(createDefaultDepthChart()));
  const gameStateKeyRef = useRef(gameStateKey(createDefaultGameState()));
  const standaloneRecordStateKeyRef = useRef("");
  const standaloneRecordRevisionRef = useRef(0);
  const standaloneRecordCreatedAtRef = useRef("");
  const standaloneVaultSaveRunRef = useRef(0);
  const standaloneVaultSaveQueueRef = useRef(createSerialTaskQueue());
  const skipPlayersSaveRef = useRef(false);
  const skipSavedLineupsSaveRef = useRef(false);
  const skipDepthTemplateSaveRef = useRef(false);
  const skipGameSaveRef = useRef(false);
  const lineupHistoryRef = useRef([]);
  const localPendingSave = useRef(null);
  const pendingGameSaveRef = sharedPendingSave || localPendingSave;
  const editorMounted = useRef(false);
  useEffect(() => {
    editorMounted.current = true;
    return () => { editorMounted.current = false; };
  }, []);
  const savedLineupMenuRef = useRef(null);
  const savedLineupPressRef = useRef({
    timerId: null,
    pointerId: null,
    pointerType: "",
    startX: 0,
    startY: 0,
    target: null,
  });
  const depthCellPressRef = useRef({
    timerId: null,
    releaseTimerId: null,
    startX: 0,
    startY: 0,
    rowIndex: -1,
    columnIndex: -1,
    value: "",
  });
  const dragFillRef = useRef(null);
  const dragFillFeedbackTimerRef = useRef(null);
  const [dragFillPreview, setDragFillPreview] = useState(null);
  const touchFillRef = useRef({
    timerId: null,
    startTouchX: 0,
    startTouchY: 0,
    active: false,
    quarter: null,
    value: "",
    originMinuteIndex: -1,
    originPositionIndex: -1,
    endMinuteIndex: -1,
    endPositionIndex: -1,
  });
  const [touchPreview, setTouchPreview] = useState(null);

  const { data: fetchedGame, isLoading, error } = useGame(gameId, {
    dateStr: dateParam,
    enabled: !standalone && Boolean(gameId),
    refetchInterval: query => Number(query.state.data?.gameStatus) === 3 ? false : 30_000,
  });
  const game = standalone ? STANDALONE_ROTATIONS_GAME : fetchedGame;
  const periodMinuteCount = getRotationPeriodMinuteCount(game);
  const minuteLabels = useMemo(() => buildMinuteLabels(periodMinuteCount), [periodMinuteCount]);
  const totalPerQuarter = getTotalPerQuarter(minuteLabels);

  const monitoredTeam = useMemo(
    () => (standalone ? TEAM_ROTATIONS_CONFIG.washington : getRotationsScopeForGame(game)),
    [game, standalone]
  );
  const monitoredTeamScope = monitoredTeam?.key || null;
  const monitoredAway = Boolean(monitoredTeam?.matches(game?.awayTeam));
  const opponentTeam = monitoredAway ? game?.homeTeam : game?.awayTeam;
  const actualLineupsVisible = !standalone && showActualLineups && Number(game?.gameStatus) >= 2;
  const actualMinutesQuery = useMinutes(gameId, { enabled: actualLineupsVisible,
    refetchInterval: Number(game?.gameStatus) === 2 && actualLineupsVisible ? 15_000 : false });
  const actualLineupData = useMemo(() => ({ minutes: actualMinutesQuery.data, loading: actualMinutesQuery.isPending,
    error: actualMinutesQuery.isError, teamId: (monitoredAway ? game?.awayTeam : game?.homeTeam)?.teamId }),
    [actualMinutesQuery.data, actualMinutesQuery.isPending, actualMinutesQuery.isError, monitoredAway, game?.awayTeam, game?.homeTeam]);
  const rotationsAvailable = standalone || Boolean(monitoredTeamScope);
  const trackedApiPlayers = useMemo(
    () => getTeamBoxScorePlayers(game, monitoredTeamScope),
    [game, monitoredTeamScope]
  );
  const rotationsLiveRemotePollingEnabled = !standalone
    && rotationsAvailable
    && Number(game?.gameStatus || 0) === 2;

  const { data: legacyRemotePlayers, isFetched: legacyRemotePlayersFetched, error: legacyRemotePlayersError } = useQuery({
    queryKey: ["rotations-players-legacy-remote", monitoredTeamScope],
    queryFn: () => fetchLegacyRemotePlayers(monitoredTeamScope),
    enabled: Boolean(supabase && monitoredTeamScope),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const { data: remotePregamePlayers, isFetched: remotePregamePlayersFetched, error: remotePregamePlayersError } = useQuery({
    queryKey: ["pregame-players-remote", monitoredTeamScope],
    queryFn: () => fetchRemotePregamePlayers(monitoredTeamScope),
    enabled: Boolean(supabase && monitoredTeamScope),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const { data: remoteSavedLineups, isFetched: remoteSavedLineupsFetched, error: remoteSavedLineupsError } = useQuery({
    queryKey: ["rotations-saved-lineups-remote", monitoredTeamScope],
    queryFn: () => fetchRemoteSavedLineups(monitoredTeamScope),
    enabled: Boolean(supabase && monitoredTeamScope),
    staleTime: ROTATIONS_REMOTE_REFERENCE_STALE_TIME_MS,
    refetchOnWindowFocus: true,
  });

  const { data: remoteGameState, isFetched: remoteGameFetched, error: remoteGameError } = useQuery({
    queryKey: ["rotations-game-remote", gameId, monitoredTeamScope, periodMinuteCount],
    queryFn: () => fetchRemoteGameState(gameId, monitoredTeamScope, periodMinuteCount),
    enabled: Boolean(!standalone && supabase && gameId && monitoredTeamScope),
    staleTime: rotationsLiveRemotePollingEnabled ? ROTATIONS_LIVE_REMOTE_POLL_INTERVAL_MS : ROTATIONS_REMOTE_REFERENCE_STALE_TIME_MS,
    refetchOnMount: "always",
    refetchInterval: () => (rotationsLiveRemotePollingEnabled ? ROTATIONS_LIVE_REMOTE_POLL_INTERVAL_MS : false),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });

  const { data: remoteDepthTemplate, isFetched: remoteDepthFetched, error: remoteDepthError } = useQuery({
    queryKey: ["rotations-depth-template-remote", monitoredTeamScope],
    queryFn: () => fetchRemoteDepthTemplate(monitoredTeamScope),
    enabled: Boolean(supabase && monitoredTeamScope),
    staleTime: ROTATIONS_TEMPLATE_REMOTE_STALE_TIME_MS,
    refetchOnWindowFocus: true,
  });

  const { data: ownedRotationRecords = [] } = useOwnedRotationRecords(vaultUserId, accountsEnabled && Boolean(user?.id), standalone);

  const { data: publicRotationVersions = [], error: publicVersionsError } = useQuery({
    queryKey: ["standalone-rotations-public-versions", monitoredTeamScope, periodMinuteCount],
    queryFn: () => fetchRemotePublicRotationVersions(monitoredTeamScope, periodMinuteCount),
    enabled: Boolean(standalone && supabase && monitoredTeamScope),
    staleTime: ROTATIONS_PUBLIC_VERSIONS_STALE_TIME_MS,
    refetchOnWindowFocus: true,
  });

  const activeVersion = useMemo(
    () => getVersionById(gameState, gameState.activeVersionId, monitoredTeamScope || "washington", periodMinuteCount),
    [gameState, monitoredTeamScope, periodMinuteCount]
  );
  const activeVersionId = activeVersion.id;
  const depthChart = activeVersion.depthChart;
  const lineups = activeVersion.lineups;
  const remoteReadError = legacyRemotePlayersError
    || remotePregamePlayersError
    || remoteSavedLineupsError
    || remoteGameError
    || remoteDepthError
    || publicVersionsError;
  const visibleSyncError = syncError || (remoteReadError
    ? `Unable to load shared rotations data: ${remoteReadError.message || "Supabase request failed."}`
    : "");
  const inheritDepthTemplate = activeVersion.inheritDepthTemplate;
  const versionDisplayOptions = normalizeVersionOptions(activeVersion.options);

  const shouldInheritFutureTemplate = (state) => {
    const sourceGameId = Number(depthTemplateSourceGameIdRef.current || 0);
    const currentGameNumeric = Number(effectiveGameId || 0);
    if (!sourceGameId || !currentGameNumeric || currentGameNumeric <= sourceGameId) return false;
    return Boolean(getVersionById(state, FINAL_VERSION_ID, monitoredTeamScope || "washington", periodMinuteCount)?.inheritDepthTemplate);
  };

  const applyInheritedTemplate = (state) => {
    if (!shouldInheritFutureTemplate(state)) return state;
    const nextDepthChart = normalizeDepthChart(depthTemplate, monitoredTeamScope || "washington");
    const currentFinalVersion = getVersionById(state, FINAL_VERSION_ID, monitoredTeamScope || "washington", periodMinuteCount);
    if (depthChartStateKey(currentFinalVersion.depthChart) === depthChartStateKey(nextDepthChart)) return state;
    return {
      ...state,
      versions: state.versions.map((version) => (
        version.id !== FINAL_VERSION_ID
          ? version
          : { ...version, depthChart: nextDepthChart }
      )),
    };
  };

  useEffect(() => {
    setPlayersHydrated(false);
    setSavedLineupsHydrated(false);
    setDepthTemplateHydrated(false);
    setGameHydrated(false);
    playersUpdatedAtRef.current = 0;
    savedLineupsUpdatedAtRef.current = 0;
    depthTemplateUpdatedAtRef.current = 0;
    depthTemplateSourceGameIdRef.current = "";
    gameUpdatedAtRef.current = 0;
    skipPlayersSaveRef.current = false;
    skipSavedLineupsSaveRef.current = false;
    skipDepthTemplateSaveRef.current = false;
    skipGameSaveRef.current = false;
    lineupHistoryRef.current = [];
    setUndoDepth(0);
    setSavedLineupMenu(null);
    setCreateSavedLineupTarget(null);
    setSavedLineupName("");
    setDeleteSavedLineupTarget(null);
    setDepthCellConfirmTarget(null);
    setPlayersOpen(false);
    setEditingPlayerId(null);
    setPlayerDrafts({});
    setNewPlayerDraft({ name: "", display: "", personId: "" });
    setCreateVersionOpen(false);
    setMultipleTarget(null);
    setCreateVersionPublic(false);
    setDeleteVersionTarget(null);
  }, [effectiveGameId, monitoredTeamScope]);

  useEffect(() => {
    if (!savedLineupMenu) return undefined;
    const handlePointerDown = (event) => {
      if (savedLineupMenuRef.current?.contains(event.target)) return;
      setSavedLineupMenu(null);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, [savedLineupMenu]);

  useEffect(() => {
    if (!standalone) return undefined;
    let cancelled = false;

    async function loadStandaloneRecord() {
      if (!rotationParam || !vaultUserId) {
        setStandaloneRecordId("");
        standaloneRecordStateKeyRef.current = "";
        standaloneRecordRevisionRef.current = 0;
        standaloneRecordCreatedAtRef.current = "";
        setVaultStatus("");
        return;
      }

      let savedRecord = null;
      const localSavedRecord = getSavedToolRecord(vaultUserId, rotationParam);
      let remoteSavedRecord = null;
      try {
        remoteSavedRecord = accountsEnabled && user?.id
          ? await getSavedToolRecordRemote(user.id, rotationParam)
          : null;
        savedRecord = chooseNewestToolRecord(remoteSavedRecord, localSavedRecord);
      } catch (loadError) {
        console.error("Failed to load rotations from My Vault.", loadError);
        savedRecord = localSavedRecord;
      }

      if (cancelled) return;
      if (!savedRecord?.payload || savedRecord.type !== TOOL_RECORD_TYPES.ROTATIONS_TOOL) {
        setStandaloneRecordId("");
        standaloneRecordStateKeyRef.current = "";
        standaloneRecordRevisionRef.current = 0;
        standaloneRecordCreatedAtRef.current = "";
        setVaultStatus("Unable to load that Rotations draft.");
        return;
      }

      const teamScope = String(savedRecord.payload.teamScope || monitoredTeamScope || "washington");
      const savedPeriodMinutes = Number(savedRecord.payload.periodMinutes || periodMinuteCount);
      const nextPlayers = normalizePlayers(savedRecord.payload.players, teamScope);
      const nextSavedLineups = normalizeSavedLineups(savedRecord.payload.savedLineups);
      const nextDepthTemplate = normalizeDepthChart(savedRecord.payload.depthTemplate, teamScope);
      const savedGameState = normalizeGameState(savedRecord.payload.gameState, teamScope, savedPeriodMinutes);
      const localGamePayload = loadGamePayload(`${STANDALONE_ROTATIONS_GAME_ID}:${rotationParam}`);
      const useLocalGameState = Boolean(
        localGamePayload?.state
          && Number(localGamePayload.updatedAt || 0) > timestampMs(savedRecord.updatedAt)
      );
      const nextGameState = useLocalGameState
        ? normalizeGameState(localGamePayload.state, teamScope, savedPeriodMinutes)
        : savedGameState;
      const savedPayloadKey = rotationsVaultPayloadKey({
        opponentLine: savedRecord.payload.opponentLine,
        teamScope,
        periodMinutes: savedPeriodMinutes,
        players: nextPlayers,
        savedLineups: nextSavedLineups,
        depthTemplate: nextDepthTemplate,
        gameState: savedGameState,
      });
      const loadedPayloadKey = rotationsVaultPayloadKey({
        opponentLine: savedRecord.payload.opponentLine,
        teamScope,
        periodMinutes: savedPeriodMinutes,
        players: nextPlayers,
        savedLineups: nextSavedLineups,
        depthTemplate: nextDepthTemplate,
        gameState: nextGameState,
      });

      setStandaloneRecordId(savedRecord.id);
      setStandaloneOpponentLine(customTitles?.get(rotationParam) ?? (String(savedRecord.payload.opponentLine || "VS OPPONENT").trim() || "VS OPPONENT"));
      setPlayers(nextPlayers);
      setSavedLineups(nextSavedLineups);
      setDepthTemplate(nextDepthTemplate);
      setGameState(nextGameState);
      playersUpdatedAtRef.current = Date.now();
      savedLineupsUpdatedAtRef.current = Date.now();
      depthTemplateUpdatedAtRef.current = Date.now();
      gameUpdatedAtRef.current = Date.now();
      playersStateKeyRef.current = playersStateKey(nextPlayers);
      savedLineupsStateKeyRef.current = savedLineupsStateKey(nextSavedLineups);
      depthTemplateStateKeyRef.current = depthChartStateKey(nextDepthTemplate);
      gameStateKeyRef.current = gameStateKey(nextGameState);
      standaloneRecordStateKeyRef.current = useLocalGameState ? savedPayloadKey : loadedPayloadKey;
      standaloneRecordRevisionRef.current = Math.max(
        Number(savedRecord.revision || 0),
        Number(remoteSavedRecord?.revision || 0),
        Number(localSavedRecord?.revision || 0)
      );
      standaloneRecordCreatedAtRef.current = savedRecord.createdAt || localSavedRecord?.createdAt || remoteSavedRecord?.createdAt || "";
      skipPlayersSaveRef.current = true;
      skipSavedLineupsSaveRef.current = true;
      skipDepthTemplateSaveRef.current = true;
      skipGameSaveRef.current = true;
      setPlayersHydrated(true);
      setSavedLineupsHydrated(true);
      setDepthTemplateHydrated(true);
      setGameHydrated(true);
      setVaultStatus(useLocalGameState ? "Loaded local unsynced Rotations changes." : `Loaded ${savedRecord.title || "Rotations draft"}.`);
    }

    loadStandaloneRecord();
    return () => {
      cancelled = true;
    };
  }, [
    customTitles,
    accountsEnabled,
    monitoredTeamScope,
    periodMinuteCount,
    rotationParam,
    standalone,
    user?.id,
    vaultUserId,
  ]);

  useEffect(() => {
    if (!effectiveGameId || typeof window === "undefined") return;
    const raw = readLocalStorage(sectionStateStorageKey(effectiveGameId));
    const parsed = safeParseJson(raw, null);
    if (!parsed || typeof parsed !== "object") return;
    setCollapsed((current) => ({
      ...current,
      q1: Boolean(parsed.q1),
      q2: Boolean(parsed.q2),
      q3: Boolean(parsed.q3),
      q4: Boolean(parsed.q4),
    }));
  }, [effectiveGameId]);

  useEffect(() => {
    if (!effectiveGameId || typeof window === "undefined") return;
    writeLocalStorage(sectionStateStorageKey(effectiveGameId), JSON.stringify(quarterCollapsed));
  }, [quarterCollapsed, effectiveGameId]);

  useEffect(() => {
    if (playersHydrated) return;
    if (standalone && rotationParam) return;
    if (!monitoredTeamScope) return;
    if (supabase && (!remotePregamePlayersFetched || !legacyRemotePlayersFetched)) return;

    const localSharedPayload = loadPregamePlayersPayload(monitoredTeamScope);
    const sharedPayload = resolveSharedPregamePlayersPayload(localSharedPayload, remotePregamePlayers);
    const remoteSharedUpdatedAt = Number(remotePregamePlayers?.updatedAt || 0);
    const localSharedUpdatedAt = Number(localSharedPayload?.updatedAt || 0);
    const sharedRoster = sharedPayload.players;

    const localLegacyPayload = loadLegacyPlayersPayload(monitoredTeamScope);
    const localLegacyUpdatedAt = Number(localLegacyPayload?.updatedAt || 0);
    const remoteLegacyUpdatedAt = Number(legacyRemotePlayers?.updatedAt || 0);
    const legacyPlayers = remoteLegacyUpdatedAt >= localLegacyUpdatedAt
      ? (legacyRemotePlayers?.players || [])
      : (localLegacyPayload?.players || []);

    const fallbackPlayers = legacyPlayers.length ? legacyPlayers : createDefaultPlayers(monitoredTeamScope);
    const nextPlayers = sharedRoster.length
      ? mergePlayersWithPregameRoster(fallbackPlayers, sharedRoster, monitoredTeamScope)
      : normalizePlayers(fallbackPlayers, monitoredTeamScope);
    const nextUpdatedAt = Math.max(
      remoteSharedUpdatedAt,
      localSharedUpdatedAt,
      remoteLegacyUpdatedAt,
      localLegacyUpdatedAt,
      Date.now()
    );
    setPlayers(nextPlayers);
    playersUpdatedAtRef.current = nextUpdatedAt;
    playersStateKeyRef.current = playersStateKey(nextPlayers);
    skipPlayersSaveRef.current = true;

    setPlayersHydrated(true);
  }, [
    playersHydrated,
    monitoredTeamScope,
    remotePregamePlayers,
    remotePregamePlayersFetched,
    legacyRemotePlayers,
    legacyRemotePlayersFetched,
    rotationParam,
    standalone,
  ]);

  useEffect(() => {
    if (!playersHydrated || !monitoredTeamScope) return;
    if (supabase && !remotePregamePlayersFetched) return;

    const localPregamePayload = loadPregamePlayersPayload(monitoredTeamScope);
    const rosterSource = resolveSharedPregamePlayersPayload(localPregamePayload, remotePregamePlayers).players;
    if (!rosterSource.length) return;

    setPlayers((current) => {
      const next = mergePlayersWithPregameRoster(current, rosterSource, monitoredTeamScope);
      const nextKey = playersStateKey(next);
      if (nextKey === playersStateKeyRef.current) return current;
      playersStateKeyRef.current = nextKey;
      return next;
    });
  }, [playersHydrated, monitoredTeamScope, remotePregamePlayers, remotePregamePlayersFetched]);

  useEffect(() => {
    if (!playersHydrated || !monitoredTeamScope || !trackedApiPlayers.length) return;
    setPlayers((current) => {
      const next = linkPregamePlayersToApiPlayers(current, trackedApiPlayers);
      const nextKey = playersStateKey(next);
      if (nextKey === playersStateKeyRef.current) return current;
      playersStateKeyRef.current = nextKey;
      return next;
    });
  }, [playersHydrated, monitoredTeamScope, trackedApiPlayers]);

  useEffect(() => {
    if (savedLineupsHydrated) return;
    if (standalone && rotationParam) return;
    if (supabase && !remoteSavedLineupsFetched) return;

    if (!monitoredTeamScope) return;
    const localPayload = loadSavedLineupsPayload(monitoredTeamScope);
    const localUpdatedAt = Number(localPayload?.updatedAt || 0);
    const remoteUpdatedAt = Number(remoteSavedLineups?.updatedAt || 0);
    if (remoteSavedLineups?.lineups && remoteUpdatedAt >= localUpdatedAt) {
      setSavedLineups(remoteSavedLineups.lineups);
      savedLineupsUpdatedAtRef.current = remoteUpdatedAt;
      savedLineupsStateKeyRef.current = savedLineupsStateKey(remoteSavedLineups.lineups);
      skipSavedLineupsSaveRef.current = true;
    } else if (localPayload?.lineups) {
      setSavedLineups(localPayload.lineups);
      savedLineupsUpdatedAtRef.current = localUpdatedAt;
      savedLineupsStateKeyRef.current = savedLineupsStateKey(localPayload.lineups);
      skipSavedLineupsSaveRef.current = true;
    } else {
      setSavedLineups([]);
      savedLineupsUpdatedAtRef.current = Date.now();
      savedLineupsStateKeyRef.current = savedLineupsStateKey([]);
      skipSavedLineupsSaveRef.current = true;
    }

    setSavedLineupsHydrated(true);
  }, [savedLineupsHydrated, remoteSavedLineups, remoteSavedLineupsFetched, monitoredTeamScope, rotationParam, standalone]);

  useEffect(() => {
    if (depthTemplateHydrated) return;
    if (standalone && rotationParam) return;
    if (supabase && !remoteDepthFetched) return;

    if (!monitoredTeamScope) return;
    const localPayload = loadDepthTemplatePayload(monitoredTeamScope);
    const localUpdatedAt = Number(localPayload?.updatedAt || 0);
    const remoteUpdatedAt = Number(remoteDepthTemplate?.updatedAt || 0);
    if (remoteDepthTemplate?.depthChart && remoteUpdatedAt >= localUpdatedAt) {
      setDepthTemplate(remoteDepthTemplate.depthChart);
      depthTemplateUpdatedAtRef.current = remoteUpdatedAt;
      depthTemplateSourceGameIdRef.current = String(remoteDepthTemplate.sourceGameId || "");
      depthTemplateStateKeyRef.current = depthChartStateKey(remoteDepthTemplate.depthChart);
      skipDepthTemplateSaveRef.current = true;
    } else if (localPayload?.depthChart) {
      setDepthTemplate(localPayload.depthChart);
      depthTemplateUpdatedAtRef.current = localUpdatedAt;
      depthTemplateSourceGameIdRef.current = String(localPayload.sourceGameId || "");
      depthTemplateStateKeyRef.current = depthChartStateKey(localPayload.depthChart);
      skipDepthTemplateSaveRef.current = true;
    } else {
      const defaultDepth = createDefaultDepthChart(monitoredTeamScope);
      setDepthTemplate(defaultDepth);
      depthTemplateUpdatedAtRef.current = Date.now();
      depthTemplateStateKeyRef.current = depthChartStateKey(defaultDepth);
      skipDepthTemplateSaveRef.current = true;
    }

    setDepthTemplateHydrated(true);
  }, [depthTemplateHydrated, remoteDepthTemplate, remoteDepthFetched, monitoredTeamScope, rotationParam, standalone]);

  useEffect(() => {
    if (gameHydrated || !effectiveGameId) return;
    if (standalone && rotationParam) return;
    if (!standalone && supabase && !remoteGameFetched) return;
    if (!depthTemplateHydrated) return;

    if (!monitoredTeamScope) return;
    const defaults = createDefaultGameState(monitoredTeamScope, periodMinuteCount);
    defaults.versions[0].depthChart = normalizeDepthChart(depthTemplate, monitoredTeamScope);
    const localPayload = loadGamePayload(effectiveGameId);
    const localUpdatedAt = Number(localPayload?.updatedAt || 0);
    const remoteUpdatedAt = Number(remoteGameState?.updatedAt || 0);
    if (!standalone && remoteGameState?.state && remoteUpdatedAt >= localUpdatedAt) {
      const incomingState = applyInheritedTemplate(normalizeGameState(remoteGameState.state, monitoredTeamScope, periodMinuteCount));
      setGameState(incomingState);
      gameUpdatedAtRef.current = remoteUpdatedAt;
      gameStateKeyRef.current = gameStateKey(incomingState);
      skipGameSaveRef.current = true;
    } else if (localPayload?.state) {
      const incomingState = applyInheritedTemplate(normalizeGameState(localPayload.state, monitoredTeamScope, periodMinuteCount));
      setGameState(incomingState);
      gameUpdatedAtRef.current = localUpdatedAt;
      gameStateKeyRef.current = gameStateKey(incomingState);
      skipGameSaveRef.current = true;
    } else {
      setGameState(defaults);
      gameUpdatedAtRef.current = Date.now();
      gameStateKeyRef.current = gameStateKey(defaults);
      skipGameSaveRef.current = true;
    }

    setGameHydrated(true);
  }, [gameHydrated, effectiveGameId, standalone, remoteGameState, remoteGameFetched, depthTemplateHydrated, depthTemplate, monitoredTeamScope]);

  useEffect(() => {
    if (!gameHydrated || !effectiveGameId || !depthTemplateHydrated || !monitoredTeamScope) return;
    setGameState((current) => {
      const next = applyInheritedTemplate(current);
      return next === current ? current : next;
    });
  }, [gameHydrated, effectiveGameId, depthTemplateHydrated, depthTemplate, monitoredTeamScope]);

  useEffect(() => {
    if (!monitoredTeamScope) return;
    if (!playersHydrated) return;

    if (skipPlayersSaveRef.current) {
      skipPlayersSaveRef.current = false;
      return;
    }
    if (standalone) return;

    const timeoutId = window.setTimeout(() => {
      const updatedAt = Date.now();
      playersUpdatedAtRef.current = updatedAt;
      persistPregamePlayers(monitoredTeamScope, players, updatedAt);
      saveRemotePregamePlayers(monitoredTeamScope, players, updatedAt)
        .then(() => setSyncError(""))
        .catch((saveError) => {
          console.error("Failed to save rotations players", saveError);
          setSyncError(saveError?.message || "Unable to sync roster changes.");
        });
    }, ROTATIONS_REMOTE_SAVE_DEBOUNCE_MS);

    return () => window.clearTimeout(timeoutId);
  }, [players, playersHydrated, monitoredTeamScope, standalone]);

  useEffect(() => {
    playersStateKeyRef.current = playersStateKey(players);
  }, [players]);

  useEffect(() => {
    if (!monitoredTeamScope) return;
    if (!savedLineupsHydrated) return;

    if (skipSavedLineupsSaveRef.current) {
      skipSavedLineupsSaveRef.current = false;
      if (standalone) return;
      persistSavedLineups(monitoredTeamScope, savedLineups, savedLineupsUpdatedAtRef.current || Date.now());
      return;
    }
    if (standalone) return;

    const updatedAt = Date.now();
    savedLineupsUpdatedAtRef.current = updatedAt;
    persistSavedLineups(monitoredTeamScope, savedLineups, updatedAt);

    const timeoutId = window.setTimeout(() => {
      saveRemoteSavedLineups(monitoredTeamScope, savedLineups, updatedAt)
        .then(() => setSyncError(""))
        .catch((saveError) => {
          console.error("Failed to save rotations lineups", saveError);
          setSyncError(saveError?.message || "Unable to sync saved lineups.");
        });
    }, ROTATIONS_REMOTE_SAVE_DEBOUNCE_MS);

    return () => window.clearTimeout(timeoutId);
  }, [savedLineups, savedLineupsHydrated, monitoredTeamScope, standalone]);

  useEffect(() => {
    savedLineupsStateKeyRef.current = savedLineupsStateKey(savedLineups);
  }, [savedLineups]);

  useEffect(() => {
    setPlayerNameDrafts((current) => {
      const next = buildPlayerNameDrafts(players);
      const editingId = editingPlayerNameIdRef.current;
      if (editingId && Object.hasOwn(current, editingId)) {
        next[editingId] = current[editingId];
      }
      return next;
    });
  }, [players]);

  useEffect(() => {
    if (!playersHydrated) return undefined;
    const timeoutId = window.setTimeout(() => {
      setPlayers((current) => {
        let changed = false;
        const next = current.map((player) => {
          const draftValue = playerNameDrafts[player.id];
          const normalizedDraft = draftValue == null ? player.name : normalizePlayerNameInput(draftValue);
          if (normalizedDraft === player.name) return player;
          changed = true;
          return { ...player, name: normalizedDraft };
        });
        return changed ? next : current;
      });
    }, 150);

    return () => window.clearTimeout(timeoutId);
  }, [playerNameDrafts, playersHydrated]);

  useEffect(() => {
    if (!monitoredTeamScope) return;
    if (!depthTemplateHydrated) return;

    if (skipDepthTemplateSaveRef.current) {
      skipDepthTemplateSaveRef.current = false;
      if (standalone) return;
      persistDepthTemplate(
        monitoredTeamScope,
        depthTemplate,
        depthTemplateUpdatedAtRef.current || Date.now(),
        depthTemplateSourceGameIdRef.current
      );
      return;
    }
    if (standalone) return;

    const updatedAt = Date.now();
    depthTemplateUpdatedAtRef.current = updatedAt;
    persistDepthTemplate(monitoredTeamScope, depthTemplate, updatedAt, depthTemplateSourceGameIdRef.current);

    const timeoutId = window.setTimeout(() => {
      saveRemoteDepthTemplate(monitoredTeamScope, depthTemplate, updatedAt, depthTemplateSourceGameIdRef.current)
        .then(() => setSyncError(""))
        .catch((saveError) => {
          console.error("Failed to save rotations depth template", saveError);
          setSyncError(saveError?.message || "Unable to sync depth chart template.");
        });
    }, ROTATIONS_REMOTE_SAVE_DEBOUNCE_MS);

    return () => window.clearTimeout(timeoutId);
  }, [depthTemplate, depthTemplateHydrated, monitoredTeamScope, standalone]);

  useEffect(() => {
    depthTemplateStateKeyRef.current = depthChartStateKey(depthTemplate);
  }, [depthTemplate]);

  useEffect(() => {
    if (!monitoredTeamScope) return;
    if (!gameHydrated || !effectiveGameId) return;

    const state = gameState;
    if (skipGameSaveRef.current) {
      skipGameSaveRef.current = false;
      persistGameState(effectiveGameId, state, gameUpdatedAtRef.current || Date.now());
      return;
    }

    const updatedAt = Date.now();
    gameUpdatedAtRef.current = updatedAt;
    persistGameState(effectiveGameId, state, updatedAt);
    if (standalone) return undefined;

    let saveRequest;
    const save = () => {
      window.clearTimeout(timeoutId);
      saveRequest ??= saveRemoteGameState(effectiveGameId, state, updatedAt).then(() => {
        queryClient.setQueryData(["rotations-game-remote", effectiveGameId, monitoredTeamScope, periodMinuteCount], (current) => (
          Number(current?.updatedAt || 0) > updatedAt ? current : { state, updatedAt }
        ));
        if (pendingGameSaveRef.current === save) pendingGameSaveRef.current = null;
      }).catch((error) => {
        saveRequest = undefined;
        throw error;
      });
      return saveRequest;
    };
    const timeoutId = window.setTimeout(() => {
      save().then(() => setSyncError("")).catch((saveError) => {
        console.error("Failed to save rotations game state", saveError);
        setSyncError(saveError?.message || "Unable to sync rotations state.");
      });
    }, ROTATIONS_REMOTE_SAVE_DEBOUNCE_MS);
    pendingGameSaveRef.current = save;

    return () => {
      window.clearTimeout(timeoutId);
      if (pendingGameSaveRef.current === save) pendingGameSaveRef.current = null;
    };
  }, [gameState, gameHydrated, effectiveGameId, monitoredTeamScope, periodMinuteCount, queryClient, pendingGameSaveRef, standalone]);

  useEffect(() => {
    gameStateKeyRef.current = gameStateKey(gameState);
  }, [gameState]);

  useEffect(() => {
    if (!savedLineupsHydrated) return;
    if (standalone && rotationParam) return;
    applyRemoteSavedLineups(remoteSavedLineups);
  }, [savedLineupsHydrated, remoteSavedLineups, rotationParam, standalone]);

  useEffect(() => {
    if (!depthTemplateHydrated) return;
    if (standalone && rotationParam) return;
    applyRemoteDepthTemplate(remoteDepthTemplate);
  }, [depthTemplateHydrated, remoteDepthTemplate, rotationParam, standalone]);

  useEffect(() => {
    if (standalone || !gameHydrated || !effectiveGameId || !remoteGameState?.state) return;
    applyRemoteGameState(remoteGameState);
  }, [gameHydrated, effectiveGameId, remoteGameState, standalone]);

  useEffect(() => {
    if (!standalone || !gameHydrated || !monitoredTeamScope) return;
    const ownedVersions = extractRotationVersionsFromToolRecords(
      ownedRotationRecords.filter(({ id }) => id === rotationParam),
      monitoredTeamScope,
      periodMinuteCount,
      user?.id || vaultUserId,
    );
    const incomingVersions = [...ownedVersions, ...publicRotationVersions];
    if (!incomingVersions.length) return;
    setGameState((current) => mergeRotationVersions(current, incomingVersions, monitoredTeamScope, periodMinuteCount));
  }, [
    gameHydrated,
    monitoredTeamScope,
    ownedRotationRecords,
    rotationParam,
    periodMinuteCount,
    publicRotationVersions,
    standalone,
    user?.id,
    vaultUserId,
  ]);

  const playerOptions = useMemo(() => {
    const unique = new Set();
    players.forEach((player) => {
      const name = normalizeName(player.display || player.name);
      if (!name) return;
      unique.add(name);
    });
    return Array.from(unique);
  }, [players]);

  const quarterCounts = useMemo(() => {
    const result = { 1: {}, 2: {}, 3: {}, 4: {} };
    QUARTERS.forEach((quarter) => {
      const counts = {};
      (lineups[quarter] || []).forEach((row) => {
        row.forEach((value) => {
          const [name, alternative] = splitLineupCell(value);
          if (!name || alternative) return;
          counts[name] = (counts[name] || 0) + 1;
        });
      });
      result[quarter] = counts;
    });
    return result;
  }, [lineups]);

  const totalCounts = useMemo(() => {
    const totals = {};
    QUARTERS.forEach((quarter) => {
      Object.entries(quarterCounts[quarter] || {}).forEach(([name, count]) => {
        totals[name] = (totals[name] || 0) + (count || 0);
      });
    });
    return totals;
  }, [quarterCounts]);

  const quarterTotals = useMemo(() => {
    const values = { 1: 0, 2: 0, 3: 0, 4: 0 };
    QUARTERS.forEach((quarter) => {
      let filled = 0;
      (lineups[quarter] || []).forEach((row) => {
        row.forEach((value) => {
          if (normalizeName(value)) filled += 1;
        });
      });
      values[quarter] = filled;
    });
    return values;
  }, [lineups]);

  const hasPlayerPairs = getExportPlayerNames(lineups).some((value) => splitLineupCell(value).length > 1);
  const allQuarterTotal = quarterTotals[1] + quarterTotals[2] + quarterTotals[3] + quarterTotals[4];
  const opponentLine = useMemo(
    () => (standalone ? standaloneOpponentLine : buildOpponentLine(game, monitoredTeam)),
    [game, monitoredTeam, standalone, standaloneOpponentLine]
  );
  const exportHeaderLine = useMemo(
    () => `${monitoredTeam?.label || "WASHINGTON"} ${opponentLine}`,
    [monitoredTeam, opponentLine]
  );
  const versionOptions = useMemo(() => gameState.versions, [gameState.versions]);
  const canPublishPublicVersions = Boolean(standalone && accountsEnabled && user?.id && supabase);
  const sortedPlayers = useMemo(() => players.filter((player) => player.name || player.display), [players]);

  useEffect(() => {
    if (!standalone || !standaloneRecordId || !vaultUserId) return undefined;
    if (!playersHydrated || !savedLineupsHydrated || !depthTemplateHydrated || !gameHydrated) return undefined;
    if (vaultSaving) return undefined;
    if (typeof window === "undefined") return undefined;

    const payload = buildRotationsVaultPayload({
      opponentLine,
      teamScope: monitoredTeamScope || "washington",
      periodMinutes: periodMinuteCount,
      players,
      savedLineups,
      depthTemplate,
      gameState,
    });
    const nextPayloadKey = rotationsVaultPayloadKey(payload);
    if (nextPayloadKey === standaloneRecordStateKeyRef.current) return undefined;

    const nowIso = new Date().toISOString();
    const cachedRecord = getSavedToolRecord(vaultUserId, standaloneRecordId);
    const record = {
      id: standaloneRecordId,
      type: TOOL_RECORD_TYPES.ROTATIONS_TOOL,
      title: `${exportHeaderLine || "Rotations"} Rotations`,
      payload,
      createdAt: standaloneRecordCreatedAtRef.current || cachedRecord?.createdAt || nowIso,
      updatedAt: nowIso,
      revision: Math.max(
        Number(standaloneRecordRevisionRef.current || 0),
        Number(cachedRecord?.revision || 0)
      ),
    };
    const localRecord = saveToolRecord(vaultUserId, record);
    if (!localRecord) {
      setVaultStatus("Rotations draft could not be saved in this browser.");
      return undefined;
    }
    standaloneRecordCreatedAtRef.current = localRecord.createdAt || record.createdAt;

    if (!accountsEnabled || !user?.id) {
      standaloneRecordStateKeyRef.current = rotationsVaultPayloadKey(localRecord.payload || payload);
      standaloneRecordRevisionRef.current = Math.max(
        Number(localRecord.revision || 0),
        Number(record.revision || 0)
      );
      setVaultStatus("Saved in this browser.");
      void queryClient.invalidateQueries({ queryKey: ["owned-tools", vaultUserId] });
      void queryClient.invalidateQueries({ queryKey: ["standalone-rotations-owned-records", vaultUserId] });
      return undefined;
    }

    const timeoutId = window.setTimeout(() => {
      const runId = standaloneVaultSaveRunRef.current + 1;
      standaloneVaultSaveRunRef.current = runId;

      setVaultStatus("Saving changes to My Vault...");
      standaloneVaultSaveQueueRef.current
        .run(() => saveToolRecordRemote(user.id, localRecord))
        .then((savedRecord) => {
          if (runId !== standaloneVaultSaveRunRef.current) return;
          standaloneRecordStateKeyRef.current = rotationsVaultPayloadKey(savedRecord?.payload || payload);
          standaloneRecordRevisionRef.current = Math.max(
            Number(savedRecord?.revision || 0),
            Number(record.revision || 0)
          );
          standaloneRecordCreatedAtRef.current = savedRecord?.createdAt || record.createdAt;
          setVaultStatus(accountsEnabled && user?.id ? "Saved to My Vault." : "Saved in this browser.");
          void queryClient.invalidateQueries({ queryKey: ["owned-tools", vaultUserId] });
          void queryClient.invalidateQueries({ queryKey: ["standalone-rotations-owned-records", vaultUserId] });
        })
        .catch((saveError) => {
          if (runId !== standaloneVaultSaveRunRef.current) return;
          console.error("Failed to autosave rotations draft.", saveError);
          setVaultStatus(saveError?.message || "Unable to save this Rotations draft.");
        });
    }, ROTATIONS_STANDALONE_VAULT_AUTOSAVE_DEBOUNCE_MS);

    return () => window.clearTimeout(timeoutId);
  }, [
    accountsEnabled,
    depthTemplate,
    depthTemplateHydrated,
    exportHeaderLine,
    gameHydrated,
    gameState,
    monitoredTeamScope,
    opponentLine,
    periodMinuteCount,
    players,
    playersHydrated,
    queryClient,
    savedLineups,
    savedLineupsHydrated,
    standalone,
    standaloneRecordId,
    user?.id,
    vaultUserId,
    vaultSaving,
  ]);

  const updateActiveVersion = (updater) => {
    setGameState((current) => ({
      ...current,
      versions: current.versions.map((version) => (
        version.id !== current.activeVersionId ? version : updater(version)
      )),
    }));
  };

  const setActiveVersionId = (versionId) => {
    lineupHistoryRef.current = [];
    setUndoDepth(0);
    setGameState((current) => (
      current.activeVersionId === versionId ? current : { ...current, activeVersionId: versionId }
    ));
  };

  const updateActiveVersionOptions = (key, checked) => {
    updateActiveVersion((currentVersion) => ({
      ...currentVersion,
      options: {
        ...normalizeVersionOptions(currentVersion.options),
        [key]: Boolean(checked),
      },
    }));
  };

  const updatePlayerField = (playerId, field, value) => {
    setPlayers((current) => current.map((player) => {
      if (player.id !== playerId) return player;
      if (field === "cap") {
        if (value === "") return { ...player, cap: "" };
        const parsed = Number.parseInt(value, 10);
        return { ...player, cap: Number.isFinite(parsed) ? parsed : player.cap };
      }
      return { ...player, [field]: normalizePlayerNameInput(value) };
    }));
  };

  const openPlayersEditor = () => {
    const hasDrafts = Object.keys(playerDrafts).length > 0 || newPlayerDraft.name || newPlayerDraft.display || newPlayerDraft.personId;
    if (!hasDrafts) {
      setPlayerDrafts(Object.fromEntries(sortedPlayers.map((player) => [
        player.id,
        { name: player.name, display: player.display || player.name, personId: player.personId || "" },
      ])));
    }
    setPlayersOpen(true);
  };

  const cancelPlayersEditor = () => {
    setPlayersOpen(false);
    setEditingPlayerId(null);
    setPlayerDrafts({});
    setNewPlayerDraft({ name: "", display: "", personId: "" });
  };

  const saveAllPlayerEdits = () => {
    setPlayers((current) => {
      const next = current.map((player) => {
        const draft = playerDrafts[player.id];
        if (!draft) return player;
        const name = normalizePlayerNameInput(draft.name);
        const display = normalizePlayerNameInput(draft.display || draft.name);
        const personId = String(draft.personId || "").trim();
        if (!name || !display) return player;
        return { ...player, name, display, personId };
      });
      return next;
    });
    cancelPlayersEditor();
  };

  const handleDeletePlayer = (playerId) => {
    setPlayers((current) => {
      return current.filter((player) => player.id !== playerId);
    });
    setNewPlayerDraft({ name: "", display: "", personId: "" });
    setEditingPlayerId(null);
    setPlayerDrafts((current) => {
      const next = { ...current };
      delete next[playerId];
      return next;
    });
  };

  const handleAddPlayer = () => {
    const name = normalizePlayerNameInput(newPlayerDraft.name);
    const display = normalizePlayerNameInput(newPlayerDraft.display || newPlayerDraft.name);
    const personId = String(newPlayerDraft.personId || "").trim();
    if (!name || !display) return;
    setPlayers((current) => {
      const next = normalizePlayers([
        ...current,
        { id: crypto.randomUUID(), name, display, personId, cap: 48 },
      ], monitoredTeamScope || "washington");
      return next;
    });
    setNewPlayerDraft({ name: "", display: "", personId: "" });
  };

  const updatePlayerNameDraft = (playerId, value) => {
    setPlayerNameDrafts((current) => (
      current[playerId] === value ? current : { ...current, [playerId]: normalizePlayerNameInput(value) }
    ));
  };

  const commitPlayerNameDraft = (playerId) => {
    const draftValue = normalizePlayerNameInput(playerNameDrafts[playerId] || "");
    setPlayers((current) => current.map((player) => (
      player.id !== playerId || player.name === draftValue ? player : { ...player, name: draftValue }
    )));
  };

  const applySavedLineupToRow = (quarter, minuteIndex, lineupPlayers) => {
    updateActiveVersion((currentVersion) => {
      lineupHistoryRef.current = [...lineupHistoryRef.current, currentVersion.lineups].slice(-MAX_LINEUP_HISTORY);
      setUndoDepth(lineupHistoryRef.current.length);
      return {
        ...currentVersion,
        lineups: {
          ...currentVersion.lineups,
          [quarter]: currentVersion.lineups[quarter].map((row, rowIndex) => (
            rowIndex !== minuteIndex
              ? row
              : POSITION_COLUMNS.map((_, playerIndex) => normalizeName(lineupPlayers?.[playerIndex] || ""))
          )),
        },
        inheritDepthTemplate: currentVersion.inheritDepthTemplate,
      };
    });
  };

  const clearLineupRow = (quarter, minuteIndex) => {
    applySavedLineupToRow(quarter, minuteIndex, POSITION_COLUMNS.map(() => ""));
  };

  const openCreateSavedLineupModal = (target) => {
    setSavedLineupMenu(null);
    setSavedLineupName("");
    setCreateSavedLineupTarget(target);
  };

  const confirmCreateSavedLineup = () => {
    if (!createSavedLineupTarget) return;
    const name = String(savedLineupName || "").trim();
    if (!name) return;
    const rowPlayers = lineups?.[createSavedLineupTarget.quarter]?.[createSavedLineupTarget.minuteIndex] || [];
    const nextLineup = {
      id: typeof crypto !== "undefined" ? crypto.randomUUID() : `saved-lineup-${Date.now()}`,
      name,
      players: POSITION_COLUMNS.map((_, playerIndex) => normalizeName(rowPlayers[playerIndex] || "")),
    };
    setSavedLineups((current) => [...current, nextLineup]);
    setCreateSavedLineupTarget(null);
    setSavedLineupName("");
  };

  const confirmDeleteSavedLineup = () => {
    if (!deleteSavedLineupTarget) return;
    setSavedLineups((current) => current.filter((lineup) => lineup.id !== deleteSavedLineupTarget.id));
    setDeleteSavedLineupTarget(null);
    setSavedLineupMenu(null);
  };

  const clearDepthCellPress = () => {
    if (depthCellPressRef.current.timerId) {
      window.clearTimeout(depthCellPressRef.current.timerId);
      depthCellPressRef.current.timerId = null;
    }
    if (depthCellPressRef.current.releaseTimerId) {
      window.clearTimeout(depthCellPressRef.current.releaseTimerId);
      depthCellPressRef.current.releaseTimerId = null;
    }
    setIsDepthCellPressActive(false);
    depthCellPressRef.current.startX = 0;
    depthCellPressRef.current.startY = 0;
    depthCellPressRef.current.rowIndex = -1;
    depthCellPressRef.current.columnIndex = -1;
    depthCellPressRef.current.value = "";
  };

  const startDepthCellPress = (event, rowIndex, columnIndex, value) => {
    const cell = parseDepthChartCell(value);
    if (!cell.name) return;
    clearDepthCellPress();
    setIsDepthCellPressActive(true);
    depthCellPressRef.current.startX = event.clientX;
    depthCellPressRef.current.startY = event.clientY;
    depthCellPressRef.current.rowIndex = rowIndex;
    depthCellPressRef.current.columnIndex = columnIndex;
    depthCellPressRef.current.value = value;
    depthCellPressRef.current.timerId = window.setTimeout(() => {
      setDepthCellConfirmTarget({
        rowIndex,
        columnIndex,
        value: cell.raw,
        name: cell.name,
        mode: cell.isOut ? "active" : "out",
      });
      clearDepthCellPress();
    }, DEPTH_OUT_PRESS_DURATION_MS);
  };

  const openDepthCellConfirm = (rowIndex, columnIndex, value) => {
    const cell = parseDepthChartCell(value);
    if (!cell.name) return;
    clearDepthCellPress();
    setDepthCellConfirmTarget({
      rowIndex,
      columnIndex,
      value: cell.raw,
      name: cell.name,
      mode: cell.isOut ? "active" : "out",
    });
  };

  const releaseDepthCellPress = (event) => {
    event.preventDefault();
    if (depthCellPressRef.current.releaseTimerId) {
      window.clearTimeout(depthCellPressRef.current.releaseTimerId);
    }
    depthCellPressRef.current.releaseTimerId = window.setTimeout(() => {
      clearDepthCellPress();
    }, DEPTH_PRESS_RELEASE_LOCK_MS);
  };

  const moveDepthCellPress = (event) => {
    if (!depthCellPressRef.current.timerId) return;
    if (event.pointerType === "touch") {
      event.preventDefault();
    }
    const dx = Math.abs(event.clientX - depthCellPressRef.current.startX);
    const dy = Math.abs(event.clientY - depthCellPressRef.current.startY);
    if (dx > 8 || dy > 8) {
      clearDepthCellPress();
    }
  };

  const confirmDepthCellStateChange = () => {
    if (!depthCellConfirmTarget) return;
    const nextValue = depthCellConfirmTarget.mode === "active"
      ? markDepthChartCellActive(depthCellConfirmTarget.value)
      : markDepthChartCellOut(depthCellConfirmTarget.value);
    updateDepthCell(depthCellConfirmTarget.rowIndex, depthCellConfirmTarget.columnIndex, nextValue);
    setDepthCellConfirmTarget(null);
  };

  const updateDepthCell = (rowIndex, columnIndex, value) => {
    updateActiveVersion((currentVersion) => {
      const next = currentVersion.depthChart.map((row, rIndex) => (
        rIndex !== rowIndex ? row : row.map((cell, cIndex) => (cIndex === columnIndex ? normalizeDepthChartCell(value) : cell))
      ));
      if (activeVersionId === FINAL_VERSION_ID) {
        depthTemplateSourceGameIdRef.current = String(effectiveGameId || "");
        setDepthTemplate(next);
      }
      return {
        ...currentVersion,
        depthChart: next,
        inheritDepthTemplate: currentVersion.inheritDepthTemplate,
      };
    });
  };

  const resetDepthChart = () => {
    const emptyDepthChart = [0, 1, 2].map(() => POSITION_COLUMNS.map(() => ""));
    updateActiveVersion((currentVersion) => {
      if (activeVersionId === FINAL_VERSION_ID) {
        depthTemplateSourceGameIdRef.current = String(effectiveGameId || "");
        setDepthTemplate(emptyDepthChart);
      }
      return {
        ...currentVersion,
        depthChart: emptyDepthChart,
        inheritDepthTemplate: currentVersion.inheritDepthTemplate,
      };
    });
  };

  const backUpDepthChartNow = () => {
    if (!monitoredTeamScope) return;
    const nextDepthChart = normalizeDepthChart(depthChart, monitoredTeamScope);
    const sourceGameId = String(effectiveGameId || "");
    const updatedAt = Date.now();
    depthTemplateSourceGameIdRef.current = sourceGameId;
    depthTemplateUpdatedAtRef.current = updatedAt;
    depthTemplateStateKeyRef.current = depthChartStateKey(nextDepthChart);
    skipDepthTemplateSaveRef.current = true;
    persistDepthTemplate(monitoredTeamScope, nextDepthChart, updatedAt, sourceGameId);
    if (standalone) {
      setDepthTemplate(nextDepthChart);
      return;
    }
    saveRemoteDepthTemplate(monitoredTeamScope, nextDepthChart, updatedAt, sourceGameId)
      .then(() => setSyncError(""))
      .catch((saveError) => {
        console.error("Failed to back up depth chart", saveError);
        setSyncError(saveError?.message || "Unable to sync depth chart backup.");
      });
    setDepthTemplate(nextDepthChart);
  };

  const updateLineupCell = (quarter, minuteIndex, positionIndex, value) => {
    updateActiveVersion((currentVersion) => {
      lineupHistoryRef.current = [...lineupHistoryRef.current, currentVersion.lineups].slice(-MAX_LINEUP_HISTORY);
      setUndoDepth(lineupHistoryRef.current.length);
      return {
        ...currentVersion,
        lineups: {
          ...currentVersion.lineups,
          [quarter]: currentVersion.lineups[quarter].map((row, rIndex) => (
          rIndex !== minuteIndex
            ? row
            : row.map((cell, cIndex) => (cIndex === positionIndex ? normalizeName(value) : cell))
          )),
        },
        inheritDepthTemplate: currentVersion.inheritDepthTemplate,
      };
    });
  };

  const fillLineupRange = (quarter, startMinuteIndex, startPositionIndex, endMinuteIndex, endPositionIndex, value) => {
    const normalizedValue = normalizeName(value);
    const minMinute = Math.min(startMinuteIndex, endMinuteIndex);
    const maxMinute = Math.max(startMinuteIndex, endMinuteIndex);
    const minPosition = Math.min(startPositionIndex, endPositionIndex);
    const maxPosition = Math.max(startPositionIndex, endPositionIndex);
    updateActiveVersion((currentVersion) => {
      const rows = currentVersion.lineups[quarter];
      const changed = rows.slice(minMinute, maxMinute + 1).some((row) => (
        row.slice(minPosition, maxPosition + 1).some((cell) => cell !== normalizedValue)
      ));
      if (!changed) return currentVersion;
      lineupHistoryRef.current = [...lineupHistoryRef.current, currentVersion.lineups].slice(-MAX_LINEUP_HISTORY);
      setUndoDepth(lineupHistoryRef.current.length);
      return {
        ...currentVersion,
        lineups: {
          ...currentVersion.lineups,
          [quarter]: rows.map((row, minuteIndex) => {
            if (minuteIndex < minMinute || minuteIndex > maxMinute) return row;
            return row.map((cell, positionIndex) => (
              positionIndex < minPosition || positionIndex > maxPosition ? cell : normalizedValue
            ));
          }),
        },
        inheritDepthTemplate: currentVersion.inheritDepthTemplate,
      };
    });
  };

  const updateTouchFillTarget = (clientX, clientY) => {
    if (!touchFillRef.current.active) return;
    const target = document.elementFromPoint(clientX, clientY);
    const meta = getCellMetaFromElement(target);
    if (!meta || meta.quarter !== touchFillRef.current.quarter) return;
    if (
      touchFillRef.current.endMinuteIndex === meta.minuteIndex &&
      touchFillRef.current.endPositionIndex === meta.positionIndex
    ) {
      return;
    }
    touchFillRef.current.endMinuteIndex = meta.minuteIndex;
    touchFillRef.current.endPositionIndex = meta.positionIndex;
    setTouchPreview({
      quarter: meta.quarter,
      startMinuteIndex: touchFillRef.current.originMinuteIndex,
      startPositionIndex: touchFillRef.current.originPositionIndex,
      endMinuteIndex: meta.minuteIndex,
      endPositionIndex: meta.positionIndex,
    });
  };

  const commitTouchFill = () => {
    if (!touchFillRef.current.active) return;
    fillLineupRange(
      touchFillRef.current.quarter,
      touchFillRef.current.originMinuteIndex,
      touchFillRef.current.originPositionIndex,
      touchFillRef.current.endMinuteIndex,
      touchFillRef.current.endPositionIndex,
      touchFillRef.current.value
    );
  };

  const resetAll = () => {
    updateActiveVersion((currentVersion) => {
      lineupHistoryRef.current = [...lineupHistoryRef.current, currentVersion.lineups].slice(-MAX_LINEUP_HISTORY);
      setUndoDepth(lineupHistoryRef.current.length);
      return {
        ...currentVersion,
        lineups: createDefaultQuarterLineups(periodMinuteCount),
        inheritDepthTemplate: currentVersion.inheritDepthTemplate,
      };
    });
    setResetModalOpen(false);
  };

  const resetToStarters = () => {
    updateActiveVersion((currentVersion) => {
      lineupHistoryRef.current = [...lineupHistoryRef.current, currentVersion.lineups].slice(-MAX_LINEUP_HISTORY);
      setUndoDepth(lineupHistoryRef.current.length);
      const next = createDefaultQuarterLineups(periodMinuteCount);
      next[1][0] = POSITION_COLUMNS.map((_, columnIndex) => getDepthChartLineupValue(depthChart?.[0]?.[columnIndex] || ""));
      return {
        ...currentVersion,
        lineups: next,
        inheritDepthTemplate: currentVersion.inheritDepthTemplate,
      };
    });
    setResetModalOpen(false);
  };

  const resetQuarterMinutes = (quarter) => {
    updateActiveVersion((currentVersion) => {
      lineupHistoryRef.current = [...lineupHistoryRef.current, currentVersion.lineups].slice(-MAX_LINEUP_HISTORY);
      setUndoDepth(lineupHistoryRef.current.length);
      return {
        ...currentVersion,
        lineups: {
          ...currentVersion.lineups,
          [quarter]: createDefaultQuarterLineups(periodMinuteCount)[quarter],
        },
        inheritDepthTemplate: currentVersion.inheritDepthTemplate,
      };
    });
  };

  const copyMinutesToQuarter = (destination, overwrite = false) => {
    if (!copyMinutesTarget || destination === copyMinutesTarget.quarter) return;
    const { quarter: source, versionId } = copyMinutesTarget;
    if (!overwrite && quarterHasMinutes(lineups[destination])) {
      setCopyMinutesTarget(current => ({ ...current, destination }));
      return;
    }
    updateActiveVersion(currentVersion => {
      if (currentVersion.id !== versionId) return currentVersion;
      // Recheck the latest state: a concurrent update must not bypass consent.
      if (!overwrite && quarterHasMinutes(currentVersion.lineups[destination])) {
        setCopyMinutesTarget({ quarter: source, versionId, destination });
        return currentVersion;
      }
      const next = copyQuarterMinutes(currentVersion.lineups, source, destination);
      if (next === currentVersion.lineups) return currentVersion;
      if (lineupHistoryRef.current.at(-1) !== currentVersion.lineups) {
        lineupHistoryRef.current = [...lineupHistoryRef.current, currentVersion.lineups].slice(-MAX_LINEUP_HISTORY);
        setUndoDepth(lineupHistoryRef.current.length);
      }
      setCopyMinutesTarget(null);
      return { ...currentVersion, lineups: next };
    });
  };

  const openResetConfirmation = (target) => {
    setConfirmResetTarget(target);
  };

  const closeResetConfirmation = () => {
    setConfirmResetTarget(null);
  };

  const confirmResetAction = () => {
    if (!confirmResetTarget) return;
    if (confirmResetTarget.type === "depth") {
      resetDepthChart();
    } else if (confirmResetTarget.type === "quarter" && Number.isFinite(confirmResetTarget.quarter)) {
      resetQuarterMinutes(confirmResetTarget.quarter);
    }
    setConfirmResetTarget(null);
  };

  const undoLastLineupChange = () => {
    if (!lineupHistoryRef.current.length) return;
    const previous = lineupHistoryRef.current[lineupHistoryRef.current.length - 1];
    lineupHistoryRef.current = lineupHistoryRef.current.slice(0, -1);
    setUndoDepth(lineupHistoryRef.current.length);
    updateActiveVersion((currentVersion) => ({
      ...currentVersion,
      lineups: previous,
    }));
  };

  const openCreateVersionModal = () => {
    setCreateVersionName("");
    setCreateVersionPublic(false);
    setCreateVersionOpen(true);
  };

  const createVersion = async (mode) => {
    const name = String(createVersionName || "").trim();
    if (!name) return;
    const nowIso = new Date().toISOString();
    const canPublishPublicVersion = Boolean(createVersionPublic && canPublishPublicVersions);
    const nextRecordId = standalone
      ? String(standaloneRecordId || (typeof crypto !== "undefined" ? crypto.randomUUID() : `rotations-${Date.now()}`))
      : "";
    const nextVersion = createVersionState({
      name,
      depthChart: mode === "copy" ? depthChart : DEPTH_ROW_INDICES.map(() => POSITION_COLUMNS.map(() => "")),
      lineups: mode === "copy" ? lineups : createDefaultQuarterLineups(periodMinuteCount),
      periodMinutes: periodMinuteCount,
      inheritDepthTemplate: false,
      options: mode === "copy" ? versionDisplayOptions : DEFAULT_VERSION_OPTIONS,
      teamScope: monitoredTeamScope || "washington",
      visibility: canPublishPublicVersion ? "public" : "private",
      ownerId: user?.id || "",
      ownerLabel: user?.email || "",
      sourceRecordId: nextRecordId,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const nextGameState = {
      ...gameState,
      activeVersionId: nextVersion.id,
      versions: [...gameState.versions, nextVersion],
    };
    lineupHistoryRef.current = [];
    setUndoDepth(0);
    setGameState(nextGameState);
    setCreateVersionOpen(false);

    if (!standalone) return;

    const savedRecord = await saveStandaloneSnapshotToVault({
      recordId: nextRecordId,
      snapshotGameState: nextGameState,
      skipIfSaving: false,
      statusMessage: canPublishPublicVersion
        ? "Saving public version to My Vault..."
        : "Saving version to My Vault...",
    });

    if (!canPublishPublicVersion) {
      if (createVersionPublic && !canPublishPublicVersions) {
        setVaultStatus("Saved private version to My Vault. Sign in to publish versions.");
      }
      return;
    }

    if (!savedRecord) return;

    try {
      await publishRemotePublicRotationVersion({
        teamScope: monitoredTeamScope || "washington",
        periodMinutes: periodMinuteCount,
        version: nextVersion,
        ownerId: user.id,
        ownerLabel: user.email || "",
        sourceRecordId: savedRecord.id,
      });
      await queryClient.invalidateQueries({
        queryKey: ["standalone-rotations-public-versions", monitoredTeamScope, periodMinuteCount],
      });
      setVaultStatus("Saved public version to My Vault.");
    } catch (publishError) {
      console.error("Failed to publish public rotations version.", publishError);
      setVaultStatus(publishError?.message || "Saved to My Vault, but the public version could not be published.");
    }
  };

  const confirmDeleteVersion = () => {
    if (!deleteVersionTarget || deleteVersionTarget.id === FINAL_VERSION_ID) return;
    lineupHistoryRef.current = [];
    setUndoDepth(0);
    setGameState((current) => {
      const versions = current.versions.filter((version) => version.id !== deleteVersionTarget.id);
      const activeId = current.activeVersionId === deleteVersionTarget.id ? FINAL_VERSION_ID : current.activeVersionId;
      return { ...current, versions, activeVersionId: activeId };
    });
    setDeleteVersionTarget(null);
  };

  const handleExportPdf = async (cardLayout) => {
    if (typeof window === "undefined" || (cardLayout === "double" && versionDisplayOptions.showFullLineups)) return;
    setExportModalOpen(false);
    const pdfWindow = window.open("", "_blank");
    if (pdfWindow?.document) {
      pdfWindow.document.title = "Generating Rotations PDF...";
      pdfWindow.document.body.innerHTML = "<p style=\"font-family: sans-serif; padding: 16px;\">Generating PDF...</p>";
    }
    const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
    const pdfColors = buildPdfColors(rgb);

    const pdfDoc = await PDFDocument.create();
    const pdfFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const pageOne = pdfDoc.addPage([612, 792]);
    const pageTwo = pdfDoc.addPage([612, 792]);

    const drawPdfColumn = (page, side, quarters, fullLineups = false) => {
      drawRotationsPdfColumn(page, {
        lineups,
        font: pdfFont,
        side,
        quarters,
        fullLineups,
        hideNamesOnDuplicateRows: versionDisplayOptions.hideNamesOnDuplicateRows,
        pdfColors,
        minuteLabels,
      });
    };

    if (cardLayout === "single") {
      drawPdfColumn(pageOne, "left", [1, 2]);
      drawPdfColumn(pageTwo, "right", [3, 4]);
      if (versionDisplayOptions.showFullLineups) {
        drawPdfColumn(pageOne, "right", [1, 2], true);
        drawPdfColumn(pageTwo, "left", [3, 4], true);
      }
    } else {
      ["left", "right"].forEach((side) => {
        drawPdfColumn(pageOne, side, [1, 2]);
        drawPdfColumn(pageTwo, side, [3, 4]);
      });
    }

    const pdfBytes = await pdfDoc.save();
    const blob = new Blob([pdfBytes], { type: "application/pdf" });
    const blobUrl = window.URL.createObjectURL(blob);
    if (pdfWindow) {
      pdfWindow.location.href = blobUrl;
      try {
        pdfWindow.opener = null;
      } catch {
        // Ignore browsers that do not allow resetting opener.
      }
    } else {
      window.open(blobUrl, "_blank", "noopener,noreferrer");
    }
    window.setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60_000);
  };

  const saveStandaloneSnapshotToVault = async ({
    recordId = "",
    snapshotGameState = gameState,
    snapshotPlayers = players,
    snapshotSavedLineups = savedLineups,
    snapshotDepthTemplate = depthTemplate,
    skipIfSaving = true,
    statusMessage = "Saving to My Vault...",
  } = {}) => {
    if (!standalone || !vaultUserId) return null;
    if (skipIfSaving && vaultSaving) return null;
    setVaultSaving(true);
    setVaultStatus(statusMessage);
    const id = String(recordId || standaloneRecordId || (typeof crypto !== "undefined" ? crypto.randomUUID() : `rotations-${Date.now()}`));
    const title = `${exportHeaderLine || "Rotations"} Rotations`;
    const payload = buildRotationsVaultPayload({
      opponentLine,
      teamScope: monitoredTeamScope || "washington",
      periodMinutes: periodMinuteCount,
      players: snapshotPlayers,
      savedLineups: snapshotSavedLineups,
      depthTemplate: snapshotDepthTemplate,
      gameState: snapshotGameState,
    });
    const cachedRecord = getSavedToolRecord(vaultUserId, id);
    const nowIso = new Date().toISOString();
    const record = {
      id,
      type: TOOL_RECORD_TYPES.ROTATIONS_TOOL,
      title,
      payload,
      createdAt: standaloneRecordCreatedAtRef.current || cachedRecord?.createdAt || nowIso,
      updatedAt: nowIso,
      revision: Math.max(
        Number(standaloneRecordRevisionRef.current || 0),
        Number(cachedRecord?.revision || 0)
      ),
    };

    try {
      const savedRecord = accountsEnabled && user?.id
        ? await standaloneVaultSaveQueueRef.current.run(() => saveToolRecordRemote(user.id, record))
        : saveToolRecord(vaultUserId, record);
      if (!savedRecord) throw new Error("Rotations draft was not saved.");
      setStandaloneRecordId(savedRecord.id);
      standaloneRecordStateKeyRef.current = rotationsVaultPayloadKey(savedRecord.payload || payload);
      standaloneRecordRevisionRef.current = Math.max(
        Number(savedRecord.revision || 0),
        Number(record.revision || 0)
      );
      standaloneRecordCreatedAtRef.current = savedRecord.createdAt || record.createdAt;
      persistGameState(`${STANDALONE_ROTATIONS_GAME_ID}:${savedRecord.id}`, payload.gameState, timestampMs(savedRecord.updatedAt) || Date.now());
      await queryClient.invalidateQueries({ queryKey: ["owned-tools", vaultUserId] });
      await queryClient.invalidateQueries({ queryKey: ["standalone-rotations-owned-records", vaultUserId] });
      const nextParams = new URLSearchParams(params);
      nextParams.set("tab", "graphics");
      nextParams.set("graphic", "rotations");
      nextParams.set("rotation", savedRecord.id);
      nextParams.delete("rotationCustom");
      if (editorMounted.current) setParams(nextParams, { replace: true });
      setVaultStatus(`Saved to My Vault as ${savedRecord.title}.`);
      return savedRecord;
    } catch (saveError) {
      console.error("Failed to save rotations draft.", saveError);
      setVaultStatus(saveError?.message || "Unable to save this Rotations draft.");
      return null;
    } finally {
      setVaultSaving(false);
    }
  };

  const handleSaveToVault = () => {
    void saveStandaloneSnapshotToVault();
  };

  const toggleSection = (key) => {
    if (key === "restrictions" || key === "depth") { toggleSectionPreference(key); return; }
    setCollapsed((current) => ({ ...current, [key]: !current[key] }));
  };

  const clearTouchFillTimer = () => {
    const timerId = touchFillRef.current.timerId;
    if (timerId) {
      window.clearTimeout(timerId);
      touchFillRef.current.timerId = null;
    }
  };

  const clearSavedLineupPressTimer = () => {
    const timerId = savedLineupPressRef.current.timerId;
    if (timerId) {
      window.clearTimeout(timerId);
      savedLineupPressRef.current.timerId = null;
    }
  };

  const openSavedLineupMenu = (quarter, minuteIndex, anchorRect) => {
    setSavedLineupMenu({
      quarter,
      minuteIndex,
      top: anchorRect.bottom + 6,
      left: anchorRect.left,
    });
  };

  const startSavedLineupPress = (event, quarter, minuteIndex) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    clearSavedLineupPressTimer();
    savedLineupPressRef.current.pointerId = event.pointerId;
    savedLineupPressRef.current.pointerType = event.pointerType || "mouse";
    savedLineupPressRef.current.startX = event.clientX;
    savedLineupPressRef.current.startY = event.clientY;
    savedLineupPressRef.current.target = { quarter, minuteIndex, element: event.currentTarget };
    savedLineupPressRef.current.timerId = window.setTimeout(() => {
      const target = savedLineupPressRef.current.target;
      if (!target?.element) return;
      openSavedLineupMenu(target.quarter, target.minuteIndex, target.element.getBoundingClientRect());
      savedLineupPressRef.current.timerId = null;
    }, LONG_PRESS_DURATION_MS);
  };

  const cancelSavedLineupPress = () => {
    clearSavedLineupPressTimer();
    savedLineupPressRef.current.pointerId = null;
    savedLineupPressRef.current.pointerType = "";
    savedLineupPressRef.current.target = null;
  };

  const stopTouchFill = () => {
    clearTouchFillTimer();
    touchFillRef.current.active = false;
    setIsTouchFillActive(false);
    touchFillRef.current.quarter = null;
    touchFillRef.current.value = "";
    touchFillRef.current.originMinuteIndex = -1;
    touchFillRef.current.originPositionIndex = -1;
    touchFillRef.current.endMinuteIndex = -1;
    touchFillRef.current.endPositionIndex = -1;
    setTouchPreview(null);
  };

  const getCellMetaFromElement = (element) => {
    const cell = element?.closest?.("[data-quarter][data-minute-index][data-position-index]");
    if (!cell) return null;
    const quarter = Number.parseInt(cell.getAttribute("data-quarter") || "", 10);
    const minuteIndex = Number.parseInt(cell.getAttribute("data-minute-index") || "", 10);
    const positionIndex = Number.parseInt(cell.getAttribute("data-position-index") || "", 10);
    if (!Number.isFinite(quarter) || !Number.isFinite(minuteIndex) || !Number.isFinite(positionIndex)) return null;
    return { quarter, minuteIndex, positionIndex };
  };

  const startLineupDrag = (event, quarter, minuteIndex, positionIndex, value) => {
    if (event.pointerType === "touch" || event.button !== 0 || !event.shiftKey || dragFillRef.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    window.clearTimeout(dragFillFeedbackTimerRef.current);
    const drag = {
      pointerId: event.pointerId,
      quarter,
      value,
      startMinuteIndex: minuteIndex,
      startPositionIndex: positionIndex,
      endMinuteIndex: minuteIndex,
      endPositionIndex: positionIndex,
    };
    dragFillRef.current = drag;
    setDragFillPreview(drag);
  };

  const moveLineupDrag = (event) => {
    const drag = dragFillRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    // Pointer capture keeps events on the source cell, so hit-test the cell under the pointer.
    const target = getCellMetaFromElement(document.elementFromPoint(event.clientX, event.clientY));
    if (!target || target.quarter !== drag.quarter) return;
    if (target.minuteIndex === drag.endMinuteIndex && target.positionIndex === drag.endPositionIndex) return;
    const next = { ...drag, endMinuteIndex: target.minuteIndex, endPositionIndex: target.positionIndex };
    dragFillRef.current = next;
    setDragFillPreview(next);
  };

  const finishLineupDrag = (event, commit) => {
    const drag = dragFillRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragFillRef.current = null;
    if (!commit || (drag.startMinuteIndex === drag.endMinuteIndex && drag.startPositionIndex === drag.endPositionIndex)) {
      setDragFillPreview(null);
      return;
    }
    fillLineupRange(drag.quarter, drag.startMinuteIndex, drag.startPositionIndex, drag.endMinuteIndex, drag.endPositionIndex, drag.value);
    dragFillFeedbackTimerRef.current = window.setTimeout(() => setDragFillPreview(null), DRAG_FILL_FEEDBACK_MS);
  };

  const isInFillPreviewRange = (preview, quarter, minuteIndex, positionIndex) => {
    if (!preview || preview.quarter !== quarter) return false;
    const minMinute = Math.min(preview.startMinuteIndex, preview.endMinuteIndex);
    const maxMinute = Math.max(preview.startMinuteIndex, preview.endMinuteIndex);
    const minPosition = Math.min(preview.startPositionIndex, preview.endPositionIndex);
    const maxPosition = Math.max(preview.startPositionIndex, preview.endPositionIndex);
    return (
      minuteIndex >= minMinute
      && minuteIndex <= maxMinute
      && positionIndex >= minPosition
      && positionIndex <= maxPosition
    );
  };

  const applyRemoteSavedLineups = (payload) => {
    const remoteUpdatedAt = Number(payload?.updatedAt || 0);
    if (!remoteUpdatedAt || remoteUpdatedAt <= savedLineupsUpdatedAtRef.current) return;
    const incomingLineups = normalizeSavedLineups(payload?.lineups || []);
    const incomingKey = savedLineupsStateKey(incomingLineups);
    if (incomingKey === savedLineupsStateKeyRef.current) {
      savedLineupsUpdatedAtRef.current = remoteUpdatedAt;
      return;
    }
    setSavedLineups(incomingLineups);
    savedLineupsUpdatedAtRef.current = remoteUpdatedAt;
    savedLineupsStateKeyRef.current = incomingKey;
    skipSavedLineupsSaveRef.current = true;
    persistSavedLineups(monitoredTeamScope, incomingLineups, remoteUpdatedAt);
  };

  const applyRemoteDepthTemplate = (payload) => {
    const remoteUpdatedAt = Number(payload?.updatedAt || 0);
    if (!remoteUpdatedAt || remoteUpdatedAt <= depthTemplateUpdatedAtRef.current) return;
    const incomingDepth = normalizeDepthChart(payload?.depthChart, monitoredTeamScope || "washington");
    const incomingKey = depthChartStateKey(incomingDepth);
    if (incomingKey === depthTemplateStateKeyRef.current) {
      depthTemplateUpdatedAtRef.current = remoteUpdatedAt;
      depthTemplateSourceGameIdRef.current = String(payload?.sourceGameId || "");
      return;
    }
    setDepthTemplate(incomingDepth);
    depthTemplateUpdatedAtRef.current = remoteUpdatedAt;
    depthTemplateSourceGameIdRef.current = String(payload?.sourceGameId || "");
    depthTemplateStateKeyRef.current = incomingKey;
    skipDepthTemplateSaveRef.current = true;
    persistDepthTemplate(monitoredTeamScope, incomingDepth, remoteUpdatedAt, payload?.sourceGameId);
  };

  const applyRemoteGameState = (payload) => {
    const remoteUpdatedAt = Number(payload?.updatedAt || 0);
    if (!remoteUpdatedAt || remoteUpdatedAt <= gameUpdatedAtRef.current) return;
    const incomingState = normalizeGameState(payload?.state, monitoredTeamScope || "washington", periodMinuteCount);
    const incomingKey = gameStateKey(incomingState);
    if (incomingKey === gameStateKeyRef.current) {
      gameUpdatedAtRef.current = remoteUpdatedAt;
      return;
    }
    lineupHistoryRef.current = [];
    setUndoDepth(0);
    setGameState(incomingState);
    gameUpdatedAtRef.current = remoteUpdatedAt;
    gameStateKeyRef.current = incomingKey;
    skipGameSaveRef.current = true;
    persistGameState(effectiveGameId, incomingState, remoteUpdatedAt);
  };

  useEffect(() => {
    const endDragFill = () => {
      cancelSavedLineupPress();
      if (touchFillRef.current.active) {
        commitTouchFill();
        stopTouchFill();
      }
    };
    window.addEventListener("pointerup", endDragFill);
    window.addEventListener("pointercancel", endDragFill);
    window.addEventListener("mouseup", endDragFill);
    window.addEventListener("touchend", endDragFill, { passive: true });
    window.addEventListener("touchcancel", endDragFill, { passive: true });
    return () => {
      window.removeEventListener("pointerup", endDragFill);
      window.removeEventListener("pointercancel", endDragFill);
      window.removeEventListener("mouseup", endDragFill);
      window.removeEventListener("touchend", endDragFill);
      window.removeEventListener("touchcancel", endDragFill);
      window.clearTimeout(dragFillFeedbackTimerRef.current);
      clearSavedLineupPressTimer();
      clearTouchFillTimer();
    };
  }, []);

  useEffect(() => {
    const handleTouchMove = (event) => {
      const touch = event.touches?.[0];
      if (!touch) return;

      if (!touchFillRef.current.active) {
        if (!touchFillRef.current.timerId) return;
        const dx = Math.abs(touch.clientX - touchFillRef.current.startTouchX);
        const dy = Math.abs(touch.clientY - touchFillRef.current.startTouchY);
        if (dx > TOUCH_FILL_MOVE_TOLERANCE_PX || dy > TOUCH_FILL_MOVE_TOLERANCE_PX) {
          clearTouchFillTimer();
        }
        return;
      }

      event.preventDefault();
      updateTouchFillTarget(touch.clientX, touch.clientY);
    };
    window.addEventListener("touchmove", handleTouchMove, { passive: false });
    return () => window.removeEventListener("touchmove", handleTouchMove);
  }, []);

  const getRowValues = (quarter, minuteIndex) => (lineups[quarter]?.[minuteIndex] || []);

  const getPreviousRowValues = (quarter, minuteIndex) => {
    if (minuteIndex > 0) return getRowValues(quarter, minuteIndex - 1);
    if (quarter > 1) return getRowValues(quarter - 1, minuteLabels.length - 1);
    return null;
  };

  const getNextRowValues = (quarter, minuteIndex) => {
    if (minuteIndex < minuteLabels.length - 1) return getRowValues(quarter, minuteIndex + 1);
    if (quarter < 4) return getRowValues(quarter + 1, 0);
    return null;
  };

  if (!standalone && isLoading) {
    return <div className={styles.stateMessage}>Loading rotations...</div>;
  }

  if (!standalone && (error || !game)) {
    return <div className={styles.stateMessage}>Unable to load rotations.</div>;
  }

  if (!rotationsAvailable) {
    return (
      <div className={`${styles.page} ${isDepthCellPressActive ? styles.pageSelectionLock : ""}`}>
        <div className={styles.topRow}>
          <Link className={styles.backButton} to={backUrl}>Back</Link>
        </div>

        <div className={styles.stateMessage}>Rotations is available only for Washington and Capital City games.</div>
      </div>
    );
  }

  if (linkedGameId && !gameHydrated) {
    return <div className={styles.stateMessage}>Loading saved rotation chart…</div>;
  }

  return (
    <div className={`${styles.page} ${inGraphics ? styles.embeddedPage : ""} ${isTouchFillActive ? styles.touchFillLock : ""}`}>
      <div className={styles.topRow}>
        <Link className={styles.backButton} to={backUrl}>Back</Link>
        <div className={styles.controlsColumn}>
          <div className={styles.topRowActions}>
            {standalone ? (
              <>
                <Link className={styles.secondaryButton} to="/me?tab=graphics&graphic=rotations">
                  My Vault
                </Link>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={handleSaveToVault}
                  disabled={vaultSaving}
                >
                  {vaultSaving ? "Saving..." : "Save"}
                </button>
              </>
            ) : null}
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setExportModalOpen(true)}
            >
              Export PDF
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={undoLastLineupChange}
              disabled={!undoDepth}
            >
              Undo
            </button>
            <button type="button" className={styles.secondaryButton} onClick={() => setResetModalOpen(true)}>
              Reset Minutes
            </button>
          </div>
          <div className={styles.optionsWrap}>
            <button
              type="button"
              className={styles.optionsToggle}
              aria-expanded={optionsOpen}
              onClick={() => setOptionsOpen((current) => !current)}
            >
              <span className={styles.optionsBullet}>{optionsOpen ? "▾" : "▸"}</span>
              <span>Options</span>
            </button>
            {optionsOpen && (
              <div className={styles.optionsPanel}>
                <label className={styles.optionRow}>
                  <input
                    type="checkbox"
                    checked={versionDisplayOptions.hideNamesOnDuplicateRows}
                    onChange={(event) => updateActiveVersionOptions("hideNamesOnDuplicateRows", event.target.checked)}
                  />
                  <span>Hide Names on Duplicate Rows</span>
                </label>
                <label className={styles.optionRow}>
                  <input
                    type="checkbox"
                    checked={versionDisplayOptions.showFullLineups}
                    onChange={(event) => updateActiveVersionOptions("showFullLineups", event.target.checked)}
                  />
                  <span>Show Full Lineups on page</span>
                </label>
                <small className={styles.pdfOptionsHint}>Applies to exported PDFs.</small>
              </div>
            )}
          </div>
        </div>
      </div>

      {visibleSyncError ? (
        <div className={styles.stateMessage} style={{ marginBottom: 12 }}>
          Sync issue: {visibleSyncError}
        </div>
      ) : null}

      {standalone && vaultStatus ? (
        <div className={styles.vaultStatus}>{vaultStatus}</div>
      ) : null}

      {exportModalOpen && (
        <div className={styles.modalOverlay} onClick={() => setExportModalOpen(false)}>
          <div
            className={styles.modalCard}
            role="dialog"
            aria-modal="true"
            aria-labelledby="rotations-export-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="rotations-export-title" className={styles.modalTitle}>Export PDF</h3>
            <button type="button" className={styles.modalPrimary} onClick={() => handleExportPdf("single")}>
              Single Card
            </button>
            <button type="button" className={styles.modalPrimary} disabled={versionDisplayOptions.showFullLineups}
              onClick={() => handleExportPdf("double")}>
              Double Card
            </button>
            {versionDisplayOptions.showFullLineups && <p className={styles.stateMessage}>The second half is reserved for full lineups.</p>}
            <button type="button" className={styles.modalSecondary} onClick={() => setExportModalOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {multipleTarget && (
        <div className={styles.modalOverlay} onClick={() => setMultipleTarget(null)}>
          <div className={styles.modalCard} role="dialog" aria-modal="true" aria-labelledby="multiple-players-title"
            onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") setMultipleTarget(null); }}>
            <h3 id="multiple-players-title" className={styles.modalTitle}>Select multiple players</h3>
            {["First", "Second", "Third"].map((label, index) => (
              <label key={label} className={styles.multiPlayerField}>
                {label} player{index === 2 ? " (optional)" : ""}
                <select value={multipleTarget.players[index]} onChange={(event) => {
                  const value = event.target.value;
                  setMultipleTarget((current) => ({
                    ...current, players: current.players.map((name, i) => i === index ? value : name),
                  }));
                }}>
                  <option value="">{index === 2 ? "None" : "Choose a player"}</option>
                  {playerOptions.filter((name) => !multipleTarget.players.some((selected, i) => i !== index && selected === name)).map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </label>
            ))}
            <button type="button" className={styles.modalPrimary} disabled={multipleTarget.versionId !== activeVersionId || !multipleTarget.players.slice(0, 2).every(Boolean)} onClick={() => {
              const { quarter, minuteIndex, positionIndex, depthRow, players: selected } = multipleTarget;
              const value = selected.filter(Boolean).join(PLAYER_PAIR_SEPARATOR);
              if (depthRow === undefined) updateLineupCell(quarter, minuteIndex, positionIndex, value);
              else updateDepthCell(depthRow, positionIndex, value);
              setMultipleTarget(null);
            }}>Use selected players</button>
            <button type="button" className={styles.modalSecondary} onClick={() => setMultipleTarget(null)}>Cancel</button>
          </div>
        </div>
      )}

      {resetModalOpen && (
        <div className={styles.modalOverlay} onClick={() => setResetModalOpen(false)}>
          <div className={styles.modalCard} onClick={(event) => event.stopPropagation()}>
            <h3 className={styles.modalTitle}>Reset Minutes</h3>
            <button type="button" className={styles.modalPrimary} onClick={resetAll}>
              Reset All
            </button>
            <button type="button" className={styles.modalPrimary} onClick={resetToStarters}>
              Reset to Starters
            </button>
            <button type="button" className={styles.modalSecondary} onClick={() => setResetModalOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {copyMinutesTarget && (
        <div className={styles.modalOverlay} onClick={() => setCopyMinutesTarget(null)}>
          <div className={styles.modalCard} role="dialog" aria-modal="true" aria-labelledby="copy-quarter-title"
            onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") setCopyMinutesTarget(null); }}>
            <h3 id="copy-quarter-title" className={styles.modalTitle}>
              {copyMinutesTarget.destination ? `Replace Q${copyMinutesTarget.destination} Minutes?` : `Copy Q${copyMinutesTarget.quarter} Minutes`}
            </h3>
            {copyMinutesTarget.destination ? (<>
              <p>Q{copyMinutesTarget.destination} already has minutes selected. Are you sure you want to replace them with Q{copyMinutesTarget.quarter}’s minute pattern?</p>
              <button type="button" className={styles.modalPrimary} onClick={() => copyMinutesToQuarter(copyMinutesTarget.destination, true)}>Yes, Replace Minutes</button>
              <button type="button" className={styles.modalSecondary} autoFocus onClick={() => setCopyMinutesTarget(current => ({ ...current, destination: null }))}>Cancel</button>
            </>) : (<>
              <p>Copy this minute pattern to:</p>
              {QUARTERS.map(quarter => <button key={quarter} type="button" className={styles.modalPrimary}
                disabled={quarter === copyMinutesTarget.quarter} onClick={() => copyMinutesToQuarter(quarter)}>
                {quarterLabel(quarter)} Quarter
              </button>)}
              <button type="button" className={styles.modalSecondary} autoFocus onClick={() => setCopyMinutesTarget(null)}>Cancel</button>
            </>)}
          </div>
        </div>
      )}

      {confirmResetTarget && (
        <div className={styles.modalOverlay} onClick={closeResetConfirmation}>
          <div className={styles.modalCard} onClick={(event) => event.stopPropagation()}>
            <h3 className={styles.modalTitle}>
              {confirmResetTarget.type === "depth"
                ? "Reset Depth Chart?"
                : `Reset Q${confirmResetTarget.quarter} Minutes?`}
            </h3>
            <button type="button" className={styles.modalPrimary} onClick={confirmResetAction}>
              Yes, Reset
            </button>
            <button type="button" className={styles.modalSecondary} onClick={closeResetConfirmation}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {createVersionOpen && (
        <div className={styles.modalOverlay} onClick={() => setCreateVersionOpen(false)}>
          <div className={styles.modalCard} role="dialog" aria-modal="true" aria-labelledby="rotation-version-title"
            onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") setCreateVersionOpen(false); }}>
            <h3 id="rotation-version-title" className={styles.modalTitle}>Create New Version</h3>
            <input
              aria-label="Version name"
              className={styles.versionNameInput}
              value={createVersionName}
              onChange={(event) => setCreateVersionName(event.target.value)}
              placeholder="Version name"
            />
            <div className={styles.modalOptionRow}>
              <button
                type="button"
                className={styles.modalPrimary}
                onClick={() => void createVersion("blank")}
                disabled={!createVersionName.trim()}
              >
                Start From Blank
              </button>
              <button
                type="button"
                className={styles.modalPrimary}
                onClick={() => void createVersion("copy")}
                disabled={!createVersionName.trim()}
              >
                Copy Current Version
              </button>
            </div>
            {standalone ? (
              <label className={styles.modalCheckboxRow}>
                <input
                  type="checkbox"
                  checked={Boolean(createVersionPublic && canPublishPublicVersions)}
                  disabled={!canPublishPublicVersions}
                  onChange={(event) => setCreateVersionPublic(event.target.checked)}
                />
                <span>Public</span>
              </label>
            ) : null}
            <button type="button" className={styles.modalSecondary} onClick={() => setCreateVersionOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {deleteVersionTarget && (
        <div className={styles.modalOverlay} onClick={() => setDeleteVersionTarget(null)}>
          <div className={styles.modalCard} onClick={(event) => event.stopPropagation()}>
            <h3 className={styles.modalTitle}>{`Delete "${deleteVersionTarget.name}"?`}</h3>
            <button type="button" className={styles.modalPrimary} onClick={confirmDeleteVersion}>
              Yes, Delete
            </button>
            <button type="button" className={styles.modalSecondary} onClick={() => setDeleteVersionTarget(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {createSavedLineupTarget && (
        <div className={styles.modalOverlay} onClick={() => setCreateSavedLineupTarget(null)}>
          <div className={styles.modalCard} onClick={(event) => event.stopPropagation()}>
            <h3 className={styles.modalTitle}>Save Lineup</h3>
            <input
              className={styles.versionNameInput}
              value={savedLineupName}
              onChange={(event) => setSavedLineupName(event.target.value)}
              placeholder="Lineup name"
            />
            <button
              type="button"
              className={styles.modalPrimary}
              onClick={confirmCreateSavedLineup}
              disabled={!savedLineupName.trim()}
            >
              Save
            </button>
            <button type="button" className={styles.modalSecondary} onClick={() => setCreateSavedLineupTarget(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {deleteSavedLineupTarget && (
        <div className={styles.modalOverlay} onClick={() => setDeleteSavedLineupTarget(null)}>
          <div className={styles.modalCard} onClick={(event) => event.stopPropagation()}>
            <h3 className={styles.modalTitle}>{`Delete "${deleteSavedLineupTarget.name}"?`}</h3>
            <button type="button" className={styles.modalPrimary} onClick={confirmDeleteSavedLineup}>
              Yes, Delete
            </button>
            <button type="button" className={styles.modalSecondary} onClick={() => setDeleteSavedLineupTarget(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {depthCellConfirmTarget && (
        <div
          className={styles.modalOverlay}
          onClick={() => {
            clearDepthCellPress();
            setDepthCellConfirmTarget(null);
          }}
        >
          <div className={styles.modalCard} onClick={(event) => event.stopPropagation()}>
            <h3 className={styles.modalTitle}>
              Mark{" "}
              <span
                className={
                  depthCellConfirmTarget.mode === "active"
                    ? styles.activeConfirmWord
                    : styles.outConfirmWord
                }
              >
                {depthCellConfirmTarget.mode === "active" ? "ACTIVE" : "OUT"}
              </span>
              ?
            </h3>
            <button
              type="button"
              className={styles.modalPrimary}
              onClick={confirmDepthCellStateChange}
            >
              {depthCellConfirmTarget.mode === "active" ? "Mark ACTIVE?" : "OK"}
            </button>
            <button
              type="button"
              className={styles.modalSecondary}
              onClick={() => {
                clearDepthCellPress();
                setDepthCellConfirmTarget(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {savedLineupMenu && (
        <div
          ref={savedLineupMenuRef}
          className={styles.savedLineupMenu}
          style={{ top: savedLineupMenu.top, left: savedLineupMenu.left }}
        >
          {savedLineups.map((savedLineup) => (
            <div key={savedLineup.id} className={styles.savedLineupMenuRow}>
              <button
                type="button"
                className={styles.savedLineupMenuItem}
                onClick={() => {
                  applySavedLineupToRow(savedLineupMenu.quarter, savedLineupMenu.minuteIndex, savedLineup.players);
                  setSavedLineupMenu(null);
                }}
              >
                {savedLineup.name}
              </button>
              <button
                type="button"
                className={styles.savedLineupDeleteButton}
                onClick={() => setDeleteSavedLineupTarget(savedLineup)}
                aria-label={`Delete saved lineup ${savedLineup.name}`}
              >
                X
              </button>
            </div>
          ))}
          <button
            type="button"
            className={`${styles.savedLineupCreateButton} ${styles.savedLineupCreateButtonPrimary}`}
            onClick={() => openCreateSavedLineupModal({
              quarter: savedLineupMenu.quarter,
              minuteIndex: savedLineupMenu.minuteIndex,
            })}
          >
            Save Lineup
          </button>
          <button
            type="button"
            className={`${styles.savedLineupCreateButton} ${styles.savedLineupCreateButtonDanger}`}
            onClick={() => {
              clearLineupRow(savedLineupMenu.quarter, savedLineupMenu.minuteIndex);
              setSavedLineupMenu(null);
            }}
          >
            Clear Row
          </button>
        </div>
      )}

      <header className={styles.header}>
        <div className={styles.chartTitle}>

          {standalone ? (
            <input
              className={styles.titleInput}
              value={standaloneOpponentLine}
              onChange={(event) => {
                setStandaloneOpponentLine(event.target.value);
                customTitles?.set(customDraftKey, event.target.value);
                setVaultStatus("");
              }}
              aria-label="Opponent line"
            />
          ) : !inGraphics && (
            <h1 className={styles.title}>{opponentLine}</h1>
          )}
        </div>
        <div className={styles.versionGroup} role="group" aria-labelledby={versionLabelId}>
          <span className={styles.versionLabel} id={versionLabelId}>Version</span>
          <div className={styles.versionTabs}>
            {versionOptions.map((version) => {
              const isPublic = version.visibility === "public";
              const canDelete = version.id !== FINAL_VERSION_ID && !isPublic
                && (!standalone || !version.sourceRecordId || version.sourceRecordId === standaloneRecordId);
              return (
                <div key={version.id} className={styles.versionTab}>
                  <button type="button" className={styles.versionMenuItem} aria-pressed={version.id === activeVersionId}
                    disabled={!gameHydrated} onClick={() => setActiveVersionId(version.id)}>
                    {version.name}
                    {isPublic && <span className={styles.versionBadge}>Public</span>}
                  </button>
                  {canDelete && (
                    <button type="button" className={styles.versionDeleteButton} aria-label={`Delete version ${version.name}`}
                      disabled={!gameHydrated} onClick={() => setDeleteVersionTarget(version)}>
                      ×
                    </button>
                  )}
                </div>
              );
            })}
            <button type="button" className={styles.versionCreateButton} aria-label="Add rotation version"
              disabled={!gameHydrated} onClick={openCreateVersionModal}>+</button>
          </div>
        </div>
        {!standalone && <div className={styles.gameLineupActions}>
          {opponentTeam && <button type="button" className={styles.secondaryButton} onClick={() => setShowSubPatterns(true)}>
            {opponentTeam.teamCity || opponentTeam.teamName} Sub Patterns
          </button>}
          {Number(game?.gameStatus) >= 2 && <button type="button" className={styles.secondaryButton} aria-pressed={showActualLineups}
            onClick={() => setShowActualLineups(value => !value)}>Actual Lineups</button>}
        </div>}
      </header>
      {sectionPreferenceError && <p role="status">{sectionPreferenceError}</p>}
      {showSubPatterns && opponentTeam && <SubPatternsModal team={opponentTeam} game={game} regulationMinutes={periodMinuteCount} onClose={() => setShowSubPatterns(false)} />}

      <section className={styles.sheetSection}>
        <div className={styles.sectionHeaderRow}>
          <button type="button" className={styles.sectionHeaderButton} onClick={() => toggleSection("restrictions")}>
            Restrictions / Totals
          </button>
          <button
            type="button"
            className={styles.sectionHeaderAction}
            onClick={openPlayersEditor}
          >
            Edit Players
          </button>
        </div>
        {!collapsed.restrictions && (
          <table className={styles.totalsTable}>
            <thead>
              <tr>
                <th>Player</th>
                <th>Cap</th>
                <th>1st</th>
                <th>2nd</th>
                <th>3rd</th>
                <th>4th</th>
                <th>Tot</th>
              </tr>
            </thead>
            <tbody>
              {players.map((player) => {
                const name = normalizeName(player.display || player.name);
                const cap = Number(player.cap) || 0;
                const q1 = name ? (quarterCounts[1]?.[name] || 0) : 0;
                const q2 = name ? (quarterCounts[2]?.[name] || 0) : 0;
                const q3 = name ? (quarterCounts[3]?.[name] || 0) : 0;
                const q4 = name ? (quarterCounts[4]?.[name] || 0) : 0;
                const totalCount = name ? (totalCounts[name] || 0) : 0;
                let totalClassName = "";
                if (name && totalCount > cap) totalClassName = styles.overCapCell;
                else if (name && totalCount >= Math.max(0, cap - 5)) totalClassName = styles.nearCapCell;

                return (
                  <tr key={`totals-row-${player.id}`}>
                    <td className={styles.playerNameCell}>{player.display || player.name}</td>
                    <td>
                      <input
                        className={styles.capInput}
                        type="number"
                        min="0"
                        value={player.cap}
                        onChange={(event) => updatePlayerField(player.id, "cap", event.target.value)}
                        aria-label={`Cap for ${name || player.id}`}
                      />
                    </td>
                    <td>{q1}</td>
                    <td>{q2}</td>
                    <td>{q3}</td>
                    <td>{q4}</td>
                    <td className={totalClassName}>{totalCount}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td />
                <td className={quarterTotals[1] !== totalPerQuarter ? styles.badTotalCell : ""}>{quarterTotals[1]}</td>
                <td className={quarterTotals[2] !== totalPerQuarter ? styles.badTotalCell : ""}>{quarterTotals[2]}</td>
                <td className={quarterTotals[3] !== totalPerQuarter ? styles.badTotalCell : ""}>{quarterTotals[3]}</td>
                <td className={quarterTotals[4] !== totalPerQuarter ? styles.badTotalCell : ""}>{quarterTotals[4]}</td>
                <td className={allQuarterTotal !== totalPerQuarter * 4 ? styles.badTotalCell : ""}>{allQuarterTotal}</td>
              </tr>
            </tfoot>
          </table>
        )}
        {!collapsed.restrictions && hasPlayerPairs && (
          <p className={styles.totalsNote}>A multiple-player cell counts as one lineup slot. Individual minute totals include single-player cells.</p>
        )}
      </section>

      {playersOpen && (
        <div className={styles.modalOverlay}>
          <div className={`${styles.modalCard} ${styles.playersModalCard}`} onClick={(event) => event.stopPropagation()}>
            <div className={styles.playersModalHeader}>
              <h3 className={styles.playersModalTitle}>Edit Players</h3>
              <div className={styles.playersModalHeaderActions}>
                <button type="button" className={styles.playersModalCancel} onClick={cancelPlayersEditor}>Cancel</button>
                <button type="button" className={styles.playersModalDone} onClick={saveAllPlayerEdits}>Done</button>
              </div>
            </div>
            <div className={styles.playersGridHeader}>
              <span>Name</span>
              <span>Display</span>
              <span>Player ID</span>
              <span>Actions</span>
            </div>
            <div className={styles.playersRows}>
              {sortedPlayers.map((player) => {
                const draft = playerDrafts[player.id] || { name: player.name, display: player.display || player.name, personId: player.personId || "" };
                return (
                  <div key={player.id} className={styles.playersRow}>
                    <input
                      className={styles.playersTextInput}
                      value={draft.name}
                      onChange={(event) => setPlayerDrafts((current) => ({
                        ...current,
                        [player.id]: { ...draft, name: event.target.value },
                      }))}
                    />
                    <input
                      className={styles.playersTextInput}
                      value={draft.display}
                      onChange={(event) => setPlayerDrafts((current) => ({
                        ...current,
                        [player.id]: { ...draft, display: event.target.value },
                      }))}
                    />
                    <input
                      className={styles.playersTextInput}
                      value={draft.personId || ""}
                      onChange={(event) => setPlayerDrafts((current) => ({
                        ...current,
                        [player.id]: { ...draft, personId: event.target.value },
                      }))}
                      placeholder="e.g. 203078"
                    />
                    <div className={styles.playersRowActions}>
                      <button
                        type="button"
                        className={`${styles.playersIconButton} ${styles.playersIconDelete}`}
                        onClick={() => handleDeletePlayer(player.id)}
                        aria-label="Delete player"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })}
              <div className={styles.playersRow}>
                <input
                  className={styles.playersTextInput}
                  value={newPlayerDraft.name}
                  onChange={(event) => setNewPlayerDraft((current) => ({ ...current, name: event.target.value }))}
                  placeholder="Player name"
                />
                <input
                  className={styles.playersTextInput}
                  value={newPlayerDraft.display}
                  onChange={(event) => setNewPlayerDraft((current) => ({ ...current, display: event.target.value }))}
                  placeholder="Nickname / initials"
                />
                <input
                  className={styles.playersTextInput}
                  value={newPlayerDraft.personId || ""}
                  onChange={(event) => setNewPlayerDraft((current) => ({ ...current, personId: event.target.value }))}
                  placeholder="Player ID"
                />
                <div className={styles.playersRowActions}>
                  <button
                    type="button"
                    className={`${styles.playersIconButton} ${styles.playersIconSave}`}
                    onClick={handleAddPlayer}
                    aria-label="Add player"
                  >
                    ✓
                  </button>
                  <button
                    type="button"
                    className={`${styles.playersIconButton} ${styles.playersIconDelete}`}
                    onClick={() => setNewPlayerDraft({ name: "", display: "", personId: "" })}
                    aria-label="Clear new player"
                  >
                    ✕
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <section className={styles.sheetSection}>
        <div className={styles.sectionHeaderRow}>
          <button type="button" className={styles.sectionHeaderButton} onClick={() => toggleSection("depth")}>
            Depth Chart
          </button>
          {!standalone ? (
            <button
              type="button"
              className={styles.sectionHeaderAction}
              onClick={backUpDepthChartNow}
            >
              Sync
            </button>
          ) : null}
          <button
            type="button"
            className={styles.sectionHeaderAction}
            onClick={() => openResetConfirmation({ type: "depth" })}
          >
            Reset Depth Chart
          </button>
        </div>
        {!collapsed.depth && (
          <table className={`${styles.depthTable} ${hasPairedLineupCells(depthChart) ? styles.pairedNames : ""}`}>
            <thead>
              <tr>
                {POSITION_COLUMNS.map((position) => <th key={`depth-head-${position}`}>{position}</th>)}
              </tr>
            </thead>
            <tbody>
              {DEPTH_ROW_INDICES.map((rowIndex) => (
                <tr key={`depth-row-${rowIndex}`}>
                  {POSITION_COLUMNS.map((position) => {
                    const columnIndex = position - 1;
                    const value = depthChart[rowIndex]?.[columnIndex] || "";
                    const depthCell = parseDepthChartCell(value);
                    return (
                      <td
                        key={`depth-cell-${rowIndex}-${position}`}
                        className={depthCell.isOut ? styles.outDepthCell : ""}
                        onPointerDown={(event) => startDepthCellPress(event, rowIndex, columnIndex, value)}
                        onPointerUp={releaseDepthCellPress}
                        onPointerLeave={releaseDepthCellPress}
                        onPointerCancel={releaseDepthCellPress}
                        onPointerMove={moveDepthCellPress}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          openDepthCellConfirm(rowIndex, columnIndex, value);
                        }}
                      >
                        <select
                          className={`${styles.playerSelect} ${depthCell.isOut ? styles.outPlayerSelect : ""} ${splitLineupCell(depthCell.name).length > 1 ? styles.pairedCell : ""}`}
                          value={value}
                          onChange={(event) => {
                            const selectedValue = event.target.value;
                            if (selectedValue === MULTIPLE_PLAYERS_OPTION) {
                              const selected = splitLineupCell(depthCell.name).filter((name) => playerOptions.includes(name));
                              setMultipleTarget({
                                depthRow: rowIndex, positionIndex: columnIndex, versionId: activeVersionId,
                                players: [selected[0] || "", selected[1] || "", selected[2] || ""],
                              });
                            } else {
                              updateDepthCell(rowIndex, columnIndex, selectedValue);
                            }
                          }}
                          onMouseDown={(event) => {
                            if (event.button === 2) {
                              event.preventDefault();
                            }
                          }}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            openDepthCellConfirm(rowIndex, columnIndex, value);
                          }}
                        >
                          <option value={MULTIPLE_PLAYERS_OPTION}>*Multiple*</option>
                          {value && !playerOptions.includes(value) && (
                            <option value={value}>{depthCell.name}</option>
                          )}
                          <option value=""> </option>
                          {playerOptions.map((option) => (
                            <option key={`depth-${rowIndex}-${position}-${option}`} value={option}>
                              {option}
                            </option>
                          ))}
                        </select>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className={actualLineupsVisible ? styles.rotationComparison : undefined}>
      {QUARTERS.map((quarter) => {
        const sectionKey = `q${quarter}`;
        const pairedNames = hasPairedLineupCells(lineups[quarter]);
        return (
          <section key={quarter} className={`${styles.sheetSection} ${actualLineupsVisible ? styles.comparisonSection : ""}`}>
            <div className={styles.sectionHeaderRow}>
              <div className={styles.scriptQuarterControls}>
              <button type="button" className={`${styles.sectionHeaderButton} ${styles.quarterHeading}`} onClick={() => toggleSection(sectionKey)}>
                <span>{quarterLabel(quarter)} Quarter</span>
                <span className={styles.shiftDragHint}>Hold Shift + Drag to copy player cell</span>
              </button>
              <button type="button" className={`${styles.sectionHeaderAction} ${styles.copyMinutesButton}`}
                onClick={() => setCopyMinutesTarget({ quarter, versionId: activeVersionId, destination: null })}>
                Copy Minutes
              </button>
              <button
                type="button"
                className={`${styles.sectionHeaderAction} ${styles.resetMinutesButton}`}
                onClick={() => openResetConfirmation({ type: "quarter", quarter })}
              >
                {`Reset Q${quarter} Minutes`}
              </button>
              </div>
              {actualLineupsVisible && <div className={styles.actualPeriodTitle}>Actual Lineups · Q{quarter}</div>}
            </div>
            {!collapsed[sectionKey] && (
              <table className={`${styles.rotationTable} ${pairedNames ? styles.pairedNames : ""}`}>
                {actualLineupsVisible && <colgroup><col span={6} style={{ width: "8%" }} /><col style={{ width: "2%" }} /><col style={{ width: "3.5%" }} /><col style={{ width: "2.5%" }} /><col span={5} style={{ width: "8.8%" }} /></colgroup>}
                <thead>
                  <tr>
                    <th>Time</th>
                    {POSITION_COLUMNS.map((position) => <th key={`pos-${quarter}-${position}`}>{position}</th>)}
                    {actualLineupsVisible && <><th className={styles.comparisonGap} aria-hidden="true" /><th>Time</th><th>+/−</th>{POSITION_COLUMNS.map(position => <th key={`actual-pos-${position}`}>{position}</th>)}</>}
                  </tr>
                </thead>
                <tbody>
                  {minuteLabels.map((minute, minuteIndex) => {
                    const rowValues = lineups[quarter]?.[minuteIndex] || [];
                    const previousRowValues = getPreviousRowValues(quarter, minuteIndex);
                    const nextRowValues = getNextRowValues(quarter, minuteIndex);

                    return (
                      <tr key={`minute-row-${quarter}-${minute}`}>
                        <td
                          className={styles.minuteCell}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            openSavedLineupMenu(quarter, minuteIndex, event.currentTarget.getBoundingClientRect());
                          }}
                          onPointerDown={(event) => startSavedLineupPress(event, quarter, minuteIndex)}
                          onPointerUp={() => cancelSavedLineupPress()}
                          onPointerLeave={() => cancelSavedLineupPress()}
                          onPointerCancel={() => cancelSavedLineupPress()}
                          onPointerMove={(event) => {
                            if (!savedLineupPressRef.current.timerId) return;
                            const dx = Math.abs(event.clientX - savedLineupPressRef.current.startX);
                            const dy = Math.abs(event.clientY - savedLineupPressRef.current.startY);
                            if (dx > 8 || dy > 8) cancelSavedLineupPress();
                          }}
                        >
                          {minute}
                        </td>
                        {POSITION_COLUMNS.map((position) => {
                          const positionIndex = position - 1;
                          const cellState = getQuarterCellState({
                            rowValues,
                            previousRowValues,
                            nextRowValues,
                            positionIndex,
                            hideNamesOnDuplicateRows: false,
                            minuteIndex,
                            minuteCount: minuteLabels.length,
                          });

                          const showDragFeedback = isInFillPreviewRange(dragFillPreview, quarter, minuteIndex, positionIndex);
                          const cellClassName = [
                            cellState.hasDuplicate && cellState.value ? styles.duplicateCell : "",
                            !cellState.hideName && cellState.isSubOut ? styles.subOutCell : "",
                            cellState.isSubIn ? styles.subInCell : "",
                            cellState.hideName ? styles.stintContinuation : "",
                            cellState.hideName && !showDragFeedback ? styles.hiddenNameCell : "",
                            (showDragFeedback || isInFillPreviewRange(touchPreview, quarter, minuteIndex, positionIndex)) ? styles.fillPreviewCell : "",
                          ].filter(Boolean).join(" ");

                          return (
                            <td
                              key={`lineup-cell-${quarter}-${minute}-${position}`}
                              className={cellClassName}
                              data-quarter={quarter}
                              data-minute-index={minuteIndex}
                              data-position-index={positionIndex}
                              onPointerDown={(event) => startLineupDrag(event, quarter, minuteIndex, positionIndex, cellState.normalizedValue)}
                              onPointerMove={moveLineupDrag}
                              onPointerUp={(event) => {
                                moveLineupDrag(event);
                                finishLineupDrag(event, true);
                              }}
                              onPointerCancel={(event) => finishLineupDrag(event, false)}
                              onLostPointerCapture={(event) => finishLineupDrag(event, false)}
                              onTouchStart={(event) => {
                                if (touchFillRef.current.active) return;
                                if (!cellState.normalizedValue) return;
                                const touch = event.touches?.[0];
                                if (!touch) return;
                                clearTouchFillTimer();
                                touchFillRef.current.startTouchX = touch.clientX;
                                touchFillRef.current.startTouchY = touch.clientY;
                                touchFillRef.current.quarter = quarter;
                                touchFillRef.current.value = cellState.normalizedValue;
                                touchFillRef.current.originMinuteIndex = minuteIndex;
                                touchFillRef.current.originPositionIndex = positionIndex;
                                touchFillRef.current.endMinuteIndex = minuteIndex;
                                touchFillRef.current.endPositionIndex = positionIndex;
                                touchFillRef.current.timerId = window.setTimeout(() => {
                                  touchFillRef.current.active = true;
                                  setIsTouchFillActive(true);
                                  touchFillRef.current.timerId = null;
                                  setTouchPreview({
                                    quarter,
                                    startMinuteIndex: minuteIndex,
                                    startPositionIndex: positionIndex,
                                    endMinuteIndex: minuteIndex,
                                    endPositionIndex: positionIndex,
                                  });
                                }, LONG_PRESS_DURATION_MS);
                              }}
                              onTouchMove={(event) => {
                                const touch = event.touches?.[0];
                                if (!touch) return;

                                if (!touchFillRef.current.active) {
                                  const dx = Math.abs(touch.clientX - touchFillRef.current.startTouchX);
                                  const dy = Math.abs(touch.clientY - touchFillRef.current.startTouchY);
                                  if (dx > TOUCH_FILL_MOVE_TOLERANCE_PX || dy > TOUCH_FILL_MOVE_TOLERANCE_PX) clearTouchFillTimer();
                                  return;
                                }

                                event.preventDefault();
                                updateTouchFillTarget(touch.clientX, touch.clientY);
                              }}
                              onTouchEnd={(event) => {
                                if (touchFillRef.current.active) {
                                  event.preventDefault();
                                  commitTouchFill();
                                }
                                stopTouchFill();
                              }}
                              onTouchCancel={() => {
                                stopTouchFill();
                              }}
                            >
                              <select
                                className={`${styles.playerSelect} ${splitLineupCell(cellState.value).length > 1 ? styles.pairedCell : ""}`}
                                value={cellState.value}
                                title={cellState.value || undefined}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  if (value === MULTIPLE_PLAYERS_OPTION) {
                                    const selected = splitLineupCell(cellState.value).filter((name) => playerOptions.includes(name));
                                    setMultipleTarget({ quarter, minuteIndex, positionIndex, versionId: activeVersionId, players: [selected[0] || "", selected[1] || "", selected[2] || ""] });
                                  } else {
                                    updateLineupCell(quarter, minuteIndex, positionIndex, value);
                                  }
                                }}
                              >
                                <option value={MULTIPLE_PLAYERS_OPTION}>*Multiple*</option>
                                <option value=""> </option>
                                {cellState.value && !playerOptions.includes(cellState.value) && <option value={cellState.value}>{cellState.value}</option>}
                                {playerOptions.map((option) => (
                                  <option key={`${quarter}-${minute}-${position}-${option}`} value={option}>
                                    {option}
                                  </option>
                                ))}
                              </select>
                            </td>
                          );
                        })}
                        {actualLineupsVisible && <td className={styles.comparisonGap} aria-hidden="true" />}
                        {actualLineupsVisible && minuteIndex === 0 && <td colSpan={7} rowSpan={periodMinuteCount} className={styles.actualTimelineCell}>
                          <ActualLineups data={actualLineupData} quarter={quarter} periodMinutes={periodMinuteCount} lineups={lineups} players={players}
                            depthChart={depthChart} roster={rosterData[String(actualLineupData.teamId)] || []} />
                        </td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
      {actualLineupsVisible && (actualMinutesQuery.data?.periods || []).filter(period => Number(period.period) > 4).map(period => (
        <section key={`actual-ot-${period.period}`} className={`${styles.sheetSection} ${styles.comparisonSection}`}>
          <div className={styles.sectionHeaderRow}><div className={styles.scriptQuarterControls}><span className={styles.actualPeriodTitle}>OT{period.period - 4} · No scripted overtime chart</span></div><div className={styles.actualPeriodTitle}>Actual Lineups · OT{period.period - 4}</div></div>
          <table className={styles.rotationTable}>
            <colgroup><col span={6} style={{ width: "8%" }} /><col style={{ width: "2%" }} /><col style={{ width: "3.5%" }} /><col style={{ width: "2.5%" }} /><col span={5} style={{ width: "8.8%" }} /></colgroup>
            <thead><tr><th>Time</th>{POSITION_COLUMNS.map(position => <th key={position}>{position}</th>)}<th className={styles.comparisonGap} aria-hidden="true" /><th>Time</th><th>+/−</th>{POSITION_COLUMNS.map(position => <th key={`actual-${position}`}>{position}</th>)}</tr></thead>
            <tbody>{[5,4,3,2,1].map((minute, index) => <tr key={minute}><td>{minute}</td>{POSITION_COLUMNS.map(position => <td key={position} />)}<td className={styles.comparisonGap} aria-hidden="true" />
              {index === 0 && <td colSpan={7} rowSpan={5} className={styles.actualTimelineCell}><ActualLineups data={actualLineupData} quarter={Number(period.period)} periodMinutes={5} lineups={lineups} players={players} depthChart={depthChart} roster={rosterData[String(actualLineupData.teamId)] || []} /></td>}
            </tr>)}</tbody>
          </table>
        </section>
      ))}
      </div>
    </div>
  );
}
