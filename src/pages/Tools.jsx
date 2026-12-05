import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchCurrentGLeagueRosters,
  fetchCurrentNbaRosters,
  fetchNbaMatchupDefaults,
  teamLogoUrl,
} from "../api.js";
import { useAuth } from "../auth/useAuth.js";
import { resolveFeatureAccess } from "../featureAccess.js";
import {
  deleteGraphicHeadshot,
  getGraphicHeadshotPublicUrl,
  uploadGraphicHeadshot,
  uploadLegacyGraphicHeadshot,
} from "../graphicHeadshotStorage.js";
import {
  GLEAGUE_TEAMS,
  getLeagueTeam,
  getNbaTeamRoster,
  NBA_TEAMS,
} from "../data/nbaTeams.js";
import { useGamesByDate } from "../queries.js";
import {
  deleteSavedToolRecord,
  deleteSavedToolRecordRemote,
  getSavedToolRecord,
  getSavedToolRecordRemote,
  saveToolRecord,
  saveToolRecordRemote,
  TOOL_RECORD_TYPES,
} from "../toolVault.js";
import {
  buildLateGameStrategyState,
  evaluateLateGameStrategy,
} from "../lateGameStrategy.js";
import { requestPregameScoutingPacket } from "../pregameScoutingData.js";
import {
  buildMarginRange,
  buildDefaultStrategyOverrides,
  buildStrategyOverrideDraft,
  getMarginOptionLabel,
} from "../components/lateGamePanelHelpers.js";
import { exportMatchupGraphic, renderMatchupGraphicCanvas } from "./matchupGraphicExport.js";
import GraphicPlayerEditor from "../components/GraphicPlayerEditor.jsx";
import {applyGraphicPlayerOverride,graphicPlayerOverrideKey,normalizeGraphicPlayerOverrideMap} from "../graphicPlayerOverrides.js";
import { requestCustomDashboardRequest } from "../customRequestsData.js";
import {
  GRAPHIC_TOOL_TABS,
  COACHING_TOOL_TABS,
  normalizeCoachingToolTab,
  TOOL_TABS,
  isGraphicToolTab,
  normalizeGraphicToolTab,
} from "../toolNavigation.js";
import {
  buildMatchupGraphicLineupFromDraft,
  buildMatchupGraphicLineupMap,
  getDefaultMatchupGraphicTeamId,
  getMatchupGraphicLineupKey,
  listRemoteMatchupGraphicLineups,
  saveRemoteMatchupGraphicLineups,
  swapMatchupGraphicPlayerSelection,
} from "../matchupGraphicLineups.js";
import { buildMatchupDefaultLineupMap } from "../matchupDefaultLineups.js";
import { findWashingtonOpponentTeamId } from "../matchupGameDefaults.js";
import { resolvePersonnelFamilyName } from "../personnelGraphic.js";
import { reconcileRosterPlayerFields } from "../rosterReconciliation.js";
import { formatDateInputInTimeZone } from "../utils.js";
import styles from "./Tools.module.css";

const PlaycallTracking = lazy(() => import("./PlaycallTracking.jsx"));

const DepthChartGraphicAdmin = lazy(() => import("./DepthChartGraphicAdmin.jsx"));
const CoverageGraphicAdmin = lazy(() => import("./CoverageGraphicAdmin.jsx"));
const Coverages2 = lazy(() => import("./Coverages2.jsx"));
const RefereeGraphicAdmin = lazy(() => import("./RefereeGraphicAdmin.jsx"));
const TableGraphicAdmin = lazy(() => import("./TableGraphicAdmin.jsx"));
const AnalyticsReport = lazy(() => import("./AnalyticsReport.jsx"));
const LateGameMatrixPanel = lazy(() => import("../components/LateGameMatrixPanel.jsx"));
const PersonnelGraphicAdmin = lazy(() => import("./PersonnelGraphicAdmin.jsx"));
const PreGame = lazy(() => import("./PreGame.jsx"));
const Rotations = lazy(() => import("./Rotations.jsx"));
const VisualDrillGenerator = lazy(() => import("./VisualDrillGenerator.jsx"));

const EMPTY_PLAYER_IDS = Array(5).fill("");
const CUSTOM_PLAYER_VALUE = "__custom__";
const WIZARDS_TEAM_ID = "1610612764";
const CAPITAL_CITY_TEAM_ID = "1612709928";
const CURRENT_ROSTER_STALE_TIME_MS = 5 * 60 * 1000;
const PREVIOUS_GAME_OPTIONS = Array.from({ length: 20 }, (_, index) => index + 1);

function buildEmptyDraft() {
  return {
    league: "nba",
    nbaCup: false,
    leftTeamId: "",
    rightTeamId: "",
    leftPlayerIds: [...EMPTY_PLAYER_IDS],
    rightPlayerIds: [...EMPTY_PLAYER_IDS],
    leftCustomPlayers: buildEmptyCustomPlayers(),
    rightCustomPlayers: buildEmptyCustomPlayers(),
    playerGraphicOverrides: {},
    logoTeamId: "",
  };
}

function buildEmptyCustomPlayer() {
  return {
    jerseyNum: "",
    lastName: "",
    headshotDataUrl: "",
    headshotUrl: "",
    headshotStoragePath: "",
  };
}

function buildEmptyCustomPlayers() {
  return EMPTY_PLAYER_IDS.map(() => buildEmptyCustomPlayer());
}

function normalizeTeamScopes(teamScopes) {
  return new Set(
    (Array.isArray(teamScopes) ? teamScopes : [])
      .map((value) => String(value || "").trim().toLowerCase().replace(/\s+/g, "_"))
      .filter(Boolean)
  );
}

function buildDefaultDraftForLeague(league, teamScopes) {
  const normalizedLeague = league === "gleague" ? "gleague" : "nba";
  const scopes = normalizeTeamScopes(teamScopes);
  const nextDraft = {
    ...buildEmptyDraft(),
    league: normalizedLeague,
  };
  const defaultTeamId = getDefaultMatchupGraphicTeamId(normalizedLeague, [...scopes]);
  if (defaultTeamId) {
    nextDraft.leftTeamId = defaultTeamId;
    nextDraft.logoTeamId = defaultTeamId;
  }

  return nextDraft;
}

function buildDefaultDraftForProfile(profile) {
  const scopes = normalizeTeamScopes(profile?.team_scopes);
  return buildDefaultDraftForLeague("nba", scopes);
}

function buildDefaultScoutingDraftForProfile(profile) {
  const scopes = normalizeTeamScopes(profile?.team_scopes);
  const league = scopes.has("capital_city") && !scopes.has("washington") ? "gleague" : "nba";
  return {
    league,
    teamId: "",
    rangeMode: "games",
    previousGames: "5",
    startDate: "",
    endDate: "",
  };
}

function hydrateScoutingPayload(payload, fallbackDraft) {
  const draftSource = payload?.scoutingDraft && typeof payload.scoutingDraft === "object"
    ? payload.scoutingDraft
    : payload;
  return {
    league: String(draftSource?.league || fallbackDraft?.league || "nba").trim() === "gleague" ? "gleague" : "nba",
    teamId: String(draftSource?.teamId || "").trim(),
    rangeMode: String(draftSource?.rangeMode || fallbackDraft?.rangeMode || "games").trim() === "dates" ? "dates" : "games",
    previousGames: String(draftSource?.previousGames || fallbackDraft?.previousGames || "5").trim() || "5",
    startDate: String(draftSource?.startDate || "").trim(),
    endDate: String(draftSource?.endDate || "").trim(),
  };
}

function buildScoutingRangeLabel(draft) {
  const mode = String(draft?.rangeMode || "games").trim() === "dates" ? "dates" : "games";
  if (mode === "dates") {
    const startDate = String(draft?.startDate || "").trim();
    const endDate = String(draft?.endDate || "").trim();
    if (startDate && endDate) return `${startDate} to ${endDate}`;
    return "Custom Date Range";
  }
  const previousGames = Math.min(20, Math.max(1, Number.parseInt(String(draft?.previousGames || "5"), 10) || 5));
  return `Previous ${previousGames} Game${previousGames === 1 ? "" : "s"}`;
}

function buildScoutingRecordTitle(draft) {
  const league = String(draft?.league || "nba").trim() === "gleague" ? "gleague" : "nba";
  const team = getLeagueTeam(draft?.teamId, league);
  const teamLabel = team?.fullName || "Team";
  return `${teamLabel} Scouting Packet · ${buildScoutingRangeLabel(draft)}`;
}

function buildLateGameToolSetup(profile) {
  const scopes = normalizeTeamScopes(profile?.team_scopes);
  if (scopes.has("washington")) {
    return { league: "nba", awayTeamId: WIZARDS_TEAM_ID, homeTeamId: "" };
  }
  if (scopes.has("capital_city")) {
    return { league: "gleague", awayTeamId: CAPITAL_CITY_TEAM_ID, homeTeamId: "" };
  }
  return { league: "nba", awayTeamId: "", homeTeamId: "" };
}

function isDraftBlank(draft) {
  if (!draft || typeof draft !== "object") return true;
  const leftPlayerIds = Array.isArray(draft.leftPlayerIds) ? draft.leftPlayerIds : [];
  const rightPlayerIds = Array.isArray(draft.rightPlayerIds) ? draft.rightPlayerIds : [];
  const customPlayerValues = [
    ...(Array.isArray(draft.leftCustomPlayers) ? draft.leftCustomPlayers : []),
    ...(Array.isArray(draft.rightCustomPlayers) ? draft.rightCustomPlayers : []),
  ];
  return !String(draft.leftTeamId || "").trim() &&
    !String(draft.rightTeamId || "").trim() &&
    !String(draft.logoTeamId || "").trim() &&
    !leftPlayerIds.some((value) => String(value || "").trim()) &&
    !rightPlayerIds.some((value) => String(value || "").trim()) &&
    !customPlayerValues.some((player) => (
      String(player?.jerseyNum || "").trim() ||
      String(player?.lastName || "").trim() ||
      String(player?.headshotDataUrl || player?.headshotUrl || "").trim()
    ));
}

function hydrateDraftPayload(payload, fallbackDraft) {
  const normalizedLeague = String(payload?.league || fallbackDraft?.league || "nba").trim() === "gleague" ? "gleague" : "nba";
  return {
    league: normalizedLeague,
    nbaCup: payload?.nbaCup === true,
    leftTeamId: String(payload?.leftTeamId || "").trim() || String(fallbackDraft?.leftTeamId || "").trim(),
    rightTeamId: String(payload?.rightTeamId || "").trim(),
    leftPlayerIds: [...EMPTY_PLAYER_IDS].map((_, index) => String(payload?.leftPlayerIds?.[index] || "").trim()),
    rightPlayerIds: [...EMPTY_PLAYER_IDS].map((_, index) => String(payload?.rightPlayerIds?.[index] || "").trim()),
    leftCustomPlayers: hydrateCustomPlayers(payload?.leftCustomPlayers),
    rightCustomPlayers: hydrateCustomPlayers(payload?.rightCustomPlayers),
    playerGraphicOverrides: normalizeGraphicPlayerOverrideMap(payload?.playerGraphicOverrides),
    logoTeamId: String(payload?.logoTeamId || "").trim() || String(fallbackDraft?.logoTeamId || "").trim(),
  };
}

function hydrateCustomPlayers(value) {
  return EMPTY_PLAYER_IDS.map((_, index) => {
    const player = Array.isArray(value) && value[index] && typeof value[index] === "object" ? value[index] : {};
    const headshotStoragePath = String(player?.headshotStoragePath || "").trim();
    return {
      jerseyNum: String(player?.jerseyNum || player?.number || "").trim(),
      lastName: String(player?.lastName || player?.familyName || player?.fullName || "").trim(),
      headshotDataUrl: String(player?.headshotDataUrl || "").trim(),
      headshotUrl: getGraphicHeadshotPublicUrl(headshotStoragePath) || String(player?.headshotUrl || "").trim(),
      headshotStoragePath,
    };
  });
}

function serializeCustomPlayers(value) {
  return hydrateCustomPlayers(value).map((player) => ({
    jerseyNum: player.jerseyNum,
    lastName: player.lastName,
    headshotStoragePath: player.headshotStoragePath,
  }));
}

function serializeMatchupDraft(draft) {
  return {
    ...draft,
    leftCustomPlayers: serializeCustomPlayers(draft?.leftCustomPlayers),
    rightCustomPlayers: serializeCustomPlayers(draft?.rightCustomPlayers),
  };
}

async function migrateLegacyMatchupHeadshots(draft, userId) {
  let nextDraft = { ...draft };
  for (const side of ["left", "right"]) {
    const key = `${side}CustomPlayers`;
    const players = hydrateCustomPlayers(nextDraft[key]);
    for (let index = 0; index < players.length; index += 1) {
      const player = players[index];
      if (!player.headshotDataUrl || player.headshotStoragePath) continue;
      const uploaded = await uploadLegacyGraphicHeadshot({
        userId,
        dataUrl: player.headshotDataUrl,
        toolType: "matchup",
        slotKey: `${draft.league}-${side}-${index}`,
      });
      players[index] = {
        ...player,
        headshotDataUrl: "",
        headshotUrl: uploaded.publicUrl,
        headshotStoragePath: uploaded.storagePath,
      };
    }
    nextDraft = { ...nextDraft, [key]: players };
  }
  return nextDraft;
}

function teamDisplayCode(team) {
  const explicitCode = String(team?.tricode || team?.teamAbbreviation || "").trim();
  if (explicitCode) return explicitCode.toUpperCase();
  return String(team?.fullName || "Match-Up")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0])
    .join("")
    .slice(0, 4)
    .toUpperCase();
}

function buildDraftTitle(draft) {
  const league = String(draft?.league || "nba").trim() === "gleague" ? "gleague" : "nba";
  const leftTeam = getLeagueTeam(draft?.leftTeamId, league);
  const rightTeam = getLeagueTeam(draft?.rightTeamId, league);
  if (leftTeam && rightTeam) {
    return `${teamDisplayCode(leftTeam)} vs ${teamDisplayCode(rightTeam)} Match-Up`;
  }
  if (leftTeam || rightTeam) {
    return `${teamDisplayCode(leftTeam || rightTeam) || (league === "gleague" ? "G League" : "NBA")} Match-Up`;
  }
  return league === "gleague" ? "G League Match-Up Draft" : "NBA Match-Up Draft";
}

function formatPlayerOption(player) {
  const jersey = String(player?.jerseyNum || "").trim().replace(/^#+\s*/, "");
  return `${jersey ? `#${jersey}` : "#--"} ${player.fullName}`.trim();
}

function parseSortableNumeric(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  if (/^-?\d+(?:\.\d+)?\/-?\d+(?:\.\d+)?$/.test(raw)) {
    const [left, right] = raw.split("/").map(Number);
    return (left * 10000) + right;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const timestamp = Date.parse(`${raw}T00:00:00Z`);
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  if (/^-?\d+\s+games?$/i.test(raw)) {
    return Number(raw.replace(/[^0-9.-]/g, ""));
  }
  if (/^-?\d+\s*-\s*-?\d+$/.test(raw)) {
    const [wins, losses] = raw.split("-").map((part) => Number(part.trim()));
    return (wins * 1000) - losses;
  }
  return null;
}

function compareSortableValues(left, right) {
  const leftNumeric = parseSortableNumeric(left);
  const rightNumeric = parseSortableNumeric(right);

  if (leftNumeric !== null && rightNumeric !== null) {
    return leftNumeric - rightNumeric;
  }

  return String(left ?? "").localeCompare(String(right ?? ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function buildCustomMatchupPlayer(customPlayer, index, teamId) {
  const lastName = String(customPlayer?.lastName || "").trim();
  if (!lastName) return null;
  return {
    personId: `custom-matchup-${teamId || "team"}-${index}`,
    firstName: "",
    familyName: lastName,
    fullName: lastName,
    jerseyNum: String(customPlayer?.jerseyNum || "").trim(),
    teamId: String(teamId || "").trim(),
    headshotDataUrl: String(customPlayer?.headshotDataUrl || "").trim(),
    headshotUrl: String(customPlayer?.headshotUrl || "").trim(),
  };
}

function resolveSelectedPlayers(playerIds, roster, customPlayers, teamId, league, overrides) {
  const playersById = new Map((roster || []).map((player) => [player.personId, player]));
  return [...EMPTY_PLAYER_IDS].map((_, index) => {
    const playerId = String(playerIds?.[index] || "").trim();
    if (playerId === CUSTOM_PLAYER_VALUE) {
      return buildCustomMatchupPlayer(customPlayers?.[index], index, teamId);
    }
    return applyGraphicPlayerOverride(playersById.get(playerId) || null,
      overrides?.[graphicPlayerOverrideKey(league,teamId,playerId)]);
  });
}

function draftSideHasPlayerEdits(draft, side) {
  const playerIds = Array.isArray(draft?.[`${side}PlayerIds`]) ? draft[`${side}PlayerIds`] : [];
  const customPlayers = Array.isArray(draft?.[`${side}CustomPlayers`]) ? draft[`${side}CustomPlayers`] : [];
  return playerIds.some((value) => String(value || "").trim()) || customPlayers.some((player) => (
    String(player?.jerseyNum || "").trim()
    || String(player?.lastName || "").trim()
    || String(player?.headshotDataUrl || "").trim()
    || String(player?.headshotUrl || "").trim()
  ));
}

function draftSideCanApplyLineup(draft, side, lineup) {
  if (!lineup) return false;
  const playerIds = Array.isArray(draft?.[`${side}PlayerIds`]) ? draft[`${side}PlayerIds`] : [];
  const customPlayers = Array.isArray(draft?.[`${side}CustomPlayers`]) ? draft[`${side}CustomPlayers`] : [];
  const hasCustomEdits = customPlayers.some((player) => (
    String(player?.jerseyNum || "").trim()
    || String(player?.lastName || "").trim()
    || String(player?.headshotDataUrl || "").trim()
    || String(player?.headshotUrl || "").trim()
  ));
  if (hasCustomEdits) return false;
  const existingIds = [...EMPTY_PLAYER_IDS].map((_, index) => String(playerIds?.[index] || "").trim());
  if (existingIds.every((value) => !value)) return true;
  const lineupIds = [...EMPTY_PLAYER_IDS].map((_, index) => String(lineup.playerIds?.[index] || "").trim());
  const existingCount = existingIds.filter(Boolean).length;
  const lineupCount = lineupIds.filter(Boolean).length;
  if (lineupCount <= existingCount) return false;
  return existingIds.every((value, index) => !value || value === lineupIds[index]);
}

function applyTeamLineupToDraftSide(draft, side, lineup) {
  if (!lineup) return draft;
  return {
    ...draft,
    [`${side}PlayerIds`]: [...EMPTY_PLAYER_IDS].map((_, index) => (
      String(lineup.playerIds?.[index] || "").trim()
    )),
    [`${side}CustomPlayers`]: hydrateCustomPlayers(lineup.customPlayers),
  };
}

function mergeSharedLineupPlayersIntoRosterMap(rosterMap, lineupMap, league) {
  const next = Object.fromEntries(
    Object.entries(rosterMap || {}).map(([teamId, players]) => [teamId, [...(players || [])]])
  );
  Object.values(lineupMap || {}).forEach((lineup) => {
    if (lineup?.league !== league || !lineup?.teamId) return;
    const teamPlayers = next[lineup.teamId] || [];
    const knownIds = new Set(teamPlayers.map((player) => String(player?.personId || "").trim()).filter(Boolean));
    (lineup.players || []).forEach((player) => {
      const personId = String(player?.personId || "").trim();
      if (!personId || knownIds.has(personId)) return;
      teamPlayers.push(player);
      knownIds.add(personId);
    });
    next[lineup.teamId] = teamPlayers;
  });
  return next;
}

function getPreferredTeamLineup(league, teamId, sharedLineupMap, defaultLineupMap) {
  const key = getMatchupGraphicLineupKey(league, teamId);
  return sharedLineupMap?.[key] || (league === "nba" ? defaultLineupMap?.[key] : null);
}

function buildStrategyToolTeam(team) {
  if (!team) return null;
  return {
    teamId: String(team.teamId || "").trim(),
    teamTricode: String(team.tricode || team.teamTricode || "").trim().toUpperCase(),
    teamName: String(team.nickname || team.teamName || team.fullName || "").trim(),
    score: 0,
  };
}

function ToolColumn({
  columnId,
  teamId,
  teams,
  playerIds,
  rosterMap,
  customPlayers,
  onTeamChange,
  onPlayerChange,
  onCustomPlayerChange,
  onCustomHeadshotChange,
  league,
  playerGraphicOverrides,
  onGraphicPlayerChange,
  userId,
}) {
  const roster = useMemo(() => rosterMap[String(teamId || "")] || [], [rosterMap, teamId]);

  return (
    <section className={styles.toolColumn}>
      <label className={styles.field}>
        <select aria-label={`${columnId} team`} className={styles.select} value={teamId} onChange={(event) => onTeamChange(event.target.value)}>
          <option value="">Team</option>
          {teams.map((team) => (
            <option key={team.teamId} value={team.teamId}>{team.fullName}</option>
          ))}
        </select>
      </label>

      <div className={styles.playerFields}>
        {Array.from({ length: 5 }, (_, index) => {
          const currentId = playerIds[index] || "";
          const isCustom = currentId === CUSTOM_PLAYER_VALUE;
          const customPlayer = customPlayers?.[index] || buildEmptyCustomPlayer();
          return (
            <div key={`${columnId}-player-${index}`} className={styles.matchupPlayerSlot}>
              <label className={styles.field}>
                <select
                  className={styles.select}
                  value={currentId}
                  aria-label={`${columnId} player slot ${index + 1}`}
                  onChange={(event) => onPlayerChange(index, event.target.value)}
                  disabled={!teamId}
                >
                  <option value="">Player</option>
                  {roster.map((player) => (
                    <option
                      key={player.personId}
                      value={player.personId}
                    >
                      {formatPlayerOption(applyGraphicPlayerOverride(player, playerGraphicOverrides?.[graphicPlayerOverrideKey(league,teamId,player.personId)]))}
                    </option>
                  ))}
                  <option value={CUSTOM_PLAYER_VALUE}>Custom</option>
                </select>
              </label>
              {isCustom ? (
                <div className={styles.matchupCustomFields}>
                  {!customPlayer.headshotDataUrl && !customPlayer.headshotUrl ? <span role="status">Headshot missing — exports blank</span> : null}
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Number</span>
                    <input
                      className={styles.select}
                      value={customPlayer.jerseyNum}
                      onChange={(event) => onCustomPlayerChange(index, { jerseyNum: event.target.value })}
                      inputMode="numeric"
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Last name</span>
                    <input
                      className={styles.select}
                      value={customPlayer.lastName}
                      onChange={(event) => onCustomPlayerChange(index, { lastName: event.target.value })}
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Headshot PNG</span>
                    <input
                      className={styles.select}
                      type="file"
                      accept="image/png"
                      onChange={(event) => onCustomHeadshotChange(index, event.target.files?.[0] || null)}
                    />
                  </label>
                </div>
              ) : currentId && roster.find(player=>player.personId===currentId) ? (
                <GraphicPlayerEditor
                  key={graphicPlayerOverrideKey(league,teamId,currentId)}
                  player={roster.find(player=>player.personId===currentId)}
                  value={playerGraphicOverrides?.[graphicPlayerOverrideKey(league,teamId,currentId)]}
                  onChange={value=>onGraphicPlayerChange(graphicPlayerOverrideKey(league,teamId,currentId),value)}
                  userId={userId}
                  toolType="matchup"
                  slotKey={graphicPlayerOverrideKey(league,teamId,currentId)}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default function Tools({ section = "tools" }) {
  const [playcallsEditing, setPlaycallsEditing] = useState(false);
  const matchupPreviewRef = useRef(null);
  const { accountsEnabled, user, profile, hasFeature, isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const defaultDraft = useMemo(() => buildDefaultDraftForProfile(profile), [profile]);
  const defaultScoutingDraft = useMemo(() => buildDefaultScoutingDraftForProfile(profile), [profile]);
  const [draft, setDraft] = useState(defaultDraft);
  const [recordId, setRecordId] = useState("");
  const [saveStatus, setSaveStatus] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [scoutingDraft, setScoutingDraft] = useState(defaultScoutingDraft);
  const [scoutingRecordId, setScoutingRecordId] = useState("");
  const [scoutingSaveStatus, setScoutingSaveStatus] = useState("");
  const [scoutingBusyAction, setScoutingBusyAction] = useState("");
  const [scoutingLoading, setScoutingLoading] = useState(false);
  const [scoutingError, setScoutingError] = useState("");
  const [scoutingResult, setScoutingResult] = useState(null);
  const defaultLateGameSetup = useMemo(() => buildLateGameToolSetup(profile), [profile]);
  const [lateGameSetup, setLateGameSetup] = useState(defaultLateGameSetup);
  const [lateGameVantageTeamId, setLateGameVantageTeamId] = useState("");
  const [lateGameOverrides, setLateGameOverrides] = useState(() => buildDefaultStrategyOverrides());
  const [lateGameManualOpen, setLateGameManualOpen] = useState(false);
  const [lateGameOverrideDraft, setLateGameOverrideDraft] = useState(() => buildStrategyOverrideDraft(null));
  const [customPrompt, setCustomPrompt] = useState("");
  const [customRequestLoading, setCustomRequestLoading] = useState(false);
  const [customRequestError, setCustomRequestError] = useState("");
  const [customRequestResult, setCustomRequestResult] = useState(null);
  const [customTableSort, setCustomTableSort] = useState({ table: "", column: "", direction: "asc" });

  const { tools: canUseTools, graphics: canUseGraphics } = resolveFeatureAccess({ accountsEnabled, hasFeature });
  const canUseAdminTools = !accountsEnabled || isAdmin;
  const isGraphicsRoute = section === "graphics";
  const canUseSection = isGraphicsRoute ? canUseGraphics : canUseTools;
  const vaultUserId = user?.id || (!accountsEnabled ? "guest" : "");
  const draftParam = String(params.get("draft") || "").trim();
  const packetParam = String(params.get("packet") || "").trim();
  const dateInput = String(params.get("d") || "").trim() || formatDateInputInTimeZone(new Date(), "America/New_York");
  const rawTab = String(params.get("tab") || "").trim();
  const rawGraphic = String(params.get("graphic") || "").trim();
  const activeTab = isGraphicsRoute
    ? TOOL_TABS.GRAPHICS
    : rawTab === TOOL_TABS.GRAPHICS
      ? TOOL_TABS.GRAPHICS
    : normalizeCoachingToolTab(rawTab);
  const legacyGraphicTab = isGraphicToolTab(rawTab)
    ? rawTab
    : "";
  const activeGraphic = isGraphicToolTab(rawGraphic) ? rawGraphic : legacyGraphicTab;
  const draftLeague = draft.league === "gleague" ? "gleague" : "nba";
  const graphicsNeedBothLeagues = activeTab === TOOL_TABS.GRAPHICS
    && [TOOL_TABS.PERSONNEL, TOOL_TABS.DEPTH_CHART].includes(activeGraphic);
  const needsNbaRosters = canUseSection && (
    graphicsNeedBothLeagues
    || (activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.TABLE)
    || (activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.MATCHUP && draftLeague === "nba")
    || (activeTab === TOOL_TABS.SCOUTING && scoutingDraft.league !== "gleague")
  );
  const needsGLeagueRosters = canUseSection && (
    graphicsNeedBothLeagues
    || (activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.MATCHUP && draftLeague === "gleague")
    || (activeTab === TOOL_TABS.SCOUTING && scoutingDraft.league === "gleague")
  );
  const needsSharedMatchupLineups = canUseSection
    && activeTab === TOOL_TABS.GRAPHICS
    && activeGraphic === TOOL_TABS.MATCHUP;
  const nbaMatchupDefaultTeamIds = useMemo(() => (
    draftLeague === "nba"
      ? [...new Set([draft.leftTeamId, draft.rightTeamId].map((value) => String(value || "").trim()).filter(Boolean))]
      : []
  ), [draft.leftTeamId, draft.rightTeamId, draftLeague]);
  const nbaRosterTeamIds = useMemo(() => (
    activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.TABLE
      ? [WIZARDS_TEAM_ID]
      : activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.MATCHUP && draftLeague === "nba"
        ? nbaMatchupDefaultTeamIds
        : []
  ), [activeGraphic, activeTab, draftLeague, nbaMatchupDefaultTeamIds]);
  const needsWizardsOpponentDefault = needsSharedMatchupLineups && draftLeague === "nba" && !draftParam;
  const { data: selectedDateGames = [] } = useGamesByDate(dateInput, {
    enabled: needsWizardsOpponentDefault,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const nbaTeamIds = useMemo(() => new Set(NBA_TEAMS.map((team) => team.teamId)), []);
  const wizardsOpponentTeamId = useMemo(
    () => findWashingtonOpponentTeamId(selectedDateGames, nbaTeamIds),
    [nbaTeamIds, selectedDateGames]
  );
  const { data: remoteNbaRostersPayload, isError: remoteNbaRostersError, isLoading: remoteNbaRostersLoading } = useQuery({
    queryKey: ["tools-current-nba-rosters", nbaRosterTeamIds],
    queryFn: ({ signal }) => fetchCurrentNbaRosters({ teamIds: nbaRosterTeamIds, signal }),
    enabled: needsNbaRosters,
    staleTime: CURRENT_ROSTER_STALE_TIME_MS,
    retry: 1,
  });
  const { data: remoteGLeagueRostersPayload, isError: remoteGLeagueRostersError, isLoading: remoteGLeagueRostersLoading } = useQuery({
    queryKey: ["tools-current-gleague-rosters"],
    queryFn: ({ signal }) => fetchCurrentGLeagueRosters({ signal }),
    enabled: needsGLeagueRosters,
    staleTime: CURRENT_ROSTER_STALE_TIME_MS,
    retry: 1,
  });
  const {
    data: sharedMatchupLineups = [],
    error: sharedMatchupLineupsError,
  } = useQuery({
    queryKey: ["matchup-graphic-team-lineups"],
    queryFn: listRemoteMatchupGraphicLineups,
    enabled: needsSharedMatchupLineups,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const sharedMatchupLineupMap = useMemo(
    () => buildMatchupGraphicLineupMap(sharedMatchupLineups),
    [sharedMatchupLineups]
  );
  const {
    data: nbaMatchupDefaultsPayload,
    error: nbaMatchupDefaultsError,
  } = useQuery({
    queryKey: ["nba-matchup-defaults", nbaMatchupDefaultTeamIds],
    queryFn: ({ signal }) => fetchNbaMatchupDefaults({ teamIds: nbaMatchupDefaultTeamIds, signal }),
    enabled: needsSharedMatchupLineups && draftLeague === "nba" && nbaMatchupDefaultTeamIds.length > 0,
    staleTime: 2 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const nbaRosterMap = useMemo(() => {
    const remoteTeams = remoteNbaRostersPayload?.teams && typeof remoteNbaRostersPayload.teams === "object"
      ? remoteNbaRostersPayload.teams
      : {};
    const next = {};
    NBA_TEAMS.forEach((team) => {
      const fallbackRoster = getNbaTeamRoster(team.teamId);
      const remoteRoster = Array.isArray(remoteTeams?.[team.teamId]?.players)
        ? remoteTeams[team.teamId].players.map((player) => {
          const fullName = String(player?.fullName || "").trim();
          return {
          personId: String(player?.personId || "").trim(),
          firstName: String(player?.firstName || "").trim(),
          familyName: resolvePersonnelFamilyName(player?.familyName, fullName),
          fullName,
          jerseyNum: String(player?.jerseyNum || "").trim(),
          teamId: String(player?.teamId || team.teamId).trim() || team.teamId,
        }; }).filter((player) => player.personId && player.fullName)
        : [];
      next[team.teamId] = reconcileRosterPlayerFields(remoteRoster, fallbackRoster);
    });
    return next;
  }, [remoteNbaRostersPayload]);

  const nbaRosterFallbackTeamIds = useMemo(() => new Set(NBA_TEAMS
    .filter((team) => !Array.isArray(remoteNbaRostersPayload?.teams?.[team.teamId]?.players)
      || remoteNbaRostersPayload.teams[team.teamId].players.length === 0)
    .map((team) => team.teamId)), [remoteNbaRostersPayload]);

  const gLeagueRosterMap = useMemo(() => {
    const remoteTeams = remoteGLeagueRostersPayload?.teams && typeof remoteGLeagueRostersPayload.teams === "object"
      ? remoteGLeagueRostersPayload.teams
      : {};
    const next = {};
    GLEAGUE_TEAMS.forEach((team) => {
      next[team.teamId] = Array.isArray(remoteTeams?.[team.teamId]?.players)
        ? remoteTeams[team.teamId].players.map((player) => ({
          personId: String(player?.personId || "").trim(),
          firstName: String(player?.firstName || "").trim(),
          familyName: String(player?.familyName || "").trim(),
          fullName: String(player?.fullName || "").trim(),
          jerseyNum: String(player?.jerseyNum || "").trim(),
          teamId: String(player?.teamId || team.teamId).trim() || team.teamId,
        })).filter((player) => player.personId && player.fullName)
        : [];
    });
    return next;
  }, [remoteGLeagueRostersPayload]);

  const gLeagueRosterFallbackTeamIds = useMemo(() => new Set(GLEAGUE_TEAMS
    .filter((team) => !Array.isArray(remoteGLeagueRostersPayload?.teams?.[team.teamId]?.players)
      || remoteGLeagueRostersPayload.teams[team.teamId].players.length === 0)
    .map((team) => team.teamId)), [remoteGLeagueRostersPayload]);

  const league = draftLeague;
  const availableTeams = league === "gleague" ? GLEAGUE_TEAMS : NBA_TEAMS;
  const scoutingLeague = scoutingDraft.league === "gleague" ? "gleague" : "nba";
  const scoutingTeams = scoutingLeague === "gleague" ? GLEAGUE_TEAMS : NBA_TEAMS;
  const selectedScoutingTeam = useMemo(
    () => getLeagueTeam(scoutingDraft.teamId, scoutingLeague),
    [scoutingDraft.teamId, scoutingLeague]
  );
  const baseRosterMap = league === "gleague" ? gLeagueRosterMap : nbaRosterMap;
  const rosterMap = useMemo(
    () => mergeSharedLineupPlayersIntoRosterMap(baseRosterMap, sharedMatchupLineupMap, league),
    [baseRosterMap, league, sharedMatchupLineupMap]
  );
  const nbaMatchupDefaultLineupMap = useMemo(
    () => buildMatchupDefaultLineupMap(nbaMatchupDefaultsPayload, rosterMap, "nba"),
    [nbaMatchupDefaultsPayload, rosterMap]
  );
  const leftRoster = useMemo(() => rosterMap[String(draft.leftTeamId || "")] || [], [draft.leftTeamId, rosterMap]);
  const rightRoster = useMemo(() => rosterMap[String(draft.rightTeamId || "")] || [], [draft.rightTeamId, rosterMap]);
  const leftTeam = useMemo(() => getLeagueTeam(draft.leftTeamId, league), [draft.leftTeamId, league]);
  const rightTeam = useMemo(() => getLeagueTeam(draft.rightTeamId, league), [draft.rightTeamId, league]);
  const lateGameLeague = lateGameSetup.league === "gleague" ? "gleague" : "nba";
  const lateGameTeams = lateGameLeague === "gleague" ? GLEAGUE_TEAMS : NBA_TEAMS;
  const lateGameAwayTeam = useMemo(
    () => buildStrategyToolTeam(getLeagueTeam(lateGameSetup.awayTeamId, lateGameLeague)),
    [lateGameLeague, lateGameSetup.awayTeamId]
  );
  const lateGameHomeTeam = useMemo(
    () => buildStrategyToolTeam(getLeagueTeam(lateGameSetup.homeTeamId, lateGameLeague)),
    [lateGameLeague, lateGameSetup.homeTeamId]
  );
  const selectedLeftPlayers = useMemo(
    () => resolveSelectedPlayers(draft.leftPlayerIds, leftRoster, draft.leftCustomPlayers, draft.leftTeamId, draft.league, draft.playerGraphicOverrides),
    [draft.leftCustomPlayers, draft.leftPlayerIds, draft.leftTeamId, leftRoster, draft.league, draft.playerGraphicOverrides]
  );
  const selectedRightPlayers = useMemo(
    () => resolveSelectedPlayers(draft.rightPlayerIds, rightRoster, draft.rightCustomPlayers, draft.rightTeamId, draft.league, draft.playerGraphicOverrides),
    [draft.rightCustomPlayers, draft.rightPlayerIds, draft.rightTeamId, rightRoster, draft.league, draft.playerGraphicOverrides]
  );
  const exportReady = Boolean(
    leftTeam &&
    rightTeam &&
    (draft.nbaCup || draft.logoTeamId) &&
    selectedLeftPlayers.every(Boolean) &&
    selectedRightPlayers.every(Boolean)
  );

  useEffect(() => {
    if (activeTab !== TOOL_TABS.GRAPHICS || activeGraphic !== TOOL_TABS.MATCHUP) return undefined;
    let cancelled = false;
    const initialPreviewCanvas = matchupPreviewRef.current;
    if (initialPreviewCanvas) {
      const initialContext = initialPreviewCanvas.getContext("2d");
      initialContext.fillStyle = "#000000";
      initialContext.fillRect(0, 0, initialPreviewCanvas.width, initialPreviewCanvas.height);
    }

    renderMatchupGraphicCanvas({
      league,
      nbaCup: draft.nbaCup,
      leftPlayers: selectedLeftPlayers,
      rightPlayers: selectedRightPlayers,
      logoTeamId: draft.logoTeamId,
      width: 960,
      height: 540,
    }).then((renderedCanvas) => {
      const previewCanvas = matchupPreviewRef.current;
      if (cancelled || !previewCanvas) return;
      const context = previewCanvas.getContext("2d");
      context.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
      context.drawImage(renderedCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
    }).catch((error) => {
      if (!cancelled) console.error("Failed to render match-up preview.", error);
    });

    return () => {
      cancelled = true;
    };
  }, [activeGraphic, activeTab, draft.logoTeamId, draft.nbaCup, league, selectedLeftPlayers, selectedRightPlayers]);

  useEffect(() => {
    if (!lateGameAwayTeam?.teamId || !lateGameHomeTeam?.teamId) return;
    const current = String(lateGameVantageTeamId || "").trim();
    if (current === String(lateGameAwayTeam.teamId) || current === String(lateGameHomeTeam.teamId)) return;
    setLateGameVantageTeamId(String(lateGameAwayTeam.teamId));
  }, [lateGameAwayTeam?.teamId, lateGameHomeTeam?.teamId, lateGameVantageTeamId]);

  const lateGameStrategyResult = useMemo(() => {
    if (!lateGameAwayTeam || !lateGameHomeTeam) {
      return {
        strategyState: null,
        strategyEvaluation: {
          status: "inactive",
          headline: "Late Game Strategy unavailable",
          summary: "Select both teams to start the Late Game Matrix tool.",
          notes: [],
          blindSpots: [],
        },
      };
    }

    const simulationGame = {
      gameStatus: 3,
      period: 4,
      gameClock: "PT30S",
      awayTeam: lateGameAwayTeam,
      homeTeam: lateGameHomeTeam,
      playByPlayActions: [],
    };
    const strategyState = buildLateGameStrategyState({
      game: simulationGame,
      vantageTeamId: lateGameVantageTeamId || lateGameAwayTeam.teamId,
      awayFouls: 0,
      homeFouls: 0,
      awayTimeoutsRemaining: 0,
      homeTimeoutsRemaining: 0,
      manualOverrides: lateGameOverrides,
    });

    return {
      strategyState,
      strategyEvaluation: evaluateLateGameStrategy(strategyState),
    };
  }, [lateGameAwayTeam, lateGameHomeTeam, lateGameOverrides, lateGameVantageTeamId]);
  const { strategyState: lateGameStrategyState, strategyEvaluation: lateGameStrategyEvaluation } = lateGameStrategyResult;
  const lateGameStrategyRangeRecommendations = useMemo(() => {
    if (!lateGameStrategyState?.manualOverrides?.scoreDiffRange) return [];
    const margins = buildMarginRange(lateGameStrategyState.manualOverrides.scoreDiff, lateGameStrategyState.manualOverrides.scoreDiffEnd);
    if (margins.length <= 1 || !lateGameAwayTeam || !lateGameHomeTeam) return [];
    return margins.map((margin) => {
      const simulationGame = {
        gameStatus: 3,
        period: 4,
        gameClock: "PT30S",
        awayTeam: lateGameAwayTeam,
        homeTeam: lateGameHomeTeam,
        playByPlayActions: [],
      };
      const strategyState = buildLateGameStrategyState({
        game: simulationGame,
        vantageTeamId: lateGameVantageTeamId || lateGameAwayTeam.teamId,
        awayFouls: 0,
        homeFouls: 0,
        awayTimeoutsRemaining: 0,
        homeTimeoutsRemaining: 0,
        manualOverrides: {
          ...lateGameOverrides,
          scoreDiff: String(margin),
          scoreDiffRange: false,
          scoreDiffEnd: "",
        },
      });
      const recommendation = evaluateLateGameStrategy(strategyState);
      return {
        key: `${margin}:${recommendation?.recommendation?.ruleId || recommendation?.status || "na"}`,
        margin,
        marginLabel: getMarginOptionLabel(margin),
        recommendation: recommendation.recommendation || recommendation,
      };
    });
  }, [
    lateGameAwayTeam,
    lateGameHomeTeam,
    lateGameOverrides,
    lateGameStrategyState?.manualOverrides?.scoreDiff,
    lateGameStrategyState?.manualOverrides?.scoreDiffEnd,
    lateGameStrategyState?.manualOverrides?.scoreDiffRange,
    lateGameVantageTeamId,
  ]);

  useEffect(() => {
    let cancelled = false;

    async function loadDraft() {
      if (!draftParam || !vaultUserId) {
        if (cancelled) return;
        setRecordId("");
        setDraft((current) => (isDraftBlank(current) ? defaultDraft : current));
        setSaveStatus((current) => (String(current || "").startsWith("Loaded ") ? "" : current));
        return;
      }

      let savedRecord = null;
      try {
        savedRecord = accountsEnabled && user?.id
          ? await getSavedToolRecordRemote(user.id, draftParam)
          : getSavedToolRecord(vaultUserId, draftParam);
      } catch (error) {
        console.error("Failed to load remote tool draft, falling back to local storage.", error);
        savedRecord = getSavedToolRecord(vaultUserId, draftParam);
      }

      if (cancelled) return;

      if (!savedRecord?.payload) {
        setRecordId("");
        setDraft(defaultDraft);
        setSaveStatus("");
        return;
      }

      setRecordId(savedRecord.id);
      setDraft(hydrateDraftPayload(savedRecord.payload, defaultDraft));
      setSaveStatus(`Loaded ${savedRecord.title}`);
    }

    loadDraft();

    return () => {
      cancelled = true;
    };
  }, [accountsEnabled, defaultDraft, draftParam, user?.id, vaultUserId]);

  useEffect(() => {
    if (draftParam) return;
    setDraft((current) => (isDraftBlank(current) ? defaultDraft : current));
  }, [defaultDraft, draftParam]);

  useEffect(() => {
    if (draftParam || !wizardsOpponentTeamId) return;
    setDraft((current) => {
      if (current.league !== "nba") return current;
      if (String(current.leftTeamId || "").trim() !== WIZARDS_TEAM_ID) return current;
      if (String(current.rightTeamId || "").trim()) return current;
      if (draftSideHasPlayerEdits(current, "right")) return current;

      let next = {
        ...current,
        rightTeamId: wizardsOpponentTeamId,
        rightPlayerIds: [...EMPTY_PLAYER_IDS],
        rightCustomPlayers: buildEmptyCustomPlayers(),
      };
      const lineup = getPreferredTeamLineup(
        "nba",
        wizardsOpponentTeamId,
        sharedMatchupLineupMap,
        nbaMatchupDefaultLineupMap
      );
      if (lineup) next = applyTeamLineupToDraftSide(next, "right", lineup);
      return next;
    });
  }, [draftParam, nbaMatchupDefaultLineupMap, sharedMatchupLineupMap, wizardsOpponentTeamId]);

  useEffect(() => {
    if (draftParam) return;
    setDraft((current) => {
      let next = current;
      ["left", "right"].forEach((side) => {
        const teamId = String(next?.[`${side}TeamId`] || "").trim();
        if (!teamId) return;
        const lineup = getPreferredTeamLineup(
          next.league,
          teamId,
          sharedMatchupLineupMap,
          nbaMatchupDefaultLineupMap
        );
        if (!draftSideCanApplyLineup(next, side, lineup)) return;
        if (lineup) next = applyTeamLineupToDraftSide(next, side, lineup);
      });
      return next;
    });
  }, [draftParam, nbaMatchupDefaultLineupMap, sharedMatchupLineupMap]);

  useEffect(() => {
    let cancelled = false;

    async function loadPacket() {
      if (!canUseAdminTools || !packetParam || !vaultUserId) {
        if (cancelled) return;
        setScoutingRecordId("");
        setScoutingDraft(defaultScoutingDraft);
        setScoutingResult(null);
        setScoutingSaveStatus("");
        setScoutingError("");
        return;
      }

      let savedRecord = null;
      try {
        savedRecord = accountsEnabled && user?.id
          ? await getSavedToolRecordRemote(user.id, packetParam)
          : getSavedToolRecord(vaultUserId, packetParam);
      } catch (error) {
        console.error("Failed to load remote scouting packet, falling back to local storage.", error);
        savedRecord = getSavedToolRecord(vaultUserId, packetParam);
      }

      if (cancelled) return;

      if (!savedRecord?.payload) {
        setScoutingRecordId("");
        setScoutingDraft(defaultScoutingDraft);
        setScoutingResult(null);
        setScoutingSaveStatus("");
        setScoutingError("");
        return;
      }

      setScoutingRecordId(savedRecord.id);
      setScoutingDraft(hydrateScoutingPayload(savedRecord.payload, defaultScoutingDraft));
      setScoutingResult(savedRecord.payload?.scoutingResult || savedRecord.payload?.packetResult || null);
      setScoutingSaveStatus(`Loaded ${savedRecord.title}`);
      setScoutingError("");
    }

    loadPacket();

    return () => {
      cancelled = true;
    };
  }, [accountsEnabled, canUseAdminTools, defaultScoutingDraft, packetParam, user?.id, vaultUserId]);

  useEffect(() => {
    if (!canUseAdminTools || packetParam) return;
    setScoutingDraft((current) => (current?.teamId || scoutingResult ? current : defaultScoutingDraft));
  }, [canUseAdminTools, defaultScoutingDraft, packetParam, scoutingResult]);

  useEffect(() => {
    setCustomTableSort({ table: "", column: "", direction: "asc" });
  }, [customRequestResult]);

  useEffect(() => {
    setLateGameSetup((current) => (
      current.awayTeamId || current.homeTeamId ? current : defaultLateGameSetup
    ));
  }, [defaultLateGameSetup]);

  const handleTeamChange = (side, nextTeamId) => {
    setDraft((current) => {
      const next = {
        ...current,
        [`${side}TeamId`]: nextTeamId,
        [`${side}PlayerIds`]: [...EMPTY_PLAYER_IDS],
        [`${side}CustomPlayers`]: buildEmptyCustomPlayers(),
      };
      const lineup = getPreferredTeamLineup(
        current.league,
        nextTeamId,
        sharedMatchupLineupMap,
        nbaMatchupDefaultLineupMap
      );
      return lineup ? applyTeamLineupToDraftSide(next, side, lineup) : next;
    });
    setSaveStatus("");
  };

  const handlePlayerChange = (side, index, nextPlayerId) => {
    setDraft((current) => {
      const key = `${side}PlayerIds`;
      const nextIds = swapMatchupGraphicPlayerSelection(current[key], index, nextPlayerId);
      return {
        ...current,
        [key]: nextIds,
      };
    });
    setSaveStatus("");
  };

  const handleGraphicPlayerChange = (key, value) => {
    setDraft(current => ({...current, playerGraphicOverrides: {
      ...normalizeGraphicPlayerOverrideMap(current.playerGraphicOverrides), [key]: value,
    }}));
    setSaveStatus("");
  };

  const handleCustomPlayerChange = (side, index, patch) => {
    setDraft((current) => {
      const key = `${side}CustomPlayers`;
      const currentPlayers = hydrateCustomPlayers(current[key]);
      currentPlayers[index] = {
        ...currentPlayers[index],
        ...patch,
      };
      return {
        ...current,
        [key]: currentPlayers,
      };
    });
    setSaveStatus("");
  };

  const handleCustomHeadshotChange = async (side, index, file) => {
    const currentPlayer = hydrateCustomPlayers(draft[`${side}CustomPlayers`])[index];
    if (!file) {
      try {
        await deleteGraphicHeadshot(user?.id, currentPlayer?.headshotStoragePath);
      } catch (error) {
        setSaveStatus(error?.message || "Unable to remove the previous headshot.");
        return;
      }
      handleCustomPlayerChange(side, index, {
        headshotDataUrl: "",
        headshotUrl: "",
        headshotStoragePath: "",
      });
      return;
    }
    try {
      setSaveStatus("Uploading headshot...");
      const uploaded = await uploadGraphicHeadshot({
        userId: user?.id,
        file,
        toolType: "matchup",
        slotKey: `${draft.league}-${side}-${index}`,
        previousPath: currentPlayer?.headshotStoragePath,
      });
      handleCustomPlayerChange(side, index, {
        headshotDataUrl: "",
        headshotUrl: uploaded.publicUrl,
        headshotStoragePath: uploaded.storagePath,
      });
      setSaveStatus(uploaded.cleanupWarning || "");
    } catch (error) {
      setSaveStatus(error?.message || "Unable to load headshot.");
    }
  };

  const handleLeagueChange = (nextLeague) => {
    const normalizedLeague = nextLeague === "gleague" ? "gleague" : "nba";
    const next = buildDefaultDraftForLeague(normalizedLeague, profile?.team_scopes);
    const lineup = getPreferredTeamLineup(
      normalizedLeague,
      next.leftTeamId,
      sharedMatchupLineupMap,
      nbaMatchupDefaultLineupMap
    );
    setDraft(lineup ? applyTeamLineupToDraftSide(next, "left", lineup) : next);
    setSaveStatus("");
  };

  const updateScoutingDraft = (patch) => {
    setScoutingDraft((current) => ({
      ...current,
      ...patch,
    }));
    setScoutingResult(null);
    setScoutingError("");
    setScoutingSaveStatus("");
  };

  const handleToolTabChange = (nextTab) => {
    if (playcallsEditing && nextTab !== TOOL_TABS.PLAYCALLS
      && !window.confirm("Discard unpublished playcall edits and switch tools?")) return;
    const normalized = nextTab === TOOL_TABS.GRAPHICS
      ? TOOL_TABS.GRAPHICS
    : normalizeCoachingToolTab(nextTab);
    const nextParams = new URLSearchParams(params);
    nextParams.set("tab", normalized);
    if (normalized === TOOL_TABS.GRAPHICS && !nextParams.get("graphic")) {
      nextParams.delete("graphic");
    }
    setParams(nextParams, { replace: true });
  };

  const handleGraphicTabChange = (nextGraphic) => {
    const normalized = normalizeGraphicToolTab(nextGraphic);
    const nextParams = new URLSearchParams(params);
    nextParams.set("tab", TOOL_TABS.GRAPHICS);
    nextParams.set("graphic", normalized);
    setParams(nextParams, { replace: true });
  };

  const handleLateGameLeagueChange = (nextLeague) => {
    const normalizedLeague = nextLeague === "gleague" ? "gleague" : "nba";
    setLateGameSetup({
      league: normalizedLeague,
      awayTeamId: "",
      homeTeamId: "",
    });
    setLateGameVantageTeamId("");
    setLateGameOverrides(buildDefaultStrategyOverrides());
    setLateGameManualOpen(false);
    setLateGameOverrideDraft(buildStrategyOverrideDraft(null));
  };

  const handleLateGameTeamChange = (side, nextTeamId) => {
    setLateGameSetup((current) => ({
      ...current,
      [`${side}TeamId`]: nextTeamId,
    }));
  };

  const applyLateGameManualSituationOverride = () => {
    setLateGameOverrides((prev) => ({
      ...prev,
      period: lateGameOverrideDraft.period,
      clock: lateGameOverrideDraft.clock,
      scoreDiff: lateGameOverrideDraft.scoreDiff,
      scoreDiffRange: Boolean(lateGameOverrideDraft.scoreDiffRange),
      scoreDiffEnd: lateGameOverrideDraft.scoreDiffRange ? lateGameOverrideDraft.scoreDiffEnd : "",
      possessionTeamId: lateGameOverrideDraft.possessionTeamId,
      ourTimeouts: lateGameOverrideDraft.ourTimeouts,
      opponentTimeouts: lateGameOverrideDraft.opponentTimeouts,
      ourFouls: lateGameOverrideDraft.ourFouls,
      opponentFouls: lateGameOverrideDraft.opponentFouls,
    }));
  };

  const clearLateGameOverrides = () => {
    setLateGameOverrides(buildDefaultStrategyOverrides());
    setLateGameOverrideDraft(buildStrategyOverrideDraft(lateGameStrategyState));
  };

  const handleGenerateScoutingPacket = async () => {
    if (!scoutingDraft.teamId || scoutingLoading || scoutingBusyAction) return;
    if (scoutingDraft.rangeMode === "dates" && (!scoutingDraft.startDate || !scoutingDraft.endDate)) return;

    setScoutingLoading(true);
    setScoutingError("");
    setScoutingSaveStatus("");
    try {
      const result = await requestPregameScoutingPacket({
        teamId: scoutingDraft.teamId,
        mode: scoutingDraft.rangeMode,
        gameCount: Number.parseInt(scoutingDraft.previousGames, 10) || 5,
        startDate: scoutingDraft.startDate,
        endDate: scoutingDraft.endDate,
      });
      setScoutingResult(result);
    } catch (error) {
      console.error("Failed to generate pre-game scouting packet.", error);
      setScoutingError(error?.message || "Unable to generate the scouting packet.");
    } finally {
      setScoutingLoading(false);
    }
  };

  const handleRunCustomRequest = async () => {
    const prompt = String(customPrompt || "").trim();
    if (!prompt || customRequestLoading) return;

    setCustomRequestLoading(true);
    setCustomRequestError("");
    try {
      const result = await requestCustomDashboardRequest({ prompt });
      setCustomRequestResult(result);
    } catch (error) {
      console.error("Failed to run custom dashboard request.", error);
      setCustomRequestError(error?.message || "Unable to complete the custom request.");
    } finally {
      setCustomRequestLoading(false);
    }
  };

  const handleResetCustomRequest = () => {
    setCustomPrompt("");
    setCustomRequestError("");
    setCustomRequestResult(null);
  };

  const sortedRequestGroups = useMemo(() => {
    const groups = Array.isArray(customRequestResult?.result?.groups) ? customRequestResult.result.groups : [];
    if (!groups.length || customTableSort.table !== "groups" || !customTableSort.column) return groups;

    const direction = customTableSort.direction === "desc" ? -1 : 1;
    return [...groups].sort((left, right) => {
      const leftValue = customTableSort.column === "group"
        ? left.label
        : customTableSort.column === "value"
          ? left.displayValue
          : customTableSort.column === "games"
            ? left.sampleSize
            : customTableSort.column === "record"
              ? `${left.wins}-${left.losses}`
              : customTableSort.column === "avg"
                ? left.averageDisplayValue
                : left.totalDisplayValue;
      const rightValue = customTableSort.column === "group"
        ? right.label
        : customTableSort.column === "value"
          ? right.displayValue
          : customTableSort.column === "games"
            ? right.sampleSize
            : customTableSort.column === "record"
              ? `${right.wins}-${right.losses}`
              : customTableSort.column === "avg"
                ? right.averageDisplayValue
                : right.totalDisplayValue;
      const comparison = compareSortableValues(leftValue, rightValue);
      if (comparison !== 0) return comparison * direction;
      return String(left.label || "").localeCompare(String(right.label || ""));
    });
  }, [customRequestResult, customTableSort]);

  const sortedRequestTableRows = useMemo(() => {
    const rows = Array.isArray(customRequestResult?.result?.table?.rows) ? customRequestResult.result.table.rows : [];
    if (!rows.length || customTableSort.table !== "game-table" || !customTableSort.column) return rows;

    const direction = customTableSort.direction === "desc" ? -1 : 1;
    return [...rows].sort((left, right) => {
      const comparison = compareSortableValues(left.values?.[customTableSort.column], right.values?.[customTableSort.column]);
      if (comparison !== 0) return comparison * direction;
      return String(left.gameDate || "").localeCompare(String(right.gameDate || ""));
    });
  }, [customRequestResult, customTableSort]);

  const sortedRequestGames = useMemo(() => {
    const games = Array.isArray(customRequestResult?.result?.games) ? customRequestResult.result.games : [];
    if (!games.length || customTableSort.table !== "game-log" || !customTableSort.column) return games;

    const direction = customTableSort.direction === "desc" ? -1 : 1;
    return [...games].sort((left, right) => {
      const leftValue = customTableSort.column === "gameDate"
        ? left.gameDate
        : customTableSort.column === "opponent"
          ? left?.opponent?.tricode || left?.opponent?.fullName || "-"
          : customTableSort.column === "result"
            ? left.result || "-"
            : customTableSort.column === "score"
              ? `${left.teamScore}-${left.opponentScore}`
              : customTableSort.column === "value"
                ? left.value
                : left.gameId;
      const rightValue = customTableSort.column === "gameDate"
        ? right.gameDate
        : customTableSort.column === "opponent"
          ? right?.opponent?.tricode || right?.opponent?.fullName || "-"
          : customTableSort.column === "result"
            ? right.result || "-"
            : customTableSort.column === "score"
              ? `${right.teamScore}-${right.opponentScore}`
              : customTableSort.column === "value"
                ? right.value
                : right.gameId;
      const comparison = compareSortableValues(leftValue, rightValue);
      if (comparison !== 0) return comparison * direction;
      return String(left.gameDate || "").localeCompare(String(right.gameDate || ""));
    });
  }, [customRequestResult, customTableSort]);

  if (!isGraphicsRoute && rawTab === TOOL_TABS.ROTATIONS && canUseGraphics) {
    const nextParams = new URLSearchParams(params);
    nextParams.delete("tab");
    nextParams.set("graphic", TOOL_TABS.ROTATIONS);
    const search = nextParams.toString();
    return <Navigate to={`/graphics${search ? `?${search}` : ""}`} replace />;
  }

  if (accountsEnabled && !canUseSection) {
    return (
      <div className={styles.page}>
        <section className={styles.hero}>
          <div className={styles.kicker}>{isGraphicsRoute ? "Graphics" : "Tools"}</div>
          <h1 className={styles.title}>Access Required</h1>
          <p className={styles.subtitle}>An admin needs to grant the {isGraphicsRoute ? "Graphics" : "Tools"} feature flag before you can use this page.</p>
        </section>
      </div>
    );
  }

  if (!isGraphicsRoute && (rawTab === TOOL_TABS.GRAPHICS || legacyGraphicTab)) {
    const nextParams = new URLSearchParams(params);
    nextParams.delete("tab");
    if (!nextParams.get("graphic") && legacyGraphicTab) {
      nextParams.set("graphic", legacyGraphicTab);
    }
    const search = nextParams.toString();
    return <Navigate to={`/graphics${search ? `?${search}` : ""}`} replace />;
  }

  const handleRequestTableSort = (table, column) => {
    setCustomTableSort((current) => (
      current.table === table && current.column === column
        ? { table, column, direction: current.direction === "asc" ? "desc" : "asc" }
        : { table, column, direction: "asc" }
    ));
  };

  const sortIndicator = (table, column) => {
    if (customTableSort.table !== table || customTableSort.column !== column) return "";
    return customTableSort.direction === "asc" ? " ▲" : " ▼";
  };

  const handleSave = async () => {
    if (!vaultUserId) {
      setSaveStatus("Sign in to save this match-up graphic.");
      return;
    }
    if (busyAction) return;
    setBusyAction("save");
    const id = recordId || crypto.randomUUID();
    const timestamp = new Date().toISOString();

    try {
      const saveDraft = await migrateLegacyMatchupHeadshots(draft, user?.id);
      setDraft(saveDraft);
      const record = {
        id,
        type: "matchup_graphic",
        title: buildDraftTitle(saveDraft),
        updatedAt: timestamp,
        createdAt: timestamp,
        payload: serializeMatchupDraft(saveDraft),
      };
      const sharedLineupsToSave = [
        buildMatchupGraphicLineupFromDraft(saveDraft, "left", leftRoster),
        buildMatchupGraphicLineupFromDraft(saveDraft, "right", rightRoster),
      ].filter(Boolean).map((lineup) => ({
        ...lineup,
        version: sharedMatchupLineupMap[getMatchupGraphicLineupKey(lineup.league, lineup.teamId)]?.version || "",
      }));
      const savedRecord = accountsEnabled && user?.id
        ? await saveToolRecordRemote(user.id, record)
        : saveToolRecord(vaultUserId, record);
      if (!savedRecord) {
        setSaveStatus("Unable to save this draft. Try deleting older browser data or sign in again.");
        return;
      }
      let sharedLineupError = null;
      try {
        await saveRemoteMatchupGraphicLineups(sharedLineupsToSave);
        await queryClient.invalidateQueries({ queryKey: ["matchup-graphic-team-lineups"] });
      } catch (error) {
        sharedLineupError = error;
        console.error("Failed to save shared match-up player selections.", error);
      }
      await queryClient.invalidateQueries({ queryKey: ["owned-tools", vaultUserId] });
      setRecordId(savedRecord.id);
      const nextParams = new URLSearchParams(params);
      nextParams.set("tab", TOOL_TABS.GRAPHICS);
      nextParams.set("graphic", TOOL_TABS.MATCHUP);
      nextParams.set("draft", savedRecord.id);
      setParams(nextParams, { replace: true });
      setSaveStatus(sharedLineupError
        ? `Saved to My Vault as ${savedRecord.title}, but the shared player selections could not be updated. Try saving again.`
        : `Saved to My Vault as ${savedRecord.title}. Player selections are shared for the next user.`);
    } catch (error) {
      console.error("Failed to save match-up graphic draft.", error);
      setSaveStatus(error?.message || "Unable to save this draft to Supabase. It was not saved; try again.");
    } finally {
      setBusyAction("");
    }
  };

  const handleDelete = async () => {
    if (!vaultUserId || !recordId) return;
    const confirmed = window.confirm("Delete this saved match-up draft?");
    if (!confirmed) return;
    if (busyAction) return;
    setBusyAction("delete");
    try {
      if (accountsEnabled && user?.id) {
        await deleteSavedToolRecordRemote(user.id, recordId);
      } else {
        deleteSavedToolRecord(vaultUserId, recordId);
      }
      await queryClient.invalidateQueries({ queryKey: ["owned-tools", vaultUserId] });
      setRecordId("");
      setDraft(defaultDraft);
      const nextParams = new URLSearchParams(params);
      nextParams.delete("draft");
      setParams(nextParams, { replace: true });
      setSaveStatus("Deleted saved draft.");
    } catch (error) {
      console.error("Failed to delete remote match-up graphic draft.", error);
      setSaveStatus("Unable to delete this Supabase draft. It has not been removed; try again.");
    } finally {
      setBusyAction("");
    }
  };

  const handleReset = () => {
    const confirmed = window.confirm("Are you sure you want to reset this match-up graphic?");
    if (!confirmed) return;
    setDraft(defaultDraft);
    setRecordId("");
    const nextParams = new URLSearchParams(params);
    nextParams.delete("draft");
    setParams(nextParams, { replace: true });
    setSaveStatus("Reset match-up graphic.");
  };

  const handleExport = async () => {
    if (!exportReady || busyAction) return;
    setBusyAction("export");
    setSaveStatus("Rendering export...");
    try {
      await exportMatchupGraphic({
        league,
        nbaCup: draft.nbaCup,
        leftPlayers: selectedLeftPlayers,
        rightPlayers: selectedRightPlayers,
        logoTeamId: draft.logoTeamId,
        leftTeam,
        rightTeam,
      });
      setSaveStatus("Exported match-up PNG.");
    } catch (error) {
      console.error("Failed to export match-up graphic.", error);
      setSaveStatus("Export failed. Please try again.");
    } finally {
      setBusyAction("");
    }
  };

  const handleSaveScoutingPacket = async () => {
    if (!vaultUserId || !scoutingResult || scoutingBusyAction || scoutingLoading) return;
    setScoutingBusyAction("save");
    const id = scoutingRecordId || crypto.randomUUID();
    const timestamp = new Date().toISOString();
    const record = {
      id,
      type: TOOL_RECORD_TYPES.PREGAME_SCOUTING_PACKET,
      title: buildScoutingRecordTitle(scoutingDraft),
      updatedAt: timestamp,
      createdAt: timestamp,
      payload: {
        scoutingDraft,
        scoutingResult,
      },
    };

    try {
      const savedRecord = accountsEnabled && user?.id
        ? await saveToolRecordRemote(user.id, record)
        : saveToolRecord(vaultUserId, record);
      if (!savedRecord) {
        setScoutingSaveStatus("Unable to save this packet. Try deleting older browser data or sign in again.");
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ["owned-tools", vaultUserId] });
      setScoutingRecordId(savedRecord.id);
      const nextParams = new URLSearchParams(params);
      nextParams.set("tab", TOOL_TABS.SCOUTING);
      nextParams.set("packet", savedRecord.id);
      setParams(nextParams, { replace: true });
      setScoutingSaveStatus(`Saved to My Vault as ${savedRecord.title}`);
    } catch (error) {
      console.error("Failed to save scouting packet.", error);
      setScoutingSaveStatus("Unable to save this packet to Supabase. It was not saved; try again.");
    } finally {
      setScoutingBusyAction("");
    }
  };

  const handleDeleteScoutingPacket = async () => {
    if (!vaultUserId || !scoutingRecordId || scoutingBusyAction) return;
    const confirmed = window.confirm("Delete this saved scouting packet?");
    if (!confirmed) return;
    setScoutingBusyAction("delete");
    try {
      if (accountsEnabled && user?.id) {
        await deleteSavedToolRecordRemote(user.id, scoutingRecordId);
      } else {
        deleteSavedToolRecord(vaultUserId, scoutingRecordId);
      }
      await queryClient.invalidateQueries({ queryKey: ["owned-tools", vaultUserId] });
      setScoutingRecordId("");
      setScoutingDraft(defaultScoutingDraft);
      setScoutingResult(null);
      const nextParams = new URLSearchParams(params);
      nextParams.delete("packet");
      if (activeTab === TOOL_TABS.SCOUTING) {
        nextParams.set("tab", TOOL_TABS.SCOUTING);
      }
      setParams(nextParams, { replace: true });
      setScoutingSaveStatus("Deleted saved scouting packet.");
      setScoutingError("");
    } catch (error) {
      console.error("Failed to delete remote scouting packet.", error);
      setScoutingSaveStatus("Unable to delete this Supabase packet. It has not been removed; try again.");
    } finally {
      setScoutingBusyAction("");
    }
  };

  const handleResetScoutingPacket = () => {
    const confirmed = window.confirm("Are you sure you want to reset this scouting packet?");
    if (!confirmed) return;
    setScoutingDraft(defaultScoutingDraft);
    setScoutingRecordId("");
    setScoutingResult(null);
    setScoutingError("");
    setScoutingSaveStatus("Reset scouting packet.");
    const nextParams = new URLSearchParams(params);
    nextParams.delete("packet");
    nextParams.set("tab", TOOL_TABS.SCOUTING);
    setParams(nextParams, { replace: true });
  };

  const logoPreviewUrl = draft.logoTeamId ? teamLogoUrl(draft.logoTeamId, league) : "";
  const scoutingRangeMode = scoutingDraft.rangeMode === "dates" ? "dates" : "games";
  const scoutingGenerateDisabled = !scoutingDraft.teamId ||
    scoutingLoading ||
    Boolean(scoutingBusyAction) ||
    (scoutingRangeMode === "dates" && (!scoutingDraft.startDate || !scoutingDraft.endDate));

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <h1 className={styles.title}>{activeTab === TOOL_TABS.GRAPHICS ? "Graphics" : "Coaching Tools"}</h1>
      </section>

      {activeTab === TOOL_TABS.GRAPHICS ? null : (
      <div className={styles.tabBar}>
        {COACHING_TOOL_TABS.map((tab) => (
        <button
          key={tab.key}
          type="button"
          className={`${styles.tabButton} ${activeTab === tab.key ? styles.tabButtonActive : ""}`}
          onClick={() => handleToolTabChange(tab.key)}
        >
          {tab.label}
        </button>
        ))}
      </div>
      )}

      {activeTab === TOOL_TABS.GRAPHICS ? (
        <div className={styles.graphicTabBar} aria-label="Graphic tools">
          {GRAPHIC_TOOL_TABS.map((graphicTab) => (
            <button
              key={graphicTab.key}
              type="button"
              className={`${styles.graphicTabButton} ${activeGraphic === graphicTab.key ? styles.graphicTabButtonActive : ""}`}
              onClick={() => handleGraphicTabChange(graphicTab.key)}
            >
              {graphicTab.label}
            </button>
          ))}
        </div>
      ) : null}

      <Suspense fallback={<section className={styles.workspace}><div className={styles.statusNote}>Loading...</div></section>}>
      {!activeTab ? (
        <section className={styles.graphicsLanding}>Select a Tool from above</section>
      ) : activeTab === TOOL_TABS.PLAYCALLS ? (
        <PlaycallTracking onEditingChange={setPlaycallsEditing} />
      ) : activeTab === TOOL_TABS.GRAPHICS && !activeGraphic ? (
        <section className={styles.graphicsLanding}>
          Select a graphics tool from above.
        </section>
      ) : activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.MATCHUP ? (
        <section className={styles.workspace}>
          {(league === "nba"
            ? Boolean(remoteNbaRostersPayload?.cacheFallback)
              || [draft.leftTeamId, draft.rightTeamId].some((teamId) => nbaRosterFallbackTeamIds.has(String(teamId || "")))
            : Boolean(remoteGLeagueRostersPayload?.cacheFallback)
              || [draft.leftTeamId, draft.rightTeamId].some((teamId) => gLeagueRosterFallbackTeamIds.has(String(teamId || ""))))
            && !(league === "nba" ? remoteNbaRostersLoading : remoteGLeagueRostersLoading) ? (
            <p className={styles.statusNote}>
              {league === "nba" && remoteNbaRostersPayload?.cacheFallback
                ? "Live NBA roster refresh failed — showing a cached roster that may be outdated."
                : league === "nba" && remoteNbaRostersError
                  ? "Live NBA roster unavailable — showing the local roster snapshot, which may be outdated."
                  : league === "gleague" && remoteGLeagueRostersPayload?.cacheFallback
                    ? "Live G League roster refresh failed — showing cached roster data that may be outdated."
                    : league === "gleague" && remoteGLeagueRostersError
                      ? "Live G League roster unavailable. Check the connection and try again."
                      : league === "gleague"
                        ? "Live G League roster data is unavailable for one or both selected teams."
                        : "Live NBA roster data is missing for one or both selected teams — showing the local roster snapshot, which may be outdated."}
            </p>
          ) : null}
          {sharedMatchupLineupsError ? (
            <p className={styles.statusNote}>
              Shared saved player selections are temporarily unavailable. New selections can still be saved to your draft.
            </p>
          ) : null}
          {nbaMatchupDefaultsError && league === "nba" ? (
            <p className={styles.statusNote}>
              NBA depth-chart defaults are temporarily unavailable. Player selections can still be made manually.
            </p>
          ) : null}

          <div className={styles.matchupBuilder}>
            <div className={styles.matchupControls}>
              <div className={styles.leagueOptions}>
                <label className={`${styles.field} ${styles.leagueField}`}>
                  <select
                    className={styles.select}
                    value={league}
                    onChange={(event) => handleLeagueChange(event.target.value)}
                  >
                    <option value="nba">NBA</option>
                    <option value="gleague">G League</option>
                  </select>
                </label>
                <label className={styles.cupOption}>
                  <input type="checkbox" checked={Boolean(draft.nbaCup)} onChange={(event) => setDraft((current) => ({ ...current, nbaCup: event.target.checked }))} />
                  NBA Cup
                </label>
              </div>

              <div className={styles.toolGrid}>
                <ToolColumn
                  columnId="left"
                  teamId={draft.leftTeamId}
                  teams={availableTeams}
                  playerIds={draft.leftPlayerIds}
                  rosterMap={rosterMap}
                  customPlayers={draft.leftCustomPlayers}
                  league={league}
                  userId={user?.id}
                  playerGraphicOverrides={draft.playerGraphicOverrides}
                  onGraphicPlayerChange={handleGraphicPlayerChange}
                  onTeamChange={(nextTeamId) => handleTeamChange("left", nextTeamId)}
                  onPlayerChange={(index, nextPlayerId) => handlePlayerChange("left", index, nextPlayerId)}
                  onCustomPlayerChange={(index, patch) => handleCustomPlayerChange("left", index, patch)}
                  onCustomHeadshotChange={(index, file) => handleCustomHeadshotChange("left", index, file)}
                />

                <ToolColumn
                  columnId="right"
                  teamId={draft.rightTeamId}
                  teams={availableTeams}
                  playerIds={draft.rightPlayerIds}
                  rosterMap={rosterMap}
                  customPlayers={draft.rightCustomPlayers}
                  league={league}
                  userId={user?.id}
                  playerGraphicOverrides={draft.playerGraphicOverrides}
                  onGraphicPlayerChange={handleGraphicPlayerChange}
                  onTeamChange={(nextTeamId) => handleTeamChange("right", nextTeamId)}
                  onPlayerChange={(index, nextPlayerId) => handlePlayerChange("right", index, nextPlayerId)}
                  onCustomPlayerChange={(index, patch) => handleCustomPlayerChange("right", index, patch)}
                  onCustomHeadshotChange={(index, file) => handleCustomHeadshotChange("right", index, file)}
                />
              </div>

              <div className={styles.footerRow}>
                <label className={`${styles.field} ${styles.logoField}`}>
                  <span className={styles.fieldLabel}>Logo</span>
                  <select
                    className={styles.select}
                    value={draft.logoTeamId}
                    onChange={(event) => {
                      setDraft((current) => ({ ...current, logoTeamId: event.target.value }));
                      setSaveStatus("");
                    }}
                  >
                    <option value="">Logo</option>
                    {availableTeams.map((team) => (
                      <option key={`logo-${team.teamId}`} value={team.teamId}>{team.fullName}</option>
                    ))}
                  </select>
                </label>

                {logoPreviewUrl ? (
                  <div className={styles.logoPreview}>
                    <img src={logoPreviewUrl} alt="" />
                  </div>
                ) : null}

                <div className={styles.actionCluster}>
                  <Link className={styles.secondaryButton} to="/me?tab=graphics&graphic=matchup">
                    My Vault
                  </Link>
                  {recordId ? (
                    <button type="button" className={styles.secondaryButton} onClick={handleDelete} disabled={Boolean(busyAction)}>
                      Delete
                    </button>
                  ) : null}
                  <button type="button" className={styles.secondaryButton} onClick={handleReset} disabled={Boolean(busyAction)}>
                    Reset
                  </button>
                  <button type="button" className={styles.primaryButton} onClick={handleSave} disabled={Boolean(busyAction)}>
                    Save
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={handleExport}
                    disabled={!exportReady || Boolean(busyAction)}
                    title={exportReady ? "Export the matchup graphic as a PNG" : "Select both teams, all ten players, and a logo first"}
                  >
                    {busyAction === "export" ? "Exporting..." : "Export"}
                  </button>
                </div>
              </div>

              <div className={styles.matchupPreviewFrame}>
                <canvas
                  ref={matchupPreviewRef}
                  className={styles.matchupPreviewCanvas}
                  width="960"
                  height="540"
                  aria-label="Match-up graphic preview"
                />
              </div>

              {saveStatus ? (
                <div className={styles.statusNote}>
                  {saveStatus}
                  {recordId && saveStatus.startsWith("Saved") ? (
                    <>
                      {" "}
                      <Link className={styles.inlineStatusLink} to="/me?tab=graphics&graphic=matchup">View in My Vault</Link>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.COURT_TIME ? (
        <section className={styles.workspace}>
          <PreGame standalone />
        </section>
      ) : activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.COVERAGE ? (
        <section className={styles.workspace}>
          <CoverageGraphicAdmin />
        </section>
      ) : activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.COVERAGES_2 ? (
        <section className={styles.workspace}>
          <Coverages2 />
        </section>
      ) : activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.REFEREES ? (
        <section className={styles.workspace}>
          <RefereeGraphicAdmin />
        </section>
      ) : activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.TABLE ? (
        <section className={styles.workspace}>
          <TableGraphicAdmin
            roster={nbaRosterMap[WIZARDS_TEAM_ID] || []}
            rosterMetadata={{
              fetchedAt: remoteNbaRostersPayload?.fetchedAt,
              season: remoteNbaRostersPayload?.season,
              cacheFallback: remoteNbaRostersPayload?.cacheFallback,
            }}
          />
        </section>
      ) : activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.PERSONNEL ? (
        <section className={styles.workspace}>
          <PersonnelGraphicAdmin
            rosterSources={{ nba: nbaRosterMap, gleague: gLeagueRosterMap }}
            rosterMetadata={{
              nba: {
                fetchedAt: remoteNbaRostersPayload?.fetchedAt,
                season: remoteNbaRostersPayload?.season,
                cacheFallback: remoteNbaRostersPayload?.cacheFallback,
              },
              gleague: {
                fetchedAt: remoteGLeagueRostersPayload?.fetchedAt,
                season: remoteGLeagueRostersPayload?.season,
                cacheFallback: remoteGLeagueRostersPayload?.cacheFallback,
              },
            }}
          />
        </section>
      ) : activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.ROTATIONS ? (
        <section className={styles.workspace}>
          <Rotations standalone />
        </section>
      ) : activeTab === TOOL_TABS.VISUAL_DRILL ? (
        <section className={styles.workspace}>
          <VisualDrillGenerator />
        </section>
      ) : activeTab === TOOL_TABS.ANALYTICS_REPORT ? (
        <section className={styles.workspace}>
          <AnalyticsReport />
        </section>
      ) : activeTab === TOOL_TABS.GRAPHICS && activeGraphic === TOOL_TABS.DEPTH_CHART ? (
        <section className={styles.workspace}>
          <DepthChartGraphicAdmin rosterSources={{ nba: nbaRosterMap, gleague: gLeagueRosterMap }} />
        </section>
      ) : activeTab === TOOL_TABS.SCOUTING ? (
        <section className={styles.workspace}>
          <div className={styles.scoutingSetupGrid}>
            <label className={`${styles.field} ${styles.leagueField}`}>
              <span className={styles.fieldLabel}>League</span>
              <select
                className={styles.select}
                value={scoutingLeague}
                onChange={(event) => updateScoutingDraft({
                  league: event.target.value === "gleague" ? "gleague" : "nba",
                  teamId: "",
                })}
              >
                <option value="nba">NBA</option>
                <option value="gleague">G League</option>
              </select>
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Target Team</span>
              <select
                className={styles.select}
                value={scoutingDraft.teamId}
                onChange={(event) => updateScoutingDraft({ teamId: event.target.value })}
              >
                <option value="">Select team</option>
                {scoutingTeams.map((team) => (
                  <option key={`scouting-${team.teamId}`} value={team.teamId}>{team.fullName}</option>
                ))}
              </select>
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Range Mode</span>
              <select
                className={styles.select}
                value={scoutingRangeMode}
                onChange={(event) => updateScoutingDraft({ rangeMode: event.target.value === "dates" ? "dates" : "games" })}
              >
                <option value="games">By Game</option>
                <option value="dates">By Date</option>
              </select>
            </label>

            {scoutingRangeMode === "games" ? (
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Window</span>
                <select
                  className={styles.select}
                  value={scoutingDraft.previousGames}
                  onChange={(event) => updateScoutingDraft({ previousGames: event.target.value })}
                >
                  {PREVIOUS_GAME_OPTIONS.map((count) => (
                    <option key={`previous-${count}`} value={String(count)}>
                      {count === 1 ? "Previous Game" : `Previous ${count} Games`}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Start Date</span>
                  <input
                    className={styles.select}
                    type="date"
                    value={scoutingDraft.startDate}
                    onChange={(event) => updateScoutingDraft({ startDate: event.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>End Date</span>
                  <input
                    className={styles.select}
                    type="date"
                    value={scoutingDraft.endDate}
                    onChange={(event) => updateScoutingDraft({ endDate: event.target.value })}
                  />
                </label>
              </>
            )}
          </div>

          <div className={styles.actionCluster}>
            {scoutingRecordId ? (
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleDeleteScoutingPacket}
                disabled={scoutingLoading || Boolean(scoutingBusyAction)}
              >
                {scoutingBusyAction === "delete" ? "Deleting..." : "Delete"}
              </button>
            ) : null}
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={handleResetScoutingPacket}
              disabled={scoutingLoading || Boolean(scoutingBusyAction)}
            >
              Reset
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={handleSaveScoutingPacket}
              disabled={!scoutingResult || scoutingLoading || Boolean(scoutingBusyAction)}
            >
              {scoutingBusyAction === "save" ? "Saving..." : "Save"}
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={handleGenerateScoutingPacket}
              disabled={scoutingGenerateDisabled}
            >
              {scoutingLoading ? "Generating..." : "Generate"}
            </button>
          </div>

          {scoutingError ? <div className={styles.statusError}>{scoutingError}</div> : null}
          {scoutingSaveStatus ? <div className={styles.statusNote}>{scoutingSaveStatus}</div> : null}

          {scoutingResult ? (
            <div className={styles.scoutingResult}>
              <div className={styles.scoutingResultHeader}>
                <div>
                  <div className={styles.scoutingEyebrow}>
                    {selectedScoutingTeam?.fullName || scoutingResult.team?.name || "Scouting Packet"}
                  </div>
                  <h2 className={styles.scoutingHeadline}>{scoutingResult.headline || buildScoutingRecordTitle(scoutingDraft)}</h2>
                </div>
                <div className={styles.scoutingMeta}>
                  {scoutingResult.rangeLabel || scoutingResult.selection?.rangeLabel || buildScoutingRangeLabel(scoutingDraft)}
                </div>
              </div>

              {scoutingResult.summary ? (
                <p className={styles.scoutingSummary}>{scoutingResult.summary}</p>
              ) : null}

              {Array.isArray(scoutingResult.sections) && scoutingResult.sections.length ? (
                <div className={styles.scoutingSections}>
                  {scoutingResult.sections.map((section) => (
                    <section key={section.title} className={styles.scoutingSection}>
                      <div className={styles.scoutingSectionTitle}>{section.title}</div>
                      <ul className={styles.scoutingList}>
                        {(Array.isArray(section.items) ? section.items : []).map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              ) : null}

              {scoutingResult.packetDetails ? (
                <div className={styles.scoutingDetailGrid}>
                  {[
                    ["Sample Window", scoutingResult.packetDetails.sampleNotes],
                    ["Offensive Profile", scoutingResult.packetDetails.offensiveProfile],
                    ["Defensive Profile", scoutingResult.packetDetails.defensiveProfile],
                    ["Key Players", scoutingResult.packetDetails.playerNotes],
                    ["Notable Stats", scoutingResult.packetDetails.notableStats],
                    ["Lineup Notes", scoutingResult.packetDetails.lineupNotes],
                    ["Recent Games", scoutingResult.packetDetails.recentGames],
                  ].map(([title, items]) => (
                    Array.isArray(items) && items.length ? (
                      <section key={title} className={styles.scoutingDetailCard}>
                        <div className={styles.scoutingDetailTitle}>{title}</div>
                        <ul className={styles.scoutingList}>
                          {items.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      </section>
                    ) : null
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : activeTab === TOOL_TABS.CUSTOM_REQUESTS ? (
        <section className={styles.workspace}>
          <section className={styles.requestPanel}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Prompt</span>
              <textarea
                className={styles.requestTextarea}
                value={customPrompt}
                onChange={(event) => {
                  setCustomPrompt(event.target.value);
                  setCustomRequestError("");
                }}
                placeholder="How many games this season has Cleveland had 5 or more kills recorded in a single game?"
                rows={5}
              />
            </label>

            <div className={styles.actionCluster}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleResetCustomRequest}
                disabled={customRequestLoading}
              >
                Reset
              </button>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={handleRunCustomRequest}
                disabled={!String(customPrompt || "").trim() || customRequestLoading}
              >
                {customRequestLoading ? "Running..." : "Run Request"}
              </button>
            </div>

            {customRequestError ? <div className={styles.statusError}>{customRequestError}</div> : null}
          </section>

          {customRequestResult ? (
            <section className={styles.requestResult}>
              <div className={styles.requestResultHeader}>
                <div>
                  <div className={styles.scoutingEyebrow}>Custom Request</div>
                  <h2 className={styles.requestHeadline}>{customRequestResult?.result?.answer || "Result"}</h2>
                </div>
                <div className={styles.scoutingMeta}>
                  {customRequestResult?.team?.tricode || "NBA"} · {customRequestResult?.season || ""}
                </div>
              </div>

              <div className={styles.requestMetaGrid}>
                <div className={styles.requestMetaCard}>
                  <div className={styles.scoutingDetailTitle}>Parsed Stat</div>
                  <div>{customRequestResult?.stat?.label || "Unknown"}</div>
                </div>
                <div className={styles.requestMetaCard}>
                  <div className={styles.scoutingDetailTitle}>Filters</div>
                  <div>
                    {[
                      customRequestResult?.filters?.opponent?.tricode
                        ? `vs ${customRequestResult.filters.opponent.tricode}`
                        : null,
                      customRequestResult?.parsedQuery?.resultFilter && customRequestResult?.parsedQuery?.resultFilter !== "all"
                        ? `${customRequestResult.parsedQuery.resultFilter}s`
                        : "All results",
                      customRequestResult?.filters?.seasonScope && customRequestResult.filters.seasonScope !== "all"
                        ? customRequestResult.filters.seasonScope === "playoffs"
                          ? "playoffs"
                          : "regular season"
                        : null,
                      customRequestResult?.filters?.groupBy && customRequestResult.filters.groupBy !== "none"
                        ? `grouped by ${customRequestResult.filters.groupBy}`
                        : null,
                    ].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <div className={styles.requestMetaCard}>
                  <div className={styles.scoutingDetailTitle}>Aggregation</div>
                  <div>{String(customRequestResult?.result?.aggregation || "").replaceAll("_", " ")}</div>
                </div>
                <div className={styles.requestMetaCard}>
                  <div className={styles.scoutingDetailTitle}>Sample Size</div>
                  <div>{customRequestResult?.result?.sampleSize || 0} games</div>
                </div>
                <div className={styles.requestMetaCard}>
                  <div className={styles.scoutingDetailTitle}>Value</div>
                  <div>{customRequestResult?.result?.displayValue || "0"}</div>
                </div>
              </div>

              {Array.isArray(customRequestResult?.result?.groups) && customRequestResult.result.groups.length ? (
                <div className={styles.requestGamesWrap}>
                  <div className={styles.scoutingDetailTitle}>Grouped Summary</div>
                  <div className={styles.requestTableWrap}>
                    <table className={styles.requestTable}>
                      <thead>
                        <tr>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("groups", "group")}>Group{sortIndicator("groups", "group")}</button></th>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("groups", "value")}>Value{sortIndicator("groups", "value")}</button></th>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("groups", "games")}>Games{sortIndicator("groups", "games")}</button></th>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("groups", "record")}>Record{sortIndicator("groups", "record")}</button></th>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("groups", "avg")}>Avg{sortIndicator("groups", "avg")}</button></th>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("groups", "total")}>Total{sortIndicator("groups", "total")}</button></th>
                        </tr>
                      </thead>
                      <tbody>
                        {sortedRequestGroups.map((group) => (
                          <tr key={group.key}>
                            <td>{group.label}</td>
                            <td>{group.displayValue}</td>
                            <td>{group.sampleSize}</td>
                            <td>{Number.isFinite(Number(group.wins)) && Number.isFinite(Number(group.losses)) ? `${group.wins}-${group.losses}` : "-"}</td>
                            <td>{group.averageDisplayValue || "-"}</td>
                            <td>{group.totalDisplayValue || "-"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}

              {Array.isArray(customRequestResult?.result?.table?.columns) && Array.isArray(customRequestResult?.result?.table?.rows) ? (
                <div className={styles.requestGamesWrap}>
                  <div className={styles.scoutingDetailTitle}>Game Table</div>
                  <div className={styles.requestTableWrap}>
                    <table className={styles.requestTable}>
                      <thead>
                        <tr>
                          {customRequestResult.result.table.columns.map((column) => (
                            <th key={column.key}>
                              <button
                                type="button"
                                className={styles.tableSortButton}
                                onClick={() => handleRequestTableSort("game-table", column.key)}
                              >
                                {column.label}{sortIndicator("game-table", column.key)}
                              </button>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sortedRequestTableRows.map((row) => (
                          <tr key={`${row.gameId}-${row.gameDate}`}>
                            {customRequestResult.result.table.columns.map((column) => (
                              <td key={`${row.gameId}-${column.key}`}>{row.values?.[column.key] ?? "-"}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : Array.isArray(customRequestResult?.result?.games) && customRequestResult.result.games.length ? (
                <div className={styles.requestGamesWrap}>
                  <div className={styles.scoutingDetailTitle}>Game Log</div>
                  <div className={styles.requestTableWrap}>
                    <table className={styles.requestTable}>
                      <thead>
                        <tr>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("game-log", "gameDate")}>Date{sortIndicator("game-log", "gameDate")}</button></th>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("game-log", "opponent")}>Opponent{sortIndicator("game-log", "opponent")}</button></th>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("game-log", "result")}>Result{sortIndicator("game-log", "result")}</button></th>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("game-log", "score")}>Score{sortIndicator("game-log", "score")}</button></th>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("game-log", "value")}>Value{sortIndicator("game-log", "value")}</button></th>
                          <th><button type="button" className={styles.tableSortButton} onClick={() => handleRequestTableSort("game-log", "gameId")}>Game ID{sortIndicator("game-log", "gameId")}</button></th>
                        </tr>
                      </thead>
                      <tbody>
                        {sortedRequestGames.map((game) => (
                          <tr key={`${game.gameId}-${game.gameDate}`}>
                            <td>{game.gameDate}</td>
                            <td>{game?.opponent?.tricode || game?.opponent?.fullName || "-"}</td>
                            <td>{game.result || "-"}</td>
                            <td>{Number.isFinite(Number(game.teamScore)) && Number.isFinite(Number(game.opponentScore)) ? `${game.teamScore}-${game.opponentScore}` : "-"}</td>
                            <td>{Number.isFinite(Number(game.value)) ? Number(game.value).toFixed(Math.abs(Number(game.value) % 1) > 0 ? 1 : 0) : game.value}</td>
                            <td>{game.gameId}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}
        </section>
      ) : (
        <section className={styles.workspace}>
          <div className={styles.matrixSetupGrid}>
            <label className={`${styles.field} ${styles.leagueField}`}>
              <span className={styles.fieldLabel}>League</span>
              <select
                className={styles.select}
                value={lateGameLeague}
                onChange={(event) => handleLateGameLeagueChange(event.target.value)}
              >
                <option value="nba">NBA</option>
                <option value="gleague">G League</option>
              </select>
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Away Team</span>
              <select
                className={styles.select}
                value={lateGameSetup.awayTeamId}
                onChange={(event) => handleLateGameTeamChange("away", event.target.value)}
              >
                <option value="">Select away team</option>
                {lateGameTeams.map((team) => (
                  <option key={`late-away-${team.teamId}`} value={team.teamId}>{team.fullName}</option>
                ))}
              </select>
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Home Team</span>
              <select
                className={styles.select}
                value={lateGameSetup.homeTeamId}
                onChange={(event) => handleLateGameTeamChange("home", event.target.value)}
              >
                <option value="">Select home team</option>
                {lateGameTeams.map((team) => (
                  <option
                    key={`late-home-${team.teamId}`}
                    value={team.teamId}
                    disabled={team.teamId === lateGameSetup.awayTeamId}
                  >
                    {team.fullName}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <LateGameMatrixPanel
            title="Late Game Matrix Simulator"
            awayTeam={lateGameAwayTeam}
            homeTeam={lateGameHomeTeam}
            strategyState={lateGameStrategyState}
            strategyEvaluation={lateGameStrategyEvaluation}
            strategyVantageTeamId={lateGameVantageTeamId}
            setStrategyVantageTeamId={setLateGameVantageTeamId}
            strategyOverrides={lateGameOverrides}
            setStrategyOverrides={setLateGameOverrides}
            strategyManualOpen={lateGameManualOpen}
            setStrategyManualOpen={setLateGameManualOpen}
            strategyOverrideDraft={lateGameOverrideDraft}
            setStrategyOverrideDraft={setLateGameOverrideDraft}
            onApplyManualSituationOverride={applyLateGameManualSituationOverride}
            onClearStrategyOverrides={clearLateGameOverrides}
            strategyRangeRecommendations={lateGameStrategyRangeRecommendations}
          />
        </section>
      )}
      </Suspense>
    </div>
  );
}
