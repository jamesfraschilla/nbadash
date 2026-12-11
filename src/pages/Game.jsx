import StatClipProvider from "../components/StatClipProvider.jsx";
import { Link, useSearchParams, useParams } from "react-router-dom";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toggleNewNoteTag } from "../noteTags.js";
import { normalizeTeamRebounds } from "../teamStatNormalization.js";
import { createNote } from "../accountData.js";
import { listCachedGameAnalyses, requestGameAnalysis, requestGameAnalysisPrewarm } from "../analysisData.js";
import { isLiveAuditGame } from "../liveAuditGames.js";
import { buildWashingtonKillHighlights, playByPlayActionKey } from "../playByPlayKillHighlights.js";
import {
  fetchCurrentGLeagueRosters,
  fetchCurrentNbaRosters,
  fetchNbaMatchupDefaults,
  inferLeagueFromTeamId,
  isSummerLeagueGame,
  teamLogoUrl,
} from "../api.js";
import { useGame, useMinutes } from "../queries.js";
import { buildCustomPlaycallClipMeta, buildTimedNoteClipMeta } from "../noteClipLinks.js";
import { eventClipUrl } from "../nbaClipsTrial.js";
import { halfCourtPPP, threePointOffensiveReboundPercent, reconcileShotZoneTotals, mergeEventDerivedTotals, mergeSegmentSnapshotTotals as mergeSegmentTotals } from "../customStatRates.js";
import { PERIOD_SNAPSHOT_CAPTURE_VERSION } from "../periodSnapshotTotals.js";
import { useAuth } from "../auth/useAuth.js";
import {
  buildDefaultNoteForm,
  buildNoteFormFromAction,
  buildPlayByPlaySourceMeta,
  buildVideoEventIdByActionNumber,
  describePlayByPlayAction,
  NOTE_MINUTE_OPTIONS,
  NOTE_PERIOD_OPTIONS,
  NOTE_SECOND_OPTIONS,
  NOTE_TAG_OPTIONS,
} from "../noteHelpers.js";
import {
  analysisPeriodLabel,
  buildCompletedAnalysisSegments,
  buildAnalysisEndMinuteOptions,
  buildAnalysisEndSecondOptions,
  buildAnalysisMinuteOptions,
  buildAnalysisPeriodOptions,
  buildAnalysisSecondOptions,
  buildInitialAnalysisForm,
  formatAnalysisPoint,
  validateAnalysisForm,
} from "../gameAnalysis.js";
import {
  buildLateGameStrategyState,
  evaluateLateGameStrategy,
} from "../lateGameStrategy.js";
import {
  TEAM_FOUL_DISPLAY_LIMIT,
  TEAM_FOUL_WARNING_DISPLAY,
  buildTeamFoulInfo,
  getSummerLeagueTimeoutDisplay,
  getGLeagueTimeoutDisplay,
  buildChallengeCircles,
  deriveGameChallenges,
} from "../gameRules.js";
import { buildFreshnessSummary } from "../dataFreshness.js";
import { recordClientError } from "../errorDiagnostics.js";
import {
  buildGameLiveStateShadowKey,
  upsertGameLiveStateShadow,
} from "../gameLiveStateData.js";
import {
  getGamePollingInterval,
  isCapitalCityTeam,
  isGameDayPollingGame,
  isWashingtonTeam,
} from "../gamePolling.js";
import { gameStatusLabel, normalizeClock } from "../utils.js";
import {
  completedPeriodElapsedSeconds,
  resolveLivePeriodBreak,
} from "../liveGameClock.js";
import BoxScoreTable from "../components/BoxScoreTable.jsx";
import StatBars from "../components/StatBars.jsx";
import Officials from "../components/Officials.jsx";
import CapitalCityAtcWorkspace from "../components/CapitalCityAtcWorkspace.jsx";
import OfficialsExportPanel from "../components/OfficialsExportPanel.jsx";
import MatchUps from "../components/MatchUps.jsx";
import { GameKpiTables } from "../components/KpiReportTables.jsx";
import PlayerHeadshot from "../components/PlayerHeadshot.jsx";
import TransitionStats from "../components/TransitionStats.jsx";
import MiscStats from "../components/MiscStats.jsx";
import CreatingDisruption from "../components/CreatingDisruption.jsx";
import SegmentSelector from "../components/SegmentSelector.jsx";
import DashboardAlerts from "../components/DashboardAlerts.jsx";
import SectionErrorBoundary from "../components/SectionErrorBoundary.jsx";
import LateGameMatrixPanel from "../components/LateGameMatrixPanel.jsx";
import {
  buildMarginRange,
  buildDefaultStrategyOverrides,
  buildStrategyOverrideDraft,
  getMarginOptionLabel,
  resolvePossessionDisplay,
} from "../components/lateGamePanelHelpers.js";
import {
  fetchPublishedAssignmentForGame,
  fetchPublishedOrderForOfficials,
  mergeOfficialsWithPublishedAssignment,
} from "../officialAssignments.js";
import {
  fetchRemotePregamePlayers,
  getPregameTeamScopeForTeam,
  linkPregamePlayersToApiPlayers,
  loadPregamePlayersPayload,
  resolveSharedPregamePlayersPayload,
} from "../pregamePlayers.js";
import {
  buildMatchupRosterPool,
  normalizeLiveRosterPlayers,
} from "../rosterPools.js";
import { buildMatchupDefaultLineup } from "../matchupDefaultLineups.js";
import {
  aggregateSegmentStats,
  computeKills,
  countPossessionsByTeam,
  countOutcomePossessionsByTeam,
  segmentPeriods,
} from "../segmentStats.js";
import { supabase } from "../supabaseClient.js";
import {
  listSavedToolRecords,
  listSavedToolRecordsRemote,
  getSavedToolRecord,
  getSavedToolRecordRemote,
  saveToolRecord,
  saveToolRecordRemote,
  TOOL_RECORD_TYPES,
} from "../toolVault.js";
import { readLocalStorage, writeLocalStorage } from "../storage.js";
import styles from "./Game.module.css";

const SNAPSHOT_STORAGE_PREFIX = "nba-dashboard:snapshots:";
const ALERTS_PANEL_STORAGE_PREFIX = "nba-dashboard:alerts-panel:";
const LATE_GAME_PANEL_STORAGE_PREFIX = "nba-dashboard:late-game-panel:";
const PREPARED_ANALYSIS_SEGMENT_OPTIONS = [
  { key: "q1", label: "Q1" },
  { key: "q2", label: "Q2" },
  { key: "first-half", label: "1st Half" },
  { key: "q3", label: "Q3" },
  { key: "q1-q3", label: "Q1-Q3" },
  { key: "q4", label: "Q4" },
  { key: "second-half", label: "2nd Half" },
  { key: "all", label: "All Segments [Final Full Game]" },
];
const CORE_STAT_FIELDS = [
  "points",
  "reboundsTotal",
  "reboundsOffensive",
  "assists",
  "blocks",
  "steals",
  "turnovers",
  "foulsPersonal",
  "fieldGoalsMade",
  "fieldGoalsAttempted",
  "threePointersMade",
  "threePointersAttempted",
  "freeThrowsMade",
  "freeThrowsAttempted",
  "rimFieldGoalsMade",
  "rimFieldGoalsAttempted",
  "midFieldGoalsMade",
  "midFieldGoalsAttempted",
];

const HOLD_MOVE_TOLERANCE_PX = 10;
const LATE_GAME_HISTORY_WINDOW_SECONDS = 6 * 60;
const SEGMENT_STAT_DEFAULTS = {
  minutes: 0,
  plusMinusPoints: 0,
  points: 0,
  reboundsTotal: 0,
  reboundsOffensive: 0,
  assists: 0,
  blocks: 0,
  steals: 0,
  turnovers: 0,
  foulsPersonal: 0,
  fieldGoalsMade: 0,
  fieldGoalsAttempted: 0,
  threePointersMade: 0,
  threePointersAttempted: 0,
  freeThrowsMade: 0,
  freeThrowsAttempted: 0,
  rimFieldGoalsMade: 0,
  rimFieldGoalsAttempted: 0,
  midFieldGoalsMade: 0,
  midFieldGoalsAttempted: 0,
  pointsFor: 0,
  pointsAgainst: 0,
  possessionsFor: 0,
  possessionsAgainst: 0,
};

const reviveSnapshotEntry = (entry) => {
  if (!entry?.snapshot) return entry;
  const snapshot = entry.snapshot;
  let playersMap = snapshot.players;
  if (playersMap instanceof Map) {
    return entry;
  }
  if (Array.isArray(playersMap)) {
    playersMap = new Map(playersMap);
  } else if (playersMap && typeof playersMap === "object") {
    playersMap = new Map(Object.values(playersMap).map((player) => [player.personId, player]));
  } else {
    playersMap = new Map();
  }
  return {
    ...entry,
    snapshot: {
      ...snapshot,
      players: playersMap,
    },
  };
};

const serializeSnapshotEntry = (entry) => {
  if (!entry?.snapshot) return entry;
  const snapshot = entry.snapshot;
  const players = snapshot.players instanceof Map
    ? Array.from(snapshot.players.entries())
    : snapshot.players;
  return {
    ...entry,
    snapshot: {
      ...snapshot,
      players,
    },
  };
};

const cleanWheelDescriptor = (value) => (
  String(value || "")
    .replace(/\s*\([^)]*\b\d+\s*ft\b[^)]*\)/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim()
);

const buildDefaultStrategyFeedback = () => ({
  verdict: "needs_work",
  suggestedCall: "",
  tags: [],
  notes: "",
});

const sanitizeHistoryKey = (value) => String(value || "").replace(/[^a-zA-Z0-9:_-]/g, "-");
const safeDisplayText = (value, fallback = "") => {
  if (value == null) return fallback;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
};

const buildStrategyHistoryDisplayRecord = (record) => {
  try {
    const payload = record?.payload && typeof record.payload === "object" ? record.payload : {};
    const state = payload.strategyState && typeof payload.strategyState === "object" ? payload.strategyState : {};
    const evaluation = payload.strategyEvaluation && typeof payload.strategyEvaluation === "object" ? payload.strategyEvaluation : {};
    return {
      id: safeDisplayText(record?.id, crypto.randomUUID()),
      headline: safeDisplayText(evaluation.headline, "Strategy update"),
      periodLabel: safeDisplayText(state.periodLabel, "--"),
      clockLabel: safeDisplayText(state.clock, "--"),
      scoreLabel: safeDisplayText(state.scoreLabel, "--"),
      possessionLabel: resolvePossessionDisplay({
        isLive: Boolean(state.isLive),
        isSimulation: Boolean(state.isSimulation),
        possessionTeamId: state.possessionTeamId,
        vantageTeamId: state.vantageTeamId,
        vantageTeamTricode: state.vantageTeamTricode,
        opponentTeamId: state.opponentTeamId,
        opponentTeamTricode: state.opponentTeamTricode,
      }),
      summary: safeDisplayText(evaluation.summary, "No saved recommendation detail."),
      rationale: safeDisplayText(evaluation.rationale, ""),
    };
  } catch {
    return {
      id: crypto.randomUUID(),
      headline: "Strategy update",
      periodLabel: "--",
      clockLabel: "--",
      scoreLabel: "--",
      possessionLabel: "Unknown",
      summary: "This saved history entry could not be fully rendered.",
      rationale: "",
    };
  }
};

const loadSnapshots = (gameId) => {
  if (typeof window === "undefined") return [];
  const raw = readLocalStorage(`${SNAPSHOT_STORAGE_PREFIX}${gameId}`);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(reviveSnapshotEntry) : [];
  } catch {
    return [];
  }
};

const saveSnapshots = (gameId, snapshots) => {
  if (typeof window === "undefined") return;
  writeLocalStorage(
    `${SNAPSHOT_STORAGE_PREFIX}${gameId}`,
    JSON.stringify((snapshots || []).map(serializeSnapshotEntry))
  );
};

const loadAlertsPanelCollapsed = (gameId) => {
  if (typeof window === "undefined" || !gameId) return true;
  const raw = readLocalStorage(`${ALERTS_PANEL_STORAGE_PREFIX}${gameId}`);
  if (raw == null) return true;
  return raw !== "open";
};

const saveAlertsPanelCollapsed = (gameId, collapsed) => {
  if (typeof window === "undefined" || !gameId) return;
  writeLocalStorage(`${ALERTS_PANEL_STORAGE_PREFIX}${gameId}`, collapsed ? "collapsed" : "open");
};

const loadLateGamePanelCollapsed = (gameId) => {
  if (typeof window === "undefined" || !gameId) return true;
  const raw = readLocalStorage(`${LATE_GAME_PANEL_STORAGE_PREFIX}${gameId}`);
  if (raw == null) return true;
  return raw !== "open";
};

const saveLateGamePanelCollapsed = (gameId, collapsed) => {
  if (typeof window === "undefined" || !gameId) return;
  writeLocalStorage(`${LATE_GAME_PANEL_STORAGE_PREFIX}${gameId}`, collapsed ? "collapsed" : "open");
};

const buildSnapshot = (boxScore) => {
  if (!boxScore?.home || !boxScore?.away) return null;
  const players = new Map();
  [boxScore.home, boxScore.away].forEach((team) => {
    (team.players || []).forEach((player) => {
      players.set(player.personId, player);
    });
  });
  return {
    teams: {
      [boxScore.home.teamId]: boxScore.home.totals,
      [boxScore.away.teamId]: boxScore.away.totals,
    },
    players,
  };
};

const diffStats = (start = {}, end = {}) => {
  const diff = {};
  CORE_STAT_FIELDS.forEach((field) => {
    diff[field] = (end?.[field] || 0) - (start?.[field] || 0);
  });
  return diff;
};

const diffSnapshots = (startSnapshot, endSnapshot, basePlayers) => {
  if (!endSnapshot) return null;
  const teamTotals = {};
  let hasNegativeDiff = false;
  Object.keys(endSnapshot.teams || {}).forEach((teamId) => {
    const diff = diffStats(startSnapshot?.teams?.[teamId], endSnapshot.teams[teamId]);
    teamTotals[teamId] = diff;
    if (CORE_STAT_FIELDS.some((field) => (diff[field] || 0) < 0)) {
      hasNegativeDiff = true;
    }
  });
  if (hasNegativeDiff) return null;
  const playerMap = new Map();
  basePlayers.forEach((player) => {
    const start = startSnapshot?.players?.get(player.personId) || {};
    const end = endSnapshot.players?.get(player.personId) || {};
    const diff = diffStats(start, end);
    playerMap.set(player.personId, {
      personId: player.personId,
      firstName: player.firstName || "",
      familyName: player.familyName || "",
      jerseyNum: player.jerseyNum || "",
      position: player.position || "",
      minutes: 0,
      plusMinusPoints: 0,
      ...diff,
    });
  });
  return { teamTotals, playerMap };
};

const getPeriodEndKey = (period) => `period-end-${period}`;

function hasUsedResetTimeout(actions, teamId, currentPeriod) {
  if (!teamId) return false;

  const overtimePhase = Number(currentPeriod) > 4;
  return (actions || []).some((action) => {
    if (String(action?.actionType || "").toLowerCase() !== "timeout") return false;
    if (String(action?.subType || "").toLowerCase() !== "reset") return false;
    if (String(action?.teamId || "") !== String(teamId)) return false;

    const actionPeriod = Number(action?.period || 0);
    if (overtimePhase) return actionPeriod > 4;
    return actionPeriod > 0 && actionPeriod <= 4;
  });
}

const getSegmentSnapshotBounds = (segment, snapshots, currentSnapshot, currentPeriod) => {
  const snapshotEntries = snapshots || [];
  const snapshotByKey = new Map(snapshotEntries.map((s) => [s.key, s]));
  const periodEndEntry = (period) => snapshotByKey.get(getPeriodEndKey(period)) || null;
  const periodEndSnapshot = (period) => periodEndEntry(period)?.snapshot || null;
  const latestSnapshotEntry = snapshotEntries.reduce((latest, entry) => {
    if (!entry?.actionNumber) return latest;
    if (!latest || entry.actionNumber > latest.actionNumber) return entry;
    return latest;
  }, null);

  const zeroSnapshot = { teams: {}, players: new Map() };

  const isLivePeriod = (period) => currentPeriod === period;

  switch (segment) {
    case "all":
      return {
        start: zeroSnapshot,
        startMeta: null,
        end: currentSnapshot,
        endIsLive: false,
      };
    case "q1":
      return {
        start: zeroSnapshot,
        startMeta: null,
        end: periodEndSnapshot(1) || (isLivePeriod(1) ? currentSnapshot : null),
        endIsLive: isLivePeriod(1),
      };
    case "q2":
      return {
        start: periodEndSnapshot(1),
        startMeta: periodEndEntry(1),
        end: periodEndSnapshot(2) || (isLivePeriod(2) ? currentSnapshot : null),
        endIsLive: isLivePeriod(2),
      };
    case "q3":
      return {
        start: periodEndSnapshot(2),
        startMeta: periodEndEntry(2),
        end: periodEndSnapshot(3) || (isLivePeriod(3) ? currentSnapshot : null),
        endIsLive: isLivePeriod(3),
      };
    case "q4":
      return {
        start: periodEndSnapshot(3),
        startMeta: periodEndEntry(3),
        end: periodEndSnapshot(4) || (isLivePeriod(4) ? currentSnapshot : null),
        endIsLive: isLivePeriod(4),
      };
    case "first-half":
      return {
        start: zeroSnapshot,
        startMeta: null,
        end:
          periodEndSnapshot(2) ||
          ((currentPeriod === 1 || currentPeriod === 2) ? currentSnapshot : null),
        endIsLive: currentPeriod === 1 || currentPeriod === 2,
      };
    case "second-half":
      return {
        start: periodEndSnapshot(2),
        startMeta: periodEndEntry(2),
        end:
          periodEndSnapshot(4) ||
          ((currentPeriod === 3 || currentPeriod === 4) ? currentSnapshot : null),
        endIsLive: currentPeriod === 3 || currentPeriod === 4,
      };
    case "q1-q3":
      return {
        start: zeroSnapshot,
        startMeta: null,
        end:
          periodEndSnapshot(3) ||
          ((currentPeriod === 1 || currentPeriod === 2 || currentPeriod === 3) ? currentSnapshot : null),
        endIsLive: currentPeriod === 3,
      };
    default:
      return null;
  }
};

const foulsClass = (fouls, stylesRef, warningCount = 4, limitCount = 5) => {
  const safeFouls = fouls || 0;
  if (safeFouls < warningCount) return stylesRef.pfBlack;
  if (safeFouls < limitCount) return stylesRef.pfYellow;
  return stylesRef.pfRed;
};

const isRotationsTeam = (team) => isWashingtonTeam(team) || isCapitalCityTeam(team);
const CURRENT_ROSTER_STALE_TIME_MS = 5 * 60 * 1000;

const getClockSortValue = (clock) => {
  const normalized = normalizeClock(clock);
  const [minutesRaw, secondsRaw] = normalized.split(":");
  const minutes = Number(minutesRaw);
  const seconds = Number(secondsRaw);
  if (Number.isNaN(minutes) || Number.isNaN(seconds)) return -1;
  return (minutes * 60) + seconds;
};

const compareActionsByChronology = (a, b) => {
  const aPeriod = Number(a?.period) || 0;
  const bPeriod = Number(b?.period) || 0;
  if (aPeriod !== bPeriod) return aPeriod - bPeriod;

  const aClock = getClockSortValue(a?.clock);
  const bClock = getClockSortValue(b?.clock);
  if (aClock !== bClock) return bClock - aClock;

  const aOrder = Number(a?.orderNumber ?? a?.actionNumber ?? 0);
  const bOrder = Number(b?.orderNumber ?? b?.actionNumber ?? 0);
  return aOrder - bOrder;
};

export default function Game({ variant = "full" }) {
  const { gameId } = useParams();
  const { user, canUseMatchUps, accountsEnabled } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const dateParam = params.get("d");
  const analysisRecordParam = String(params.get("analysis") || "").trim();
  const courtBackUrl = dateParam ? `/g/${gameId}?d=${dateParam}` : `/g/${gameId}`;
  const urlSegmentParam = params.get("segment");
  const segmentFromUrl = useMemo(() => {
    const map = {
      Q1: "q1",
      Q2: "q2",
      Q3: "q3",
      Q4: "q4",
      "Q1-Q3": "q1-q3",
      "1H": "first-half",
      "2H": "second-half",
    };
    return urlSegmentParam ? map[urlSegmentParam] ?? "all" : "all";
  }, [urlSegmentParam]);
  const [segment, setSegment] = useState(segmentFromUrl);
  const [snapshots, setSnapshots] = useState(() => loadSnapshots(gameId));
  const statsNavRef = useRef(null);
  const boxScoreNavRef = useRef(null);
  const pbpWheelRef = useRef(null);
  const pbpWheelInnerRef = useRef(null);
  const lockButtonRef = useRef(null);
  const lockTimeoutRef = useRef(null);
  const lockStyleRef = useRef(null);
  const holdTimerRef = useRef(null);
  const holdTargetRef = useRef(null);
  const holdPointerStartRef = useRef(null);
  const [isLocked, setIsLocked] = useState(false);
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [savingNewNote, setSavingNewNote] = useState(false);
  const [noteSourceAction, setNoteSourceAction] = useState(null);
  const [noteForm, setNoteForm] = useState({
    period: "--",
    minutes: "--",
    seconds: "--",
    text: "",
    tags: [],
  });
  const [analysisModalOpen, setAnalysisModalOpen] = useState(false);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [analysisResult, setAnalysisResult] = useState(null);
  const [analysisUniformOpen, setAnalysisUniformOpen] = useState(false);
  const [analysisSaveStatus, setAnalysisSaveStatus] = useState("");
  const [analysisSaving, setAnalysisSaving] = useState(false);
  const [analysisForm, setAnalysisForm] = useState(() => buildInitialAnalysisForm(null, false));
  const [selectedPreparedAnalysisSegmentKey, setSelectedPreparedAnalysisSegmentKey] = useState("");
  const analysisRequestRef = useRef({ id: 0, controller: null });
  const analysisMaxFollowsLiveRef = useRef(true);
  const [strategyVantageTeamId, setStrategyVantageTeamId] = useState("");
  const [strategyFeedback, setStrategyFeedback] = useState(() => buildDefaultStrategyFeedback());
  const [strategyOverrides, setStrategyOverrides] = useState(() => buildDefaultStrategyOverrides());
  const [strategyManualOpen, setStrategyManualOpen] = useState(false);
  const [strategyOverrideDraft, setStrategyOverrideDraft] = useState(() => buildStrategyOverrideDraft(null));
  const [strategyFeedbackSaving, setStrategyFeedbackSaving] = useState(false);
  const [strategyFeedbackStatus, setStrategyFeedbackStatus] = useState("");
  const [alertsPanelCollapsed, setAlertsPanelCollapsed] = useState(() => loadAlertsPanelCollapsed(gameId));
  const [strategyPanelCollapsed, setStrategyPanelCollapsed] = useState(() => loadLateGamePanelCollapsed(gameId));
  const [strategyFeedbackModalOpen, setStrategyFeedbackModalOpen] = useState(false);
  const [strategyHistoryModalOpen, setStrategyHistoryModalOpen] = useState(false);
  const [strategyHistoryRecords, setStrategyHistoryRecords] = useState([]);
  const [strategyHistoryLoading, setStrategyHistoryLoading] = useState(false);
  const [strategyHistoryStatus, setStrategyHistoryStatus] = useState("");
  const [freshnessNowMs, setFreshnessNowMs] = useState(() => Date.now());
  const gameLiveStateShadowRef = useRef({ key: "", controller: null, errorKeys: new Set() });
  const strategyHistorySaveRef = useRef("");
  const isAtc = variant === "atc";
  const showExtras = !isAtc;
  const notesParams = useMemo(() => {
    const nextParams = new URLSearchParams();
    if (dateParam) nextParams.set("d", dateParam);
    nextParams.set("from", isAtc ? "atc" : "full");
    const query = nextParams.toString();
    return query ? `?${query}` : "";
  }, [dateParam, isAtc]);

  const handleScrollToAdvanced = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const handleScrollToBoxScore = () => {
    if (!boxScoreNavRef.current) return;
    const top = window.scrollY + boxScoreNavRef.current.getBoundingClientRect().top;
    const header = document.querySelector("header");
    const offset = header?.getBoundingClientRect().height || 0;
    window.scrollTo({ top: Math.max(0, top - offset), behavior: "smooth" });
  };

  const segmentParam = useMemo(() => {
    const map = {
      q1: "Q1",
      q2: "Q2",
      q3: "Q3",
      q4: "Q4",
      "q1-q3": "Q1-Q3",
      "first-half": "1H",
      "second-half": "2H",
      all: null,
    };
    return map[segment] ?? null;
  }, [segment]);

  useEffect(() => {
    setSegment(segmentFromUrl);
  }, [segmentFromUrl]);

  useEffect(() => {
    if (!isAtc) return undefined;
    const preventAction = (event) => {
      if (!isLocked) return;
      if (lockButtonRef.current && lockButtonRef.current.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const preventScroll = (event) => {
      if (!isLocked) return;
      event.preventDefault();
    };
    document.addEventListener("click", preventAction, true);
    document.addEventListener("mousedown", preventAction, true);
    document.addEventListener("touchstart", preventAction, true);
    document.addEventListener("touchmove", preventScroll, { passive: false });
    document.addEventListener("wheel", preventScroll, { passive: false });
    return () => {
      document.removeEventListener("click", preventAction, true);
      document.removeEventListener("mousedown", preventAction, true);
      document.removeEventListener("touchstart", preventAction, true);
      document.removeEventListener("touchmove", preventScroll);
      document.removeEventListener("wheel", preventScroll);
    };
  }, [isAtc, isLocked]);

  useEffect(() => {
    if (!isAtc) return undefined;
    const bodyStyle = document.body?.style;
    const htmlStyle = document.documentElement?.style;
    if (!bodyStyle || !htmlStyle) return undefined;
    if (isLocked) {
      if (!lockStyleRef.current) {
        lockStyleRef.current = {
          overflow: bodyStyle.overflow,
          userSelect: bodyStyle.userSelect,
          touchAction: htmlStyle.touchAction,
        };
      }
      bodyStyle.overflow = "hidden";
      bodyStyle.userSelect = "none";
      htmlStyle.touchAction = "none";
    } else {
      const previous = lockStyleRef.current;
      if (previous) {
        bodyStyle.overflow = previous.overflow || "";
        bodyStyle.userSelect = previous.userSelect || "";
        htmlStyle.touchAction = previous.touchAction || "";
      }
      lockStyleRef.current = null;
    }
    return () => {
      const previous = lockStyleRef.current;
      if (previous) {
        bodyStyle.overflow = previous.overflow || "";
        bodyStyle.userSelect = previous.userSelect || "";
        htmlStyle.touchAction = previous.touchAction || "";
        lockStyleRef.current = null;
      }
    };
  }, [isAtc, isLocked]);

  const clearLockTimeout = () => {
    if (lockTimeoutRef.current) {
      clearTimeout(lockTimeoutRef.current);
      lockTimeoutRef.current = null;
    }
  };

  const startLockPress = () => {
    if (!isAtc) return;
    clearLockTimeout();
    lockTimeoutRef.current = setTimeout(() => {
      setIsLocked((prev) => !prev);
      lockTimeoutRef.current = null;
    }, 2000);
  };

  const endLockPress = () => {
    clearLockTimeout();
  };

  const handleSegmentChange = (nextSegment) => {
    setSegment(nextSegment);
    const nextParams = new URLSearchParams(params);
    const nextApiSegment = {
      q1: "Q1",
      q2: "Q2",
      q3: "Q3",
      q4: "Q4",
      "q1-q3": "Q1-Q3",
      "first-half": "1H",
      "second-half": "2H",
      all: null,
    }[nextSegment] ?? null;
    if (nextApiSegment) {
      nextParams.set("segment", nextApiSegment);
    } else {
      nextParams.delete("segment");
    }
    setParams(nextParams);
  };

  const {
    data: game,
    dataUpdatedAt: gameDataUpdatedAt,
    isFetching: isGameFetching,
    isRefetchError: isGameRefetchError,
    isLoading,
    error,
  } = useGame(gameId, {
    segment: segmentParam,
    dateStr: dateParam,
    refetchInterval: (query) => getGamePollingInterval(query.state.data, { gameId }),
    refetchIntervalInBackground: false,
  });

  const { data: minutesData } = useMinutes(gameId, {
    optional: true,
    refetchInterval: () => getGamePollingInterval(game, { gameId }),
    refetchIntervalInBackground: false,
  });

  const isSummerLeagueMatch = isSummerLeagueGame(gameId);
  const hasKeyedNbaEvents = /^(00|20)/.test(String(gameId || ''))
    && game?.feedAvailability?.source === 'nba-api' && game?.feedAvailability?.playByPlay;
  const nbaTwoPointShots = hasKeyedNbaEvents
    ? (game?.playByPlayActions || []).filter((action) => action.actionType === '2pt') : [];
  const hasNbaShotLocations = nbaTwoPointShots.length > 0
    && nbaTwoPointShots.filter((action) => action.shotDistance != null && Number.isFinite(Number(action.shotDistance))).length / nbaTwoPointShots.length >= 0.95;
  const showEventSections = !game?.feedAvailability?.limited || hasKeyedNbaEvents;
  const showAdvancedLayout = !game?.feedAvailability?.limited || hasNbaShotLocations;
  const shouldShowFreshness = Number(game?.gameStatus || 0) === 2 || isGameDayPollingGame(game || gameId);
  const shouldRefreshFreshnessClock = shouldShowFreshness && Number(game?.gameStatus || 0) === 2;
  const freshness = buildFreshnessSummary({
    dataUpdatedAt: gameDataUpdatedAt,
    actions: game?.playByPlayActions || [],
    now: freshnessNowMs,
    isFetching: isGameFetching,
    refreshFailed: isGameRefetchError,
  });

  useEffect(() => {
    if (!shouldRefreshFreshnessClock) return undefined;
    const intervalId = window.setInterval(() => setFreshnessNowMs(Date.now()), 1000);
    return () => window.clearInterval(intervalId);
  }, [shouldRefreshFreshnessClock]);

  useEffect(() => () => {
    gameLiveStateShadowRef.current.controller?.abort();
  }, []);

  useEffect(() => {
    if (!gameId || !game || game._snapshotSavedAt) return undefined;
    const shadowKey = buildGameLiveStateShadowKey(game, minutesData);
    if (!shadowKey || gameLiveStateShadowRef.current.key === shadowKey) return undefined;

    const previous = gameLiveStateShadowRef.current;
    previous.controller?.abort();
    const controller = new AbortController();
    gameLiveStateShadowRef.current = {
      key: shadowKey,
      controller,
      errorKeys: previous.errorKeys || new Set(),
    };

    let cancelled = false;
    upsertGameLiveStateShadow({
      gameId,
      game,
      minutesData,
      signal: controller.signal,
      timeoutMs: 12_000,
    }).catch((error) => {
      if (cancelled || error?.name === "AbortError" || error?.name === "TimeoutError") return;
      const errorKey = `${gameId}:${error?.message || "unknown"}`;
      const errorKeys = gameLiveStateShadowRef.current.errorKeys || new Set();
      if (errorKeys.has(errorKey)) return;
      errorKeys.add(errorKey);
      recordClientError({
        source: "game-live-state-shadow",
        message: error?.message || "Unable to update game state cache.",
        route: window.location.hash || window.location.pathname || "",
        userAgent: window.navigator?.userAgent || "",
      });
    }).finally(() => {
      if (!cancelled && gameLiveStateShadowRef.current.controller === controller) {
        gameLiveStateShadowRef.current.controller = null;
      }
    });

    return () => {
      cancelled = true;
    };
  }, [game, gameId, minutesData]);

  const awayTeamScope = getPregameTeamScopeForTeam(game?.awayTeam, game);
  const homeTeamScope = getPregameTeamScopeForTeam(game?.homeTeam, game);
  const awayLeague = inferLeagueFromTeamId(game?.awayTeam?.teamId);
  const homeLeague = inferLeagueFromTeamId(game?.homeTeam?.teamId);
  const currentGameNbaRosterTeamIds = useMemo(() => (
    [...new Set([
      awayLeague === "nba" ? game?.awayTeam?.teamId : "",
      homeLeague === "nba" ? game?.homeTeam?.teamId : "",
    ].map((value) => String(value || "").trim()).filter(Boolean))]
  ), [awayLeague, game?.awayTeam?.teamId, game?.homeTeam?.teamId, homeLeague]);

  const { data: currentNbaRostersPayload } = useQuery({
    queryKey: ["game-current-nba-rosters", currentGameNbaRosterTeamIds],
    queryFn: ({ signal }) => fetchCurrentNbaRosters({ teamIds: currentGameNbaRosterTeamIds, signal }),
    enabled: !isSummerLeagueMatch && currentGameNbaRosterTeamIds.length > 0,
    staleTime: CURRENT_ROSTER_STALE_TIME_MS,
    retry: 1,
  });

  const { data: currentGLeagueRostersPayload } = useQuery({
    queryKey: ["game-current-gleague-rosters"],
    queryFn: ({ signal }) => fetchCurrentGLeagueRosters({ signal }),
    enabled: !isSummerLeagueMatch && (awayLeague === "gleague" || homeLeague === "gleague"),
    staleTime: CURRENT_ROSTER_STALE_TIME_MS,
    retry: 1,
  });

  const { data: awayRemoteRoster } = useQuery({
    queryKey: ["game-roster-caps", awayTeamScope],
    queryFn: () => fetchRemotePregamePlayers(awayTeamScope),
    enabled: Boolean(awayTeamScope),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const { data: homeRemoteRoster } = useQuery({
    queryKey: ["game-roster-caps", homeTeamScope],
    queryFn: () => fetchRemotePregamePlayers(homeTeamScope),
    enabled: Boolean(homeTeamScope),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const { data: periodSnapshots = [] } = useQuery({
    queryKey: ["period-snapshots", gameId],
    queryFn: async () => {
      if (!supabase || !gameId) return [];
      const { data, error: fetchError } = await supabase
        .from("period_snapshots")
        .select("period,team_id,totals")
        .eq("game_id", gameId);
      if (fetchError) throw fetchError;
      return data || [];
    },
    enabled: Boolean(gameId) && Boolean(supabase),
    staleTime: 30_000,
    refetchInterval: () => (game?.gameStatus === 2 ? 60_000 : false),
    refetchIntervalInBackground: false,
  });

  const { homeTeam, awayTeam, teamStats, boxScore, officials, callsAgainst } = game || {};
  const publishedOfficialsInputKey = useMemo(() => (officials || []).map((official) => [
    official?.personId || official?.officialId || official?.name || official?.fullName || "",
    official?.jerseyNum || official?.jerseyNumber || "",
    official?.roleKey || official?.role || "",
  ].join(":")).join("|"), [officials]);
  const homeTeamId = homeTeam?.teamId ?? null;
  const awayTeamId = awayTeam?.teamId ?? null;
  const isWashingtonGame = isWashingtonTeam(homeTeam) || isWashingtonTeam(awayTeam);
  const isRotationsGame = isRotationsTeam(homeTeam) || isRotationsTeam(awayTeam);
  const shouldUseSharedAnalysisRecaps = isRotationsGame || isLiveAuditGame(gameId);
  const [publishedOfficialOrder, setPublishedOfficialOrder] = useState(null);
  const [publishedOfficialAssignment, setPublishedOfficialAssignment] = useState(null);
  const displayedOfficials = useMemo(
    () => mergeOfficialsWithPublishedAssignment(officials, publishedOfficialAssignment),
    [officials, publishedOfficialAssignment]
  );
  const timeouts = game?.timeouts;
  const isPregame = game?.gameStatus === 1;
  const challenges = useMemo(() => game ? deriveGameChallenges(game) : null, [game]);
  const defaultChallenges = { challengesTotal: 0, challengesWon: 0 };
  const awayChallenges = challenges?.away || defaultChallenges;
  const homeChallenges = challenges?.home || defaultChallenges;
  const isLive = game?.gameStatus === 2;
  const livePeriodBreak = resolveLivePeriodBreak(game);
  const status = livePeriodBreak?.status || (game ? gameStatusLabel(game) : "");
  const clock = isLive
    ? (livePeriodBreak ? livePeriodBreak.clock : normalizeClock(game?.gameClock))
    : null;
  const useSnapshots = isLive;
  const hasAnalysisData = (game?.playByPlayActions || []).length > 0;
  const analysisDisabledReason = isPregame
    ? "Analysis is available after tip-off."
    : !hasAnalysisData
      ? "Analysis is available once play-by-play data is available."
      : "";
  const completedAnalysisSegments = useMemo(
    () => (hasAnalysisData ? buildCompletedAnalysisSegments(game, isLive) : []),
    [game, hasAnalysisData, isLive]
  );
  const cachedAnalysisSegmentsQueryKey = useMemo(
    () => ["game-analysis-segments", gameId || ""],
    [gameId]
  );
  const {
    data: cachedAnalysisSegments = [],
    error: cachedAnalysisSegmentsError,
    refetch: refetchCachedAnalysisSegments,
  } = useQuery({
    queryKey: cachedAnalysisSegmentsQueryKey,
    queryFn: ({ signal }) => listCachedGameAnalyses(gameId, { signal, timeoutMs: 12_000 }),
    enabled: Boolean(gameId) && hasAnalysisData && shouldUseSharedAnalysisRecaps,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    refetchInterval: () => (isLive ? 60_000 : false),
    refetchIntervalInBackground: false,
  });
  const preparedAnalysisSegments = useMemo(() => {
    const byKey = new Map(
      cachedAnalysisSegments
        .filter((record) => record?.analysisResult)
        .map((record) => [String(record.segmentKey || "").trim(), record])
    );
    return completedAnalysisSegments
      .map((segmentRecord) => ({
        ...segmentRecord,
        cachedRecord: byKey.get(segmentRecord.key) || null,
      }))
      .filter((segmentRecord) => segmentRecord.cachedRecord);
  }, [cachedAnalysisSegments, completedAnalysisSegments]);
  const preparedAnalysisSegmentOptions = useMemo(() => {
    const availableByKey = new Map(preparedAnalysisSegments.map((record) => [record.key, record]));
    return PREPARED_ANALYSIS_SEGMENT_OPTIONS.map((option) => {
      const segmentRecord = availableByKey.get(option.key);
      return {
        ...option,
        form: segmentRecord?.form || null,
        cachedRecord: segmentRecord?.cachedRecord || null,
      };
    });
  }, [preparedAnalysisSegments]);
  const hasPreparedAnalysisSegments = preparedAnalysisSegments.length > 0;
  const analysisPrewarmAttemptRef = useRef(new Map());

  useEffect(() => {
    if (!gameId || !user?.id || !isWashingtonGame || !hasAnalysisData || !shouldUseSharedAnalysisRecaps || game?._snapshotSavedAt) return;
    const cachedKeys = new Set(cachedAnalysisSegments.map((record) => String(record?.segmentKey || "").trim()));
    const missingKeys = completedAnalysisSegments
      .map((record) => record.key)
      .filter((key) => !cachedKeys.has(key));
    // Revalidate completed ranges after source corrections, even if every
    // key already exists. The server compares hashes and avoids new AI calls.
    const signature = `${gameId}:${missingKeys.join(",")}:revalidate`;
    const now = Date.now();
    if (now - Number(analysisPrewarmAttemptRef.current.get(signature) || 0) < (missingKeys.length ? 60_000 : 300_000)) return;
    analysisPrewarmAttemptRef.current.set(signature, now);

    const controller = new AbortController();
    requestGameAnalysisPrewarm(gameId, { signal: controller.signal })
      .then(() => refetchCachedAnalysisSegments())
      .catch((prewarmError) => {
        if (prewarmError?.name !== "AbortError" && prewarmError?.name !== "TimeoutError") {
          console.warn("Unable to prepare completed game-analysis segments.", prewarmError);
        }
      });
    return () => controller.abort();
  }, [
    cachedAnalysisSegments,
    completedAnalysisSegments,
    gameId,
    hasAnalysisData,
    isWashingtonGame,
    refetchCachedAnalysisSegments,
    shouldUseSharedAnalysisRecaps,
    user?.id,
  ]);

  useEffect(() => {
    let cancelled = false;
    let assignmentFound = false;
    let refreshInFlight = false;
    let refreshTimer;

    const refreshAssignment = async (forceRefresh = false) => {
      if (refreshInFlight) return;
      refreshInFlight = true;
      try {
        const assignment = await fetchPublishedAssignmentForGame(game, { forceRefresh });
        if (cancelled) return;
        setPublishedOfficialAssignment(assignment);
        if (assignment?.crew?.length) {
          assignmentFound = true;
          if (refreshTimer) window.clearInterval(refreshTimer);
          setPublishedOfficialOrder(assignment.crew.map((official) => official.name));
          return;
        }
        setPublishedOfficialOrder(officials?.length ? await fetchPublishedOrderForOfficials(officials) : null);
      } finally {
        refreshInFlight = false;
      }
    };

    refreshAssignment();
    if (game?.gameStatus === 1) {
      // Officials may be published after a dashboard was opened. Check at a
      // low cadence and force the upstream cache to refresh until crews appear.
      refreshTimer = window.setInterval(() => {
        if (!assignmentFound) refreshAssignment(true);
      }, 2 * 60 * 1000);
    }

    return () => {
      cancelled = true;
      if (refreshTimer) window.clearInterval(refreshTimer);
    };
  }, [awayTeamId, game?.gameStatus, gameId, homeTeamId, publishedOfficialsInputKey]);

  const basePlayers = useMemo(() => {
    const identifyBoxScorePlayers = (players, teamId) => (players || []).map((player, index) => ({
      ...player,
      teamId: player?.teamId ?? teamId,
      // NBA box scores list the five starters first. Preserve an explicit starter
      // value when one is supplied, otherwise retain that ordering as the fallback.
      starter: player?.starter ?? player?.isStarter ?? index < 5,
    }));
    return [
      ...identifyBoxScorePlayers(boxScore?.away?.players, awayTeam?.teamId),
      ...identifyBoxScorePlayers(boxScore?.home?.players, homeTeam?.teamId),
    ];
  }, [awayTeam?.teamId, boxScore?.away?.players, boxScore?.home?.players, homeTeam?.teamId]);

  const getRosterForTeam = (team, teamScope, remoteRoster, gameRosterPlayers) => {
    const teamId = String(team?.teamId || "").trim();
    const league = inferLeagueFromTeamId(teamId);
    const liveRosterTeams = league === "gleague"
      ? currentGLeagueRostersPayload?.teams
      : currentNbaRostersPayload?.teams;
    const apiRoster = normalizeLiveRosterPlayers(
      isSummerLeagueMatch ? gameRosterPlayers : liveRosterTeams?.[teamId]?.players,
      teamId
    );

    let linkedSharedRoster = [];
    if (teamScope) {
      const localRoster = loadPregamePlayersPayload(teamScope);
      const sharedRoster = resolveSharedPregamePlayersPayload(localRoster, remoteRoster).players;
      linkedSharedRoster = linkPregamePlayersToApiPlayers(sharedRoster, apiRoster);
    }

    return buildMatchupRosterPool({
      teamId,
      teamScope,
      sharedPlayers: linkedSharedRoster,
      liveRosterTeams,
      gameRosterPlayers,
      isSummerLeague: isSummerLeagueMatch,
    });
  };

  const awayRosterPlayers = useMemo(
    () => getRosterForTeam(game?.awayTeam, awayTeamScope, awayRemoteRoster, boxScore?.away?.players),
    [
      awayRemoteRoster,
      awayTeamScope,
      boxScore?.away?.players,
      currentGLeagueRostersPayload?.teams,
      currentNbaRostersPayload?.teams,
      game?.awayTeam,
      isSummerLeagueMatch,
    ]
  );

  const homeRosterPlayers = useMemo(
    () => getRosterForTeam(game?.homeTeam, homeTeamScope, homeRemoteRoster, boxScore?.home?.players),
    [
      boxScore?.home?.players,
      currentGLeagueRostersPayload?.teams,
      currentNbaRostersPayload?.teams,
      game?.homeTeam,
      homeRemoteRoster,
      homeTeamScope,
      isSummerLeagueMatch,
    ]
  );

  const matchupDefaultTeamIds = useMemo(() => [
    String(game?.awayTeam?.teamId || "").trim(),
    String(game?.homeTeam?.teamId || "").trim(),
  ].filter(Boolean), [game?.awayTeam?.teamId, game?.homeTeam?.teamId]);

  const { data: matchupDefaultsPayload } = useQuery({
    queryKey: ["nba-matchup-defaults", matchupDefaultTeamIds],
    queryFn: ({ signal }) => fetchNbaMatchupDefaults({ teamIds: matchupDefaultTeamIds, signal }),
    enabled: canUseMatchUps && !isSummerLeagueMatch && matchupDefaultTeamIds.length === 2,
    staleTime: 2 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const awayProjectedStarterIds = useMemo(() => buildMatchupDefaultLineup({
    teamId: game?.awayTeam?.teamId,
    defaultTeam: matchupDefaultsPayload?.teams?.[String(game?.awayTeam?.teamId || "")],
    roster: awayRosterPlayers,
  })?.playerIds.filter(Boolean) || [], [awayRosterPlayers, game?.awayTeam?.teamId, matchupDefaultsPayload]);

  const homeProjectedStarterIds = useMemo(() => buildMatchupDefaultLineup({
    teamId: game?.homeTeam?.teamId,
    defaultTeam: matchupDefaultsPayload?.teams?.[String(game?.homeTeam?.teamId || "")],
    roster: homeRosterPlayers,
  })?.playerIds.filter(Boolean) || [], [game?.homeTeam?.teamId, homeRosterPlayers, matchupDefaultsPayload]);

  const awayMinuteCapsByPersonId = useMemo(() => new Map(
    awayRosterPlayers
      .map((player) => [String(player?.personId || "").trim(), player?.cap])
      .filter(([personId, cap]) => personId && cap !== "" && cap != null)
  ), [awayRosterPlayers]);

  const homeMinuteCapsByPersonId = useMemo(() => new Map(
    homeRosterPlayers
      .map((player) => [String(player?.personId || "").trim(), player?.cap])
      .filter(([personId, cap]) => personId && cap !== "" && cap != null)
  ), [homeRosterPlayers]);

  const currentSnapshot = useMemo(() => buildSnapshot(boxScore), [boxScore]);

  useEffect(() => {
    if (!gameId || !boxScore || !game || !useSnapshots) return;
    const existing = loadSnapshots(gameId);
    const existingKeys = new Set(existing.map((s) => s.key));
    const additions = [];
    const snapshot = buildSnapshot(boxScore);
    if (!snapshot) return;

    (game.playByPlayActions || []).forEach((action) => {
      if (action.actionType === "period" && action.subType === "end") {
        if (action.period !== game.period) return;
        const key = getPeriodEndKey(action.period);
        if (!existingKeys.has(key)) {
          additions.push({
            key,
            type: "period-end",
            period: action.period,
            clock: action.clock,
            actionNumber: action.actionNumber,
            snapshot,
            updatedAt: Date.now(),
          });
          existingKeys.add(key);
        }
      }
      if (action.actionType === "timeout") {
        const key = `timeout-${action.actionNumber}`;
        if (!existingKeys.has(key)) {
          additions.push({
            key,
            type: "timeout",
            period: action.period,
            clock: action.clock,
            actionNumber: action.actionNumber,
            snapshot,
            updatedAt: Date.now(),
          });
          existingKeys.add(key);
        }
      }
    });

    if (additions.length) {
      const nextSnapshots = [...existing, ...additions];
      saveSnapshots(gameId, nextSnapshots);
      setSnapshots(nextSnapshots);
    }
  }, [gameId, boxScore, game, useSnapshots]);

  useEffect(() => {
    setSnapshots(loadSnapshots(gameId));
  }, [gameId]);

  useEffect(() => {
    if (!analysisModalOpen) return;
    if (isLive && analysisMaxFollowsLiveRef.current) {
      setAnalysisForm((prev) => {
        const nextDefaults = buildInitialAnalysisForm(game, isLive);
        if (prev.segmentShortcut && prev.segmentShortcut !== "custom") {
          return prev;
        }
        return {
          ...prev,
          segmentShortcut: prev.segmentShortcut,
          maxPeriod: nextDefaults.maxPeriod,
          maxMinutes: nextDefaults.maxMinutes,
          maxSeconds: nextDefaults.maxSeconds,
        };
      });
    }
  }, [analysisModalOpen, game, isLive]);

  useEffect(() => {
    if (!awayTeamId || !homeTeamId) return;
    const current = String(strategyVantageTeamId || "").trim();
    if (current === String(awayTeamId) || current === String(homeTeamId)) return;
    if (isWashingtonTeam(awayTeam)) {
      setStrategyVantageTeamId(String(awayTeamId));
      return;
    }
    if (isWashingtonTeam(homeTeam)) {
      setStrategyVantageTeamId(String(homeTeamId));
      return;
    }
    setStrategyVantageTeamId(String(homeTeamId));
  }, [awayTeam, awayTeamId, homeTeam, homeTeamId, strategyVantageTeamId]);

  useEffect(() => {
    setAlertsPanelCollapsed(loadAlertsPanelCollapsed(gameId));
    setStrategyPanelCollapsed(loadLateGamePanelCollapsed(gameId));
  }, [gameId]);

  useEffect(() => {
    let cancelled = false;
    if (!analysisRecordParam || !user?.id || !gameId) return () => {
      cancelled = true;
    };

    const loadSavedAnalysis = async () => {
      try {
        const record = accountsEnabled
          ? await getSavedToolRecordRemote(user.id, analysisRecordParam)
          : getSavedToolRecord(user.id, analysisRecordParam);
        if (cancelled || !record || record.type !== TOOL_RECORD_TYPES.GAME_ANALYSIS) return;
        const payload = record.payload && typeof record.payload === "object" ? record.payload : {};
        if (String(payload.gameId || "") !== String(gameId || "")) return;
        if (payload.analysisForm && typeof payload.analysisForm === "object") {
          analysisMaxFollowsLiveRef.current = false;
          setAnalysisForm(payload.analysisForm);
        }
        setAnalysisResult(payload.analysisResult || null);
        setAnalysisUniformOpen(false);
        setSelectedPreparedAnalysisSegmentKey("");
        setAnalysisSaveStatus(`Loaded from My Vault: ${record.title}`);
        setAnalysisError("");
        setAnalysisModalOpen(true);
      } catch (error) {
        if (!cancelled) {
          setAnalysisError(error?.message || "Unable to load saved analysis.");
          setAnalysisModalOpen(true);
        }
      }
    };

    loadSavedAnalysis();
    return () => {
      cancelled = true;
    };
  }, [accountsEnabled, analysisRecordParam, gameId, user?.id]);

  const segmentStats = homeTeam?.teamId && awayTeam?.teamId
    ? aggregateSegmentStats({
      gameId,
      actions: game?.playByPlayActions || [],
      segment,
      minutesData,
      homeTeam,
      awayTeam,
      basePlayers,
      currentPeriod: game?.period,
      currentClock: game?.gameClock,
      isLive,
    })
    : { playerMap: new Map(), teamTotals: {} };

  const periodSnapshotMap = useMemo(() => {
    if (!periodSnapshots.length) return null;
    const map = new Map();
    periodSnapshots.forEach((row) => {
      if (![2, PERIOD_SNAPSHOT_CAPTURE_VERSION].includes(row.totals?._captureVersion)) return;
      const period = Number(row.period);
      const teamId = String(row.team_id);
      if (!map.has(period)) map.set(period, new Map());
      map.get(period).set(teamId, row.totals || {});
    });
    return map;
  }, [periodSnapshots]);

  const segmentSnapshotTotals = useMemo(() => {
    if (!periodSnapshotMap || !homeTeam?.teamId || !awayTeam?.teamId) return null;
    const segmentPeriodsMap = {
      q1: { start: 0, end: 1 },
      q2: { start: 1, end: 2 },
      q3: { start: 2, end: 3 },
      q4: { start: 3, end: 4 },
      "first-half": { start: 0, end: 2 },
      "second-half": { start: 2, end: 4 },
      "q1-q3": { start: 0, end: 3 },
    };
    const bounds = segmentPeriodsMap[segment];
    if (!bounds) return null;
    const endTotals = periodSnapshotMap.get(bounds.end);
    if (!endTotals) return null;
    const startTotals = bounds.start === 0 ? null : periodSnapshotMap.get(bounds.start);
    if (bounds.start !== 0 && !startTotals) return null;
    const buildTotals = (teamId) =>
      diffStats(startTotals?.get(teamId), endTotals.get(teamId));
    return {
      [awayTeamId]: buildTotals(String(awayTeamId)),
      [homeTeamId]: buildTotals(String(homeTeamId)),
    };
  }, [periodSnapshotMap, segment, awayTeamId, homeTeamId]);

  const killHighlights = useMemo(() => buildWashingtonKillHighlights(game), [game]);

  const pbpWheelItems = useMemo(() => {
    const actions = game?.playByPlayActions || [];
    const filtered = actions.filter((action) => (
      isWashingtonGame || action.actionType === "2pt" ||
      action.actionType === "3pt" ||
      action.actionType === "turnover" ||
      action.actionType === "foul" ||
      action.actionType === "timeout" ||
      killHighlights.has(playByPlayActionKey(action))
    ));
    const sorted = filtered.slice().sort(compareActionsByChronology);
    return sorted.slice(-16);
  }, [game?.playByPlayActions, killHighlights, isWashingtonGame]);

  const videoEventIdByActionNumber = useMemo(
    () => buildVideoEventIdByActionNumber(game?.playByPlayActions || []),
    [game?.playByPlayActions]
  );

  const openingJumpTeamId = useMemo(() => {
    const actions = game?.playByPlayActions || [];
    const ordered = actions.slice().sort(compareActionsByChronology);
    const openingJump = ordered.find((action) => {
      const type = String(action.actionType || "").toLowerCase();
      const desc = String(action.description || action.descriptor || action.subType || "").toLowerCase();
      return type.includes("jump") || desc.includes("jump ball");
    });
    if (!openingJump) return null;
    const candidate =
      openingJump.jumpBallWonTeamId ??
      openingJump.winningTeamId ??
      openingJump.possessionTeamId ??
      openingJump.teamId ??
      openingJump.teamIdPossession ??
      null;
    return candidate != null ? String(candidate) : null;
  }, [game?.playByPlayActions]);

  const possessionTeams = useMemo(() => {
    if (!openingJumpTeamId || !awayTeamId || !homeTeamId) {
      return [null, null, null, null];
    }
    const awayId = String(awayTeamId);
    const homeId = String(homeTeamId);
    if (openingJumpTeamId !== awayId && openingJumpTeamId !== homeId) {
      return [null, null, null, null];
    }
    return [
      openingJumpTeamId === awayId ? awayTeam : homeTeam,
      openingJumpTeamId === awayId ? homeTeam : awayTeam,
      openingJumpTeamId === awayId ? homeTeam : awayTeam,
      openingJumpTeamId === awayId ? awayTeam : homeTeam,
    ];
  }, [openingJumpTeamId, awayTeam, homeTeam]);

  const quarterPoints = useMemo(() => {
    const totals = {
      away: [0, 0, 0, 0],
      home: [0, 0, 0, 0],
    };

    (game?.playByPlayActions || []).forEach((action) => {
      const period = Number(action?.period);
      if (!Number.isFinite(period) || period < 1 || period > 4) return;
      if (action?.shotResult !== "Made") return;

      const points =
        action.actionType === "3pt"
          ? 3
          : action.actionType === "2pt"
            ? 2
            : action.actionType === "freethrow"
              ? 1
              : 0;
      if (!points) return;

      const normalizedTeamId = String(action.teamId || "");
      if (normalizedTeamId && normalizedTeamId === String(awayTeamId || "")) {
        totals.away[period - 1] += points;
      } else if (normalizedTeamId && normalizedTeamId === String(homeTeamId || "")) {
        totals.home[period - 1] += points;
      }
    });

    return totals;
  }, [awayTeamId, game?.playByPlayActions, homeTeamId]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdTargetRef.current = null;
    holdPointerStartRef.current = null;
  };

  const updateAnalysisPoint = (prefix, field, value) => {
    if (prefix === "max") analysisMaxFollowsLiveRef.current = false;
    setAnalysisForm((prev) => {
      const next = {
        ...prev,
        segmentShortcut: "custom",
        [`${prefix}${field}`]: value,
      };
      const period = Number(next[`${prefix}Period`]) || 1;
      const minuteOptions = prefix === "max"
        ? buildAnalysisEndMinuteOptions(period, game, isLive)
        : buildAnalysisMinuteOptions(period, game);
      if (!minuteOptions.includes(String(next[`${prefix}Minutes`]))) {
        next[`${prefix}Minutes`] = prefix === "max"
          ? minuteOptions[minuteOptions.length - 1]
          : minuteOptions[0];
      }
      const secondOptions = prefix === "max"
        ? buildAnalysisEndSecondOptions(period, next[`${prefix}Minutes`], game, isLive)
        : buildAnalysisSecondOptions(period, next[`${prefix}Minutes`], game);
      const normalizedSeconds = String(next[`${prefix}Seconds`] ?? "00").padStart(2, "0");
      if (!secondOptions.includes(normalizedSeconds)) {
        next[`${prefix}Seconds`] = secondOptions[0];
      }
      return next;
    });
  };

  const openAddNote = () => {
    setNoteSourceAction(null);
    setNoteForm(buildDefaultNoteForm(game, isLive));
    setNoteModalOpen(true);
  };

  const openAnalysisModal = () => {
    analysisMaxFollowsLiveRef.current = true;
    setAnalysisForm(buildInitialAnalysisForm(game, isLive));
    setAnalysisError("");
    setAnalysisResult(null);
    setAnalysisUniformOpen(false);
    setAnalysisSaveStatus("");
    setSelectedPreparedAnalysisSegmentKey("");
    refetchCachedAnalysisSegments();
    setAnalysisModalOpen(true);
  };

  const openPreparedAnalysisSegment = (segmentRecord) => {
    const cachedRecord = segmentRecord?.cachedRecord;
    const result = cachedRecord?.analysisResult;
    if (!result) return;
    if (segmentRecord?.form) {
      analysisMaxFollowsLiveRef.current = false;
      setAnalysisForm(segmentRecord.form);
    }
    setAnalysisError("");
    setSelectedPreparedAnalysisSegmentKey(segmentRecord.key || "");
    setAnalysisResult({
      ...result,
      cached: true,
      cache: result.cache || {
        segmentKey: cachedRecord.segmentKey,
        segmentLabel: cachedRecord.segmentLabel,
        generatedAt: cachedRecord.generatedAt,
        updatedAt: cachedRecord.updatedAt,
        dataSignature: cachedRecord.dataSignature,
      },
    });
    setAnalysisUniformOpen(false);
    setAnalysisSaveStatus("");
  };
  const handlePreparedAnalysisSelect = (value) => {
    const segmentRecord = preparedAnalysisSegmentOptions.find((record) => (
      record.key === value && record.cachedRecord
    ));
    if (segmentRecord) openPreparedAnalysisSegment(segmentRecord);
  };

  const clearPreparedAnalysisSelection = () => {
    analysisRequestRef.current.controller?.abort();
    analysisRequestRef.current.controller = null;
    setAnalysisLoading(false);
    setAnalysisError("");
    setAnalysisResult(null);
    setAnalysisUniformOpen(false);
    setAnalysisSaveStatus("");
    setSelectedPreparedAnalysisSegmentKey("");
    analysisMaxFollowsLiveRef.current = true;
    setAnalysisForm(buildInitialAnalysisForm(game, isLive));
  };

  const openAddNoteForAction = (action) => {
    if (!action) return;
    setNoteSourceAction(action);
    setNoteForm(buildNoteFormFromAction(action));
    setNoteModalOpen(true);
  };

  const closeAddNote = () => {
    setNoteModalOpen(false);
    setSavingNewNote(false);
    setNoteSourceAction(null);
  };

  const closeAnalysisModal = () => {
    analysisRequestRef.current.controller?.abort();
    setAnalysisModalOpen(false);
    setAnalysisLoading(false);
    setAnalysisError("");
    setAnalysisResult(null);
    setAnalysisUniformOpen(false);
    setAnalysisSaveStatus("");
    setSelectedPreparedAnalysisSegmentKey("");
  };

  const requestCancelNote = () => {
    closeAddNote();
  };

  const requestCancelAnalysis = () => {
    closeAnalysisModal();
  };

  const saveNewNote = async () => {
    if (!gameId || savingNewNote) return;
    const minutesValue = noteForm.minutes === "--" ? null : Number(noteForm.minutes);
    const secondsValue = noteForm.seconds === "--" ? null : Number(noteForm.seconds);
    const payload = {
      gameId,
      periodLabel: noteForm.period === "--" ? null : noteForm.period,
      minutes: Number.isNaN(minutesValue) ? null : minutesValue,
      seconds: Number.isNaN(secondsValue) ? null : secondsValue,
      text: String(noteForm.text || "").trim(),
      tags: Array.isArray(noteForm.tags) ? noteForm.tags : [],
      sourceMeta: noteSourceAction
        ? buildPlayByPlaySourceMeta({
          game,
          gameId,
          seasonYear: game?.seasonYear,
          action: noteSourceAction,
          videoEventId: videoEventIdByActionNumber.get(noteSourceAction.actionNumber),
        })
        : (isWashingtonGame ? buildTimedNoteClipMeta : buildCustomPlaycallClipMeta)({
          gameId,
          periodLabel: noteForm.period,
          minutes: minutesValue,
          seconds: secondsValue,
          tags: noteForm.tags,
          actions: game?.playByPlayActions || [],
        }),
    };
    try {
      setSavingNewNote(true);
      await createNote(payload, user?.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["notes", gameId] }),
        queryClient.invalidateQueries({ queryKey: ["owned-notes", user?.id] }),
      ]);
      closeAddNote();
    } catch (error) {
      setSavingNewNote(false);
      window.alert(error?.message || "Unable to save note.");
    }
  };

  const analysisValidation = validateAnalysisForm(analysisForm, game, isLive);
  const analysisPeriodOptions = buildAnalysisPeriodOptions(game?.period || 4);
  const minMinuteOptions = buildAnalysisMinuteOptions(analysisForm.minPeriod, game);
  const minSecondOptions = buildAnalysisSecondOptions(analysisForm.minPeriod, analysisForm.minMinutes, game);
  const maxMinuteOptions = buildAnalysisEndMinuteOptions(analysisForm.maxPeriod, game, isLive);
  const maxSecondOptions = buildAnalysisEndSecondOptions(
    analysisForm.maxPeriod,
    analysisForm.maxMinutes,
    game,
    isLive
  );
  const buildAnalysisRequestRange = (validation) => {
    const { minPoint, maxPoint } = validation;
    const toClock = (point) => `${point.minutes}:${String(point.seconds).padStart(2, "0")}`;
    return {
      minPeriod: minPoint.period,
      minClock: toClock(minPoint),
      minLabel: formatAnalysisPoint(minPoint, { game, boundary: "start" }),
      maxPeriod: maxPoint.period,
      maxClock: toClock(maxPoint),
      maxLabel: formatAnalysisPoint(maxPoint, { game, boundary: "end" }),
    };
  };

  const generateAnalysis = async () => {
    if (!gameId || analysisLoading) return;
    if (game?._snapshotSavedAt) {
      setAnalysisError("Recap generation is unavailable for a saved snapshot.");
      return;
    }
    if (analysisValidation.error) {
      setAnalysisError(analysisValidation.error);
      return;
    }

    analysisRequestRef.current.controller?.abort();
    const requestId = analysisRequestRef.current.id + 1;
    const controller = new AbortController();
    analysisRequestRef.current = { id: requestId, controller };

    try {
      setAnalysisLoading(true);
      setAnalysisError("");
      setSelectedPreparedAnalysisSegmentKey("");
      const result = await requestGameAnalysis({
        gameId,
        range: buildAnalysisRequestRange(analysisValidation),
        signal: controller.signal,
      });
      if (analysisRequestRef.current.id !== requestId) return;
      setAnalysisResult(result);
      setAnalysisUniformOpen(false);
      setAnalysisSaveStatus("");
    } catch (error) {
      if (error?.name === "AbortError" || error?.name === "TimeoutError") return;
      if (analysisRequestRef.current.id !== requestId) return;
      setAnalysisError(error?.message || "Unable to generate analysis.");
    } finally {
      if (analysisRequestRef.current.id === requestId) {
        analysisRequestRef.current.controller = null;
        setAnalysisLoading(false);
      }
    }
  };

  const saveAnalysisToVault = async () => {
    if (!user?.id || !analysisResult || analysisSaving || !gameId) return;
    const title = `${analysisValidation.rangeLabel} Analysis`;
    const recordId = analysisRecordParam || crypto.randomUUID();
    const timestamp = new Date().toISOString();
    const record = {
      id: recordId,
      type: TOOL_RECORD_TYPES.GAME_ANALYSIS,
      title,
      createdAt: timestamp,
      updatedAt: timestamp,
      payload: {
        gameId,
        rangeLabel: analysisValidation.rangeLabel,
        analysisForm,
        analysisResult,
      },
    };
    try {
      setAnalysisSaving(true);
      const savedRecord = accountsEnabled
        ? await saveToolRecordRemote(user.id, record)
        : saveToolRecord(user.id, record);
      if (!savedRecord) return;
      const nextParams = new URLSearchParams(params);
      nextParams.set("analysis", savedRecord.id);
      setParams(nextParams, { replace: true });
      setAnalysisSaveStatus(`Saved to My Vault as ${savedRecord.title}`);
    } catch (error) {
      console.error("Failed to save game analysis to Supabase.", error);
      setAnalysisSaveStatus("Unable to save this analysis to My Vault. It was not saved; try again.");
    } finally {
      setAnalysisSaving(false);
    }
  };

  const handleHoldStart = (action) => (event) => {
    if (!action) return;
    clearHoldTimer();
    holdTargetRef.current = action;
    if (event?.touches?.length) {
      holdPointerStartRef.current = {
        x: event.touches[0].clientX,
        y: event.touches[0].clientY,
      };
    } else if (typeof event?.clientX === "number" && typeof event?.clientY === "number") {
      holdPointerStartRef.current = {
        x: event.clientX,
        y: event.clientY,
      };
    }
    holdTimerRef.current = setTimeout(() => {
      if (holdTargetRef.current === action) {
        openAddNoteForAction(action);
      }
      clearHoldTimer();
    }, 1000);
  };

  const handleHoldMove = (event) => {
    if (!holdTimerRef.current || !holdPointerStartRef.current) return;

    let point = null;
    if (event?.touches?.length) {
      point = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    } else if (typeof event?.clientX === "number" && typeof event?.clientY === "number") {
      point = { x: event.clientX, y: event.clientY };
    }
    if (!point) return;

    const dx = point.x - holdPointerStartRef.current.x;
    const dy = point.y - holdPointerStartRef.current.y;
    if (Math.hypot(dx, dy) >= HOLD_MOVE_TOLERANCE_PX) {
      clearHoldTimer();
    }
  };

  const handleHoldEnd = () => {
    clearHoldTimer();
  };

  useLayoutEffect(() => {
    const wheel = pbpWheelRef.current;
    const wheelInner = pbpWheelInnerRef.current;
    if (!wheel || !wheelInner) return;
    const scrollToRight = () => {
      wheel.scrollLeft = Math.max(0, wheel.scrollWidth - wheel.clientWidth);
    };
    let raf1 = 0;
    let raf2 = 0;
    const queueScroll = () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      raf1 = requestAnimationFrame(() => {
        scrollToRight();
        raf2 = requestAnimationFrame(scrollToRight);
      });
    };
    queueScroll();
    const resizeObserver = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
        queueScroll();
      })
      : null;
    resizeObserver?.observe(wheelInner);
    const timeout = setTimeout(scrollToRight, 80);
    const timeoutLate = setTimeout(scrollToRight, 220);
    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      resizeObserver?.disconnect();
      clearTimeout(timeout);
      clearTimeout(timeoutLate);
    };
  }, [pbpWheelItems, isAtc]);

  useEffect(() => {
    const wheel = pbpWheelRef.current;
    if (!wheel) return;
    const scrollToRight = () => {
      wheel.scrollLeft = Math.max(0, wheel.scrollWidth - wheel.clientWidth);
    };
    const raf1 = requestAnimationFrame(() => {
      scrollToRight();
      requestAnimationFrame(scrollToRight);
    });
    const timeout = setTimeout(scrollToRight, 80);
    return () => {
      cancelAnimationFrame(raf1);
      clearTimeout(timeout);
    };
  }, [isAtc]);

  const finalSnapshotTotals = useMemo(() => {
    if (!periodSnapshotMap || !homeTeamId || !awayTeamId) return null;
    const periods = Array.from(periodSnapshotMap.keys());
    if (!periods.length) return null;
    const maxPeriod = Math.max(...periods.map((value) => Number(value) || 0));
    const endTotals = periodSnapshotMap.get(maxPeriod);
    if (!endTotals) return null;
    return {
      [awayTeamId]: endTotals.get(String(awayTeamId)) || endTotals.get(awayTeamId) || {},
      [homeTeamId]: endTotals.get(String(homeTeamId)) || endTotals.get(homeTeamId) || {},
    };
  }, [periodSnapshotMap, awayTeamId, homeTeamId]);

  const snapshotBounds = useMemo(() => {
    if (!useSnapshots) return null;
    return getSegmentSnapshotBounds(segment, snapshots, currentSnapshot, game?.period);
  }, [useSnapshots, segment, snapshots, currentSnapshot, game?.period]);
  const snapshotLabel = useMemo(() => {
    if (!snapshotBounds?.startMeta) return null;
    const { type, period, clock } = snapshotBounds.startMeta;
    const labelType = type === "period-end" ? "Period end" : "Timeout";
    return `${labelType} (Q${period} ${clock})`;
  }, [snapshotBounds]);
  const snapshotStats = useMemo(() => {
    if (!snapshotBounds || !snapshotBounds.end || !snapshotBounds.start) return null;
    if (!homeTeam?.teamId || !awayTeam?.teamId) return null;
    return diffSnapshots(snapshotBounds.start, snapshotBounds.end, basePlayers);
  }, [snapshotBounds, basePlayers, homeTeam, awayTeam]);

  const playerMap = useMemo(() => {
    if (!snapshotStats || !snapshotBounds?.endIsLive) return segmentStats.playerMap;
    const merged = new Map(segmentStats.playerMap);
    snapshotStats.playerMap.forEach((snap, personId) => {
      const base = merged.get(personId) || snap;
      merged.set(personId, {
        ...base,
        ...snap,
        minutes: base.minutes ?? snap.minutes,
        plusMinusPoints: base.plusMinusPoints ?? snap.plusMinusPoints,
      });
    });
    return merged;
  }, [segmentStats.playerMap, snapshotStats, snapshotBounds?.endIsLive]);

  const formatMinutesFromSeconds = (seconds) => {
    const safeSeconds = Math.max(0, Math.round(seconds || 0));
    const minutes = Math.floor(safeSeconds / 60);
    const secs = safeSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  };

  const parseDuration = (value) => {
    if (!value) return null;
    const match = /PT(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?/.exec(String(value));
    if (!match) return null;
    const minutes = Number(match[1] || 0);
    const seconds = Number(match[2] || 0);
    return Math.round(minutes * 60 + seconds);
  };

  const buildPlayers = (players, options = {}) =>
    players
      .map((player) => {
        const stats = playerMap.get(player.personId) || {};
        const useDefaults = options.forceZeros || segment !== "all";
        const base = segment === "all"
          ? player
          : {
            personId: player.personId,
            firstName: player.firstName || "",
            familyName: player.familyName || "",
            jerseyNum: player.jerseyNum || "",
            position: player.position || "",
          };
        const computedStats = useDefaults ? { ...SEGMENT_STAT_DEFAULTS, ...stats } : stats;
        const officialSegment = segment !== "all" && game?.segmentDataQuality?.source === "nba-period-boxscore";
        const traditionalFields = ["points", "assists", "blocks", "steals", "turnovers", "foulsPersonal", "reboundsTotal", "reboundsOffensive", "reboundsDefensive", "fieldGoalsMade", "fieldGoalsAttempted", "threePointersMade", "threePointersAttempted", "freeThrowsMade", "freeThrowsAttempted"];
        const safeStats = officialSegment ? { ...computedStats, ...Object.fromEntries(traditionalFields.filter(key => player[key] != null).map(key => [key, player[key]])) } : computedStats;
        const officialSeconds = segment === "all" || officialSegment ? parseDuration(player.minutes) : null;
        const minutesSeconds =
          Number.isFinite(officialSeconds) ? officialSeconds : safeStats.minutes;
        const plusMinusPoints =
          (segment === "all" || officialSegment) && player.plusMinusPoints != null ? player.plusMinusPoints : safeStats.plusMinusPoints;
        const offensivePoss = safeStats.possessionsFor || 0;
        const defensivePoss = safeStats.possessionsAgainst || 0;
        const computedOrt = offensivePoss ? (safeStats.pointsFor / offensivePoss) * 100 : null;
        const computedDrt = defensivePoss ? (safeStats.pointsAgainst / defensivePoss) * 100 : null;
        const ortg = (segment === "all" || officialSegment) && Number.isFinite(player.offensiveRating)
          ? player.offensiveRating
          : computedOrt;
        const drtg = (segment === "all" || officialSegment) && Number.isFinite(player.defensiveRating)
          ? player.defensiveRating
          : computedDrt;
        return {
          ...base,
          ...safeStats,
          plusMinusPoints,
          minutes: formatMinutesFromSeconds(minutesSeconds),
          ortg,
          drtg,
          offensivePossessions: (segment === "all" || officialSegment) ? player.offensivePossessions : undefined,
          defensivePossessions: (segment === "all" || officialSegment) ? player.defensivePossessions : undefined,
          ortgEstimated: ortg != null && !((segment === "all" || officialSegment) && Number.isFinite(player.offensiveRating)),
          drtgEstimated: drtg != null && !((segment === "all" || officialSegment) && Number.isFinite(player.defensiveRating)),
        };
      })
      .filter((player) => (
        isPregame || player.minutes !== "00:00" || player.points > 0 || player.reboundsTotal > 0
      ));

  const hasBoxScorePlayers =
    (boxScore?.away?.players?.length || 0) > 0 || (boxScore?.home?.players?.length || 0) > 0;
  const awaySourcePlayers = boxScore?.away?.players || [];
  const homeSourcePlayers = boxScore?.home?.players || [];
  const awayPlayers = buildPlayers(awaySourcePlayers, { forceZeros: !hasBoxScorePlayers });
  const homePlayers = buildPlayers(homeSourcePlayers, { forceZeros: !hasBoxScorePlayers });

  const mergeAllSegmentTotals = (base, computed, snapshot) => {
    if (segment !== "all") return base;
    const pickValue = (primary, fallback) =>
      Number.isFinite(primary) && primary !== 0
        ? primary
        : Number.isFinite(fallback)
          ? fallback
          : 0;
    const pointsOffTurnovers = pickValue(
      snapshot?.pointsOffTurnovers,
      pickValue(computed?.pointsOffTurnovers, base?.pointsOffTurnovers)
    );
    const paintPoints = pickValue(
      snapshot?.paintPoints,
      pickValue(computed?.paintPoints, base?.paintPoints)
    );
    const secondChance3FGMade = pickValue(
      snapshot?.secondChance3FGMade,
      pickValue(computed?.secondChance3FGMade, base?.secondChance3FGMade)
    );
    const secondChance3FGAttempted = pickValue(
      snapshot?.secondChance3FGAttempted,
      pickValue(computed?.secondChance3FGAttempted, base?.secondChance3FGAttempted)
    );
    return {
      ...mergeEventDerivedTotals(reconcileShotZoneTotals(base, computed), computed),
      pointsOffTurnovers,
      paintPoints,
      secondChance3FGMade,
      secondChance3FGAttempted,
    };
  };
  const computedAwayTotals = segmentStats.teamTotals[awayTeamId] || {};
  const computedHomeTotals = segmentStats.teamTotals[homeTeamId] || {};
  const baseAwayTotals = awayTeamId
    ? segment === "all"
      ? mergeAllSegmentTotals(
        normalizeTeamRebounds(boxScore?.away?.totals || segmentStats.teamTotals[awayTeamId] || {}, boxScore?.away?.players),
        computedAwayTotals,
        finalSnapshotTotals?.[awayTeamId]
      )
      : game?.segmentDataQuality?.source === "nba-period-boxscore"
        ? { ...computedAwayTotals, ...boxScore.away.totals }
        : mergeSegmentTotals(computedAwayTotals, segmentSnapshotTotals?.[awayTeamId])
    : {};
  const baseHomeTotals = homeTeamId
    ? segment === "all"
      ? mergeAllSegmentTotals(
        normalizeTeamRebounds(boxScore?.home?.totals || segmentStats.teamTotals[homeTeamId] || {}, boxScore?.home?.players),
        computedHomeTotals,
        finalSnapshotTotals?.[homeTeamId]
      )
      : game?.segmentDataQuality?.source === "nba-period-boxscore"
        ? { ...computedHomeTotals, ...boxScore.home.totals }
        : mergeSegmentTotals(computedHomeTotals, segmentSnapshotTotals?.[homeTeamId])
    : {};
  const useSnapshotTotals = snapshotBounds?.endIsLive;
  const awaySnapshotTotals =
    useSnapshotTotals && awayTeamId ? snapshotStats?.teamTotals?.[awayTeamId] : null;
  const homeSnapshotTotals =
    useSnapshotTotals && homeTeamId ? snapshotStats?.teamTotals?.[homeTeamId] : null;
  const isLiveSegment = segment !== "all" && snapshotBounds?.endIsLive;
  const mergeTeamTotals = (base, snapshot) => {
    if (!snapshot) return base;
    const merged = { ...base, ...snapshot };
    if (isLiveSegment) {
      const basePoints = base?.points ?? 0;
      const snapPoints = snapshot?.points;
      merged.points = Number.isFinite(snapPoints) ? Math.max(basePoints, snapPoints) : basePoints;
    }
    return merged;
  };
  const awayTotals = mergeTeamTotals(baseAwayTotals, awaySnapshotTotals);
  const homeTotals = mergeTeamTotals(baseHomeTotals, homeSnapshotTotals);
  const advancedAwayTotals = baseAwayTotals;
  const advancedHomeTotals = baseHomeTotals;
  const displayAwayScore = segment === "all" ? awayTeam?.score ?? 0 : awayTotals.points || 0;
  const displayHomeScore = segment === "all" ? homeTeam?.score ?? 0 : homeTotals.points || 0;

  const possessions = (teamTotals = {}, opponentTotals = {}) => {
    const fga = teamTotals.fieldGoalsAttempted || 0;
    const fta = teamTotals.freeThrowsAttempted || 0;
    const fg = teamTotals.fieldGoalsMade || 0;
    const to = teamTotals.turnovers || 0;
    const orb = teamTotals.reboundsOffensive || 0;
    const oppDrb = (opponentTotals.reboundsTotal || 0) - (opponentTotals.reboundsOffensive || 0);
    const orbRate = orb + oppDrb ? orb / (orb + oppDrb) : 0;
    return fga + 0.4 * fta - 1.07 * orbRate * (fga - fg) + to;
  };

  const possessionCounts = useMemo(() => {
    if (!homeTeamId || !awayTeamId) return null;
    return countPossessionsByTeam(
      game?.playByPlayActions || [],
      segment,
      homeTeamId,
      awayTeamId
    );
  }, [game?.playByPlayActions, segment, homeTeamId, awayTeamId]);

  const hasPossessionCounts =
    possessionCounts
    && possessionCounts.homePossessions > 0
    && possessionCounts.awayPossessions > 0;
  const officialAwayPossessions = teamStats?.away?.possessions;
  const officialHomePossessions = teamStats?.home?.possessions;
  const trialPossessions = hasKeyedNbaEvents
    ? countOutcomePossessionsByTeam(game?.playByPlayActions || [], segment, homeTeamId, awayTeamId)
    : null;
  const useOfficialPossessions = (segment === "all" || game?.segmentDataQuality?.source === "nba-period-boxscore")
    && officialAwayPossessions > 0 && officialHomePossessions > 0;
  const useTrialPossessions = !useOfficialPossessions && hasKeyedNbaEvents
    && trialPossessions?.homePossessions > 0 && trialPossessions?.awayPossessions > 0;
  const showPossessionMetrics = !game?.feedAvailability?.limited || Boolean(useOfficialPossessions) || useTrialPossessions;

  const awayPossessions = Math.max(
    useOfficialPossessions
      ? officialAwayPossessions
      : useTrialPossessions
        ? trialPossessions.awayPossessions
      : hasPossessionCounts
        ? possessionCounts.awayPossessions
        : possessions(advancedAwayTotals, advancedHomeTotals),
    1
  );
  const homePossessions = Math.max(
    useOfficialPossessions
      ? officialHomePossessions
      : useTrialPossessions
        ? trialPossessions.homePossessions
      : hasPossessionCounts
        ? possessionCounts.homePossessions
        : possessions(advancedHomeTotals, advancedAwayTotals),
    1
  );
  const useOfficialRatings = !useTrialPossessions && teamStats?.away?.offensiveRating && teamStats?.home?.offensiveRating;
  const ortgAway = useOfficialRatings
    ? Math.round(teamStats.away.offensiveRating)
    : Math.round((advancedAwayTotals.points || 0) / awayPossessions * 100);
  const ortgHome = useOfficialRatings
    ? Math.round(teamStats.home.offensiveRating)
    : Math.round((advancedHomeTotals.points || 0) / homePossessions * 100);
  const useOfficialDefensive = !useTrialPossessions && teamStats?.away?.defensiveRating && teamStats?.home?.defensiveRating;
  const drtgAway = useOfficialDefensive
    ? Math.round(teamStats.away.defensiveRating)
    : Math.round((advancedHomeTotals.points || 0) / homePossessions * 100);
  const drtgHome = useOfficialDefensive
    ? Math.round(teamStats.home.defensiveRating)
    : Math.round((advancedAwayTotals.points || 0) / awayPossessions * 100);
  const netAway = ortgAway - drtgAway;
  const netHome = ortgHome - drtgHome;
  const formatChancesValue = (value) => {
    if (!Number.isFinite(value)) return "0";
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  };
  const awayChances = awayPossessions + (advancedAwayTotals.reboundsOffensive || 0) - (advancedAwayTotals.turnovers || 0);
  const homeChances = homePossessions + (advancedHomeTotals.reboundsOffensive || 0) - (advancedHomeTotals.turnovers || 0);
  const displayAwayChances = isPregame ? 0 : awayChances;
  const displayHomeChances = isPregame ? 0 : homeChances;
  const transitionStatsDerived = (teamTotals, possessionsCount) => ({
    transitionRate: (teamTotals.transitionPossessions || 0)
      ? ((teamTotals.transitionPossessions || 0) / possessionsCount) * 100
      : 0,
    transitionPossessions: teamTotals.transitionPossessions || 0,
    transitionPoints: teamTotals.transitionPoints || 0,
    transitionTurnovers: teamTotals.transitionTurnovers || 0,
    secondChancePoints: teamTotals.secondChancePoints || 0,
    pointsOffTurnovers: teamTotals.pointsOffTurnovers || 0,
    paintPoints: teamTotals.paintPoints || 0,
    threePointORebPercent: threePointOffensiveReboundPercent(teamTotals),
  });

  const mergeTransitionSource = (snapshotTotals, computedTotals, fallbackTotals = {}) => {
    const base = snapshotTotals || computedTotals || fallbackTotals || {};
    if (!computedTotals) return base;
    return {
      ...base,
      transitionPossessions: computedTotals.transitionPossessions ?? base.transitionPossessions ?? 0,
      transitionPoints: computedTotals.transitionPoints ?? base.transitionPoints ?? 0,
      transitionTurnovers: computedTotals.transitionTurnovers ?? base.transitionTurnovers ?? 0,
      secondChancePoints: computedTotals.secondChancePoints ?? base.secondChancePoints ?? 0,
      pointsOffTurnovers: computedTotals.pointsOffTurnovers ?? base.pointsOffTurnovers ?? 0,
      paintPoints: computedTotals.paintPoints ?? base.paintPoints ?? 0,
      threePointOReb: computedTotals.threePointOReb ?? base.threePointOReb ?? 0,
      threePointersMade: computedTotals.threePointersMade ?? base.threePointersMade ?? 0,
      threePointersAttempted: computedTotals.threePointersAttempted ?? base.threePointersAttempted ?? 0,
      reboundsOffensive: computedTotals.reboundsOffensive ?? base.reboundsOffensive ?? 0,
    };
  };

  const withEarlyClockStats = (base, computed = {}) => ({
    ...base,
    transitionPossessions: computed.transitionPossessions ?? 0,
    transitionPoints: computed.transitionPoints ?? 0,
    transitionTurnovers: computed.transitionTurnovers ?? 0,
  });
  const awayTransitionSource = segment === "all"
    ? mergeTransitionSource(
      finalSnapshotTotals?.[awayTeam?.teamId],
      segmentStats.teamTotals?.[awayTeam?.teamId],
      advancedAwayTotals
    )
    : withEarlyClockStats(advancedAwayTotals, segmentStats.teamTotals?.[awayTeam?.teamId]);
  const homeTransitionSource = segment === "all"
    ? mergeTransitionSource(
      finalSnapshotTotals?.[homeTeam?.teamId],
      segmentStats.teamTotals?.[homeTeam?.teamId],
      advancedHomeTotals
    )
    : withEarlyClockStats(advancedHomeTotals, segmentStats.teamTotals?.[homeTeam?.teamId]);
  const awayTransitionDerived = transitionStatsDerived(awayTransitionSource, awayPossessions);
  const homeTransitionDerived = transitionStatsDerived(homeTransitionSource, homePossessions);
  const addHalfCourtPPP = (totals, transition, possessionsCount) => ({
    ...transition,
    halfCourtPPP: game?.playByPlayActions?.length && (useOfficialPossessions || useTrialPossessions || hasPossessionCounts)
      ? halfCourtPPP({
        points: totals.points,
        possessions: possessionsCount,
        transitionPoints: transition.transitionPoints,
        transitionPossessions: transition.transitionPossessions,
        secondChancePoints: totals.pointsSecondChance ?? transition.secondChancePoints,
      })
      : null,
  });
  const awayTransition = addHalfCourtPPP(advancedAwayTotals, awayTransitionDerived, awayPossessions);
  const homeTransition = addHalfCourtPPP(advancedHomeTotals, homeTransitionDerived, homePossessions);

  const awayDefReb = (advancedAwayTotals.reboundsTotal || 0) - (advancedAwayTotals.reboundsOffensive || 0);
  const homeDefReb = (advancedHomeTotals.reboundsTotal || 0) - (advancedHomeTotals.reboundsOffensive || 0);

  const efg = (fgm, fga, tpm) => (fga ? ((fgm + 0.5 * tpm) / fga) * 100 : 0);
  const tov = (to, fga, fta) => (fga || fta || to ? (to / (fga + 0.44 * fta + to)) * 100 : 0);
  const orb = (orbValue, oppDrb) =>
    orbValue || oppDrb ? (orbValue / (orbValue + oppDrb)) * 100 : 0;
  const ftr = (fta, fga) => (fga ? (fta / fga) * 100 : 0);

  const fourFactorRows = [
    {
      label: "eFG%",
      awayValue: Number.isFinite(teamStats?.away?.effectiveFieldGoalPercentage) ? teamStats.away.effectiveFieldGoalPercentage * 100 : efg(advancedAwayTotals.fieldGoalsMade, advancedAwayTotals.fieldGoalsAttempted, advancedAwayTotals.threePointersMade),
      homeValue: Number.isFinite(teamStats?.home?.effectiveFieldGoalPercentage) ? teamStats.home.effectiveFieldGoalPercentage * 100 : efg(advancedHomeTotals.fieldGoalsMade, advancedHomeTotals.fieldGoalsAttempted, advancedHomeTotals.threePointersMade),
      format: (v) => `${v.toFixed(1)}%`,
    },
    {
      label: "TOV%",
      awayValue: Number.isFinite(teamStats?.away?.turnoverPercentage) ? teamStats.away.turnoverPercentage : tov(advancedAwayTotals.turnovers, advancedAwayTotals.fieldGoalsAttempted, advancedAwayTotals.freeThrowsAttempted),
      homeValue: Number.isFinite(teamStats?.home?.turnoverPercentage) ? teamStats.home.turnoverPercentage : tov(advancedHomeTotals.turnovers, advancedHomeTotals.fieldGoalsAttempted, advancedHomeTotals.freeThrowsAttempted),
      format: (v) => `${v.toFixed(1)}%`,
    },
    {
      label: "ORB%",
      awayValue: Number.isFinite(teamStats?.away?.offensiveReboundPercentage) ? teamStats.away.offensiveReboundPercentage * 100 : orb(advancedAwayTotals.reboundsOffensive, homeDefReb),
      homeValue: Number.isFinite(teamStats?.home?.offensiveReboundPercentage) ? teamStats.home.offensiveReboundPercentage * 100 : orb(advancedHomeTotals.reboundsOffensive, awayDefReb),
      format: (v) => `${v.toFixed(1)}%`,
    },
    {
      label: "FTr",
      awayValue: ftr(advancedAwayTotals.freeThrowsAttempted, advancedAwayTotals.fieldGoalsAttempted),
      homeValue: ftr(advancedHomeTotals.freeThrowsAttempted, advancedHomeTotals.fieldGoalsAttempted),
      format: (v) => `${v.toFixed(1)}`,
    },
  ];

  const totalFgaAway = advancedAwayTotals.fieldGoalsAttempted || 0;
  const totalFgaHome = advancedHomeTotals.fieldGoalsAttempted || 0;

  const shotProfileRows = [
    {
      label: "Rim Rate",
      awayValue: totalFgaAway ? ((advancedAwayTotals.rimFieldGoalsAttempted || 0) / totalFgaAway) * 100 : 0,
      homeValue: totalFgaHome ? ((advancedHomeTotals.rimFieldGoalsAttempted || 0) / totalFgaHome) * 100 : 0,
      format: (v) => `${v.toFixed(1)}%`,
      awayDetail: `${advancedAwayTotals.rimFieldGoalsMade || 0}/${advancedAwayTotals.rimFieldGoalsAttempted || 0}`,
      homeDetail: `${advancedHomeTotals.rimFieldGoalsMade || 0}/${advancedHomeTotals.rimFieldGoalsAttempted || 0}`,
    },
    {
      label: "Mid Rate",
      awayValue: totalFgaAway ? ((advancedAwayTotals.midFieldGoalsAttempted || 0) / totalFgaAway) * 100 : 0,
      homeValue: totalFgaHome ? ((advancedHomeTotals.midFieldGoalsAttempted || 0) / totalFgaHome) * 100 : 0,
      format: (v) => `${v.toFixed(1)}%`,
      awayDetail: `${advancedAwayTotals.midFieldGoalsMade || 0}/${advancedAwayTotals.midFieldGoalsAttempted || 0}`,
      homeDetail: `${advancedHomeTotals.midFieldGoalsMade || 0}/${advancedHomeTotals.midFieldGoalsAttempted || 0}`,
    },
    {
      label: "3P Rate",
      awayValue: totalFgaAway ? ((advancedAwayTotals.threePointersAttempted || 0) / totalFgaAway) * 100 : 0,
      homeValue: totalFgaHome ? ((advancedHomeTotals.threePointersAttempted || 0) / totalFgaHome) * 100 : 0,
      format: (v) => `${v.toFixed(1)}%`,
      awayDetail: `${advancedAwayTotals.threePointersMade || 0}/${advancedAwayTotals.threePointersAttempted || 0}`,
      homeDetail: `${advancedHomeTotals.threePointersMade || 0}/${advancedHomeTotals.threePointersAttempted || 0}`,
    },
  ];

  const shotEffRows = [
    {
      label: "Rim FG%",
      awayValue: advancedAwayTotals.rimFieldGoalsAttempted
        ? (advancedAwayTotals.rimFieldGoalsMade / advancedAwayTotals.rimFieldGoalsAttempted) * 100
        : 0,
      homeValue: advancedHomeTotals.rimFieldGoalsAttempted
        ? (advancedHomeTotals.rimFieldGoalsMade / advancedHomeTotals.rimFieldGoalsAttempted) * 100
        : 0,
      format: (v) => `${v.toFixed(1)}%`,
      awayDetail: `${advancedAwayTotals.rimFieldGoalsMade || 0}/${advancedAwayTotals.rimFieldGoalsAttempted || 0}`,
      homeDetail: `${advancedHomeTotals.rimFieldGoalsMade || 0}/${advancedHomeTotals.rimFieldGoalsAttempted || 0}`,
    },
    {
      label: "Mid FG%",
      awayValue: advancedAwayTotals.midFieldGoalsAttempted
        ? (advancedAwayTotals.midFieldGoalsMade / advancedAwayTotals.midFieldGoalsAttempted) * 100
        : 0,
      homeValue: advancedHomeTotals.midFieldGoalsAttempted
        ? (advancedHomeTotals.midFieldGoalsMade / advancedHomeTotals.midFieldGoalsAttempted) * 100
        : 0,
      format: (v) => `${v.toFixed(1)}%`,
      awayDetail: `${advancedAwayTotals.midFieldGoalsMade || 0}/${advancedAwayTotals.midFieldGoalsAttempted || 0}`,
      homeDetail: `${advancedHomeTotals.midFieldGoalsMade || 0}/${advancedHomeTotals.midFieldGoalsAttempted || 0}`,
    },
    {
      label: "3P FG%",
      awayValue: advancedAwayTotals.threePointersAttempted
        ? (advancedAwayTotals.threePointersMade / advancedAwayTotals.threePointersAttempted) * 100
        : 0,
      homeValue: advancedHomeTotals.threePointersAttempted
        ? (advancedHomeTotals.threePointersMade / advancedHomeTotals.threePointersAttempted) * 100
        : 0,
      format: (v) => `${v.toFixed(1)}%`,
      awayDetail: `${advancedAwayTotals.threePointersMade || 0}/${advancedAwayTotals.threePointersAttempted || 0}`,
      homeDetail: `${advancedHomeTotals.threePointersMade || 0}/${advancedHomeTotals.threePointersAttempted || 0}`,
    },
  ];

  const awayDeflections = teamStats?.away?.advancedStats?.deflections;
  const homeDeflections = teamStats?.home?.advancedStats?.deflections;
  const awayDisruptions =
    (advancedAwayTotals.steals || 0) +
    (advancedAwayTotals.blocks || 0) +
    (advancedAwayTotals.offensiveFoulsDrawn || 0) +
    (awayDeflections ?? 0);
  const homeDisruptions =
    (advancedHomeTotals.steals || 0) +
    (advancedHomeTotals.blocks || 0) +
    (advancedHomeTotals.offensiveFoulsDrawn || 0) +
    (homeDeflections ?? 0);
  const awayForcedTurnovers =
    (advancedAwayTotals.steals || 0) +
    (advancedAwayTotals.offensiveFoulsDrawn || 0);
  const homeForcedTurnovers =
    (advancedHomeTotals.steals || 0) +
    (advancedHomeTotals.offensiveFoulsDrawn || 0);
  const buildCreatingStats = (teamTotals, fallback) => ({
    drivingFGMade: teamTotals.drivingFGMade ?? fallback?.drivingFGMade ?? 0,
    drivingFGAttempted: teamTotals.drivingFGAttempted ?? fallback?.drivingFGAttempted ?? 0,
    cuttingFGMade: teamTotals.cuttingFGMade ?? fallback?.cuttingFGMade ?? 0,
    cuttingFGAttempted: teamTotals.cuttingFGAttempted ?? fallback?.cuttingFGAttempted ?? 0,
    catchAndShoot3FGMade: teamTotals.catchAndShoot3FGMade ?? fallback?.catchAndShoot3FGMade ?? 0,
    catchAndShoot3FGAttempted: teamTotals.catchAndShoot3FGAttempted ?? fallback?.catchAndShoot3FGAttempted ?? 0,
    secondChance3FGMade: teamTotals.secondChance3FGMade ?? fallback?.secondChance3FGMade ?? 0,
    secondChance3FGAttempted: teamTotals.secondChance3FGAttempted ?? fallback?.secondChance3FGAttempted ?? 0,
    offensiveFoulsDrawn: teamTotals.offensiveFoulsDrawn ?? fallback?.offensiveFoulsDrawn ?? 0,
    chargesDrawn: teamTotals.chargesDrawn ?? fallback?.chargesDrawn ?? 0,
    steals: teamTotals.steals ?? fallback?.steals ?? 0,
    turnovers: teamTotals.turnovers ?? fallback?.turnovers ?? 0,
  });

  const nbaTracking = segment === "all" ? game?.nbaTracking : null;
  const awayCreating = { ...buildCreatingStats(advancedAwayTotals, teamStats?.away?.advancedStats), ...nbaTracking?.away };
  const homeCreating = { ...buildCreatingStats(advancedHomeTotals, teamStats?.home?.advancedStats), ...nbaTracking?.home };

  const parseClock = (clock) => {
    if (!clock) return 0;
    const [min, sec] = clock.split(":");
    return Number(min) * 60 + Number(sec);
  };

  const parseIsoClock = (clock) => {
    if (!clock) return 0;
    const match = /PT(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?/.exec(clock);
    if (!match) return 0;
    const minutes = Number(match[1] || 0);
    const seconds = Number(match[2] || 0);
    return (minutes * 60) + seconds;
  };

  const regulationPeriodSeconds = isSummerLeagueGame(gameId) ? 10 * 60 : 12 * 60;
  const periodLength = (period) => (period <= 4 ? regulationPeriodSeconds : 5 * 60);
  const normalizeStintClock = (clock, period) => Math.min(parseClock(clock), periodLength(period));

  const estimateElapsedSegmentSeconds = () => {
    if (!isLive || (!livePeriodBreak && (!game?.period || !game?.gameClock))) return null;
    const predicate = segmentPeriods(segment);
    const currentPeriod = livePeriodBreak?.completedPeriod || Number(game.period) || 1;
    const remaining = livePeriodBreak ? 0 : parseIsoClock(game.gameClock);
    const elapsedCurrent = Math.max(0, periodLength(currentPeriod) - remaining);
    let total = 0;
    for (let period = 1; period < currentPeriod; period += 1) {
      if (predicate(period)) total += periodLength(period);
    }
    if (predicate(currentPeriod)) total += elapsedCurrent;
    return total || null;
  };

  const estimateElapsedAllSeconds = () => {
    if (livePeriodBreak) {
      return completedPeriodElapsedSeconds(
        livePeriodBreak.completedPeriod,
        regulationPeriodSeconds
      );
    }
    if (!game?.period || !game?.gameClock) return null;
    const period = Number(game.period) || 1;
    const currentLength = periodLength(period);
    const remaining = parseIsoClock(game.gameClock);
    const elapsedCurrent = Math.max(0, currentLength - remaining);
    let completed = 0;
    for (let p = 1; p < period; p += 1) {
      completed += periodLength(p);
    }
    return completed + elapsedCurrent;
  };

  const segmentSeconds = (() => {
    if (isLive) {
      const elapsed = segment === "all" ? estimateElapsedAllSeconds() : estimateElapsedSegmentSeconds();
      if (elapsed) return elapsed;
    } else if (minutesData?.periods?.length) {
      const predicate = segmentPeriods(segment);
      const total = minutesData.periods
        .filter((p) => predicate(p.period))
        .flatMap((p) => (p.stints || []).map((stint) => ({ ...stint, __period: p.period })))
        .reduce(
          (sum, stint) => sum + (
            normalizeStintClock(stint.startClock, stint.__period)
            - normalizeStintClock(stint.endClock, stint.__period)
          ),
          0
        );
      if (total > 0) return total;
    }
    const defaultSeconds = {
      "q1": regulationPeriodSeconds,
      "q2": regulationPeriodSeconds,
      "q3": regulationPeriodSeconds,
      "q4": regulationPeriodSeconds,
      "q1-q3": regulationPeriodSeconds * 3,
      "first-half": regulationPeriodSeconds * 2,
      "second-half": regulationPeriodSeconds * 2,
      "all": regulationPeriodSeconds * 4,
    };
    return defaultSeconds[segment] || regulationPeriodSeconds * 4;
  })();

  const killStats = segmentSeconds === 0
    ? { homeKills: 0, awayKills: 0 }
    : computeKills(game?.playByPlayActions || [], segment, homeTeamId, awayTeamId);

  const paceFrom = (possessionsCount) =>
    segmentSeconds ? (possessionsCount * 2880) / segmentSeconds : 0;

  const basePace = useOfficialPossessions
    ? (officialAwayPossessions + officialHomePossessions) / 2
    : (awayPossessions + homePossessions) / 2;

  const paceValue = paceFrom(basePace);
  const displayPaceValue = isPregame ? 0 : paceValue;

  const currentPeriod = Number(game?.period || 1);
  const foulLimit = TEAM_FOUL_DISPLAY_LIMIT;
  const foulWarningCount = TEAM_FOUL_WARNING_DISPLAY;
  const playByPlayActions = game?.playByPlayActions || [];
  const awayFoulInfo = buildTeamFoulInfo({
    actions: playByPlayActions,
    teamId: awayTeamId,
    period: currentPeriod,
    isSummerLeague: isSummerLeagueMatch,
  });
  const homeFoulInfo = buildTeamFoulInfo({
    actions: playByPlayActions,
    teamId: homeTeamId,
    period: currentPeriod,
    isSummerLeague: isSummerLeagueMatch,
  });
  const awayFoulsDisplay = Math.min(
    awayFoulInfo.inPenalty ? foulLimit : awayFoulInfo.count,
    foulLimit
  );
  const homeFoulsDisplay = Math.min(
    homeFoulInfo.inPenalty ? foulLimit : homeFoulInfo.count,
    foulLimit
  );
  const mandatoryTimeoutTeam = (() => {
    if (isSummerLeagueMatch) return null;
    if (!homeTeam?.teamId || !awayTeam?.teamId) return null;
    const actions = (game?.playByPlayActions || [])
      .filter((action) => action.actionType === "timeout" && action.period === currentPeriod)
      .slice()
      .sort((a, b) => (a.actionNumber || 0) - (b.actionNumber || 0));
    if (!actions.length) return "home";
    if (actions.length >= 2) return null;
    const firstTeamId = actions[0]?.teamId;
    if (firstTeamId === homeTeam.teamId) return "away";
    if (firstTeamId === awayTeam.teamId) return "home";
    return "home";
  })();
  const lockIcon = isLocked ? "🔒" : "🔓";
  const renderTimeouts = (remaining, showMandatory, showReset, resetUsed, totalTimeouts = 7) => (
    <div className={styles.metaBlock}>
      <div className={styles.metaLabel}>Timeouts</div>
      <div className={styles.timeoutsNumbers}>
        {Array.from({ length: totalTimeouts }, (_, index) => {
          const value = index + 1;
          const inactive = remaining != null && value > remaining;
          return (
            <span
              key={value}
              className={`${styles.timeoutNumber} ${inactive ? styles.timeoutInactive : ""}`}
            >
              {value}
            </span>
          );
        })}
      </div>
      {showReset ? (
        <div className={styles.resetLine}>
          <span className={`${styles.resetLabel} ${resetUsed ? styles.resetUsed : ""}`}>RESET</span>
        </div>
      ) : null}
      {isLive && showMandatory ? (
        <div className={styles.mandatoryLine}>
          <span className={styles.mandatoryActive}>NEXT MANDATORY</span>
        </div>
      ) : null}
    </div>
  );
  const awaySummerLeagueTimeoutDisplay = isSummerLeagueMatch
    ? getSummerLeagueTimeoutDisplay({
      actions: playByPlayActions,
      teamId: awayTeamId,
      period: currentPeriod,
      isPregame,
    })
    : null;
  const homeSummerLeagueTimeoutDisplay = isSummerLeagueMatch
    ? getSummerLeagueTimeoutDisplay({
      actions: playByPlayActions,
      teamId: homeTeamId,
      period: currentPeriod,
      isPregame,
    })
    : null;
  const isGLeagueGame = awayLeague === "gleague" || homeLeague === "gleague";
  const useGLeagueResources = isGLeagueGame && !isSummerLeagueMatch;
  const awayGLeagueTimeoutDisplay = useGLeagueResources
    ? getGLeagueTimeoutDisplay({ actions: playByPlayActions, teamId: awayTeamId, period: currentPeriod, isPregame }) : null;
  const homeGLeagueTimeoutDisplay = useGLeagueResources
    ? getGLeagueTimeoutDisplay({ actions: playByPlayActions, teamId: homeTeamId, period: currentPeriod, isPregame }) : null;
  const awayTimeoutsRemaining = useGLeagueResources ? awayGLeagueTimeoutDisplay.remaining : isSummerLeagueMatch
    ? awaySummerLeagueTimeoutDisplay.remaining
    : (isPregame ? 7 : timeouts?.away);
  const homeTimeoutsRemaining = useGLeagueResources ? homeGLeagueTimeoutDisplay.remaining : isSummerLeagueMatch
    ? homeSummerLeagueTimeoutDisplay.remaining
    : (isPregame ? 7 : timeouts?.home);
  const awayTimeoutDisplayTotal = useGLeagueResources ? 5 : isSummerLeagueMatch ? awaySummerLeagueTimeoutDisplay.total : 7;
  const homeTimeoutDisplayTotal = useGLeagueResources ? 5 : isSummerLeagueMatch ? homeSummerLeagueTimeoutDisplay.total : 7;
  const awayResetUsed = useGLeagueResources ? awayGLeagueTimeoutDisplay.resetUsed : isSummerLeagueMatch ? false : hasUsedResetTimeout(game?.playByPlayActions || [], awayTeamId, game?.period);
  const homeResetUsed = useGLeagueResources ? homeGLeagueTimeoutDisplay.resetUsed : isSummerLeagueMatch ? false : hasUsedResetTimeout(game?.playByPlayActions || [], homeTeamId, game?.period);
  const strategyResult = useMemo(() => {
    try {
      const nextState = buildLateGameStrategyState({
        game,
        vantageTeamId: strategyVantageTeamId,
        awayFouls: awayFoulsDisplay,
        homeFouls: homeFoulsDisplay,
        awayTimeoutsRemaining,
        homeTimeoutsRemaining,
        manualOverrides: strategyOverrides,
      });
      return {
        strategyState: nextState,
        strategyEvaluation: evaluateLateGameStrategy(nextState),
        strategyPanelError: "",
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Late Game Strategy unavailable.";
      return {
        strategyState: null,
        strategyEvaluation: {
          status: "error",
          headline: "Late Game Strategy unavailable",
          summary: "The strategy panel hit a payload edge case and has been disabled for this game.",
          notes: [],
          blindSpots: [message],
        },
        strategyPanelError: message,
      };
    }
  }, [
    awayFoulsDisplay,
    awayTimeoutsRemaining,
    game,
    homeFoulsDisplay,
    homeTimeoutsRemaining,
    strategyOverrides,
    strategyVantageTeamId,
  ]);
  const { strategyState, strategyEvaluation, strategyPanelError } = strategyResult;
  const strategyRangeRecommendations = useMemo(() => {
    if (!strategyState?.manualOverrides?.scoreDiffRange) return [];
    const margins = buildMarginRange(strategyState.manualOverrides.scoreDiff, strategyState.manualOverrides.scoreDiffEnd);
    if (margins.length <= 1) return [];
    return margins.map((margin) => {
      const rangeState = buildLateGameStrategyState({
        game,
        vantageTeamId: strategyVantageTeamId,
        awayFouls: awayFoulsDisplay,
        homeFouls: homeFoulsDisplay,
        awayTimeoutsRemaining,
        homeTimeoutsRemaining,
        manualOverrides: {
          ...strategyOverrides,
          scoreDiff: String(margin),
          scoreDiffRange: false,
          scoreDiffEnd: "",
        },
      });
      const recommendation = evaluateLateGameStrategy(rangeState);
      return {
        key: `${margin}:${recommendation?.recommendation?.ruleId || recommendation?.status || "na"}`,
        margin,
        marginLabel: getMarginOptionLabel(margin),
        recommendation: recommendation.recommendation || recommendation,
      };
    });
  }, [
    awayFoulsDisplay,
    awayTimeoutsRemaining,
    game,
    homeFoulsDisplay,
    homeTimeoutsRemaining,
    strategyOverrides,
    strategyState?.manualOverrides?.scoreDiff,
    strategyState?.manualOverrides?.scoreDiffEnd,
    strategyState?.manualOverrides?.scoreDiffRange,
    strategyVantageTeamId,
  ]);
  const strategySnapshotKey = useMemo(() => {
    if (!strategyState) return "";
    return [
      strategyState.vantageTeam?.teamId,
      strategyState.period,
      strategyState.clock,
      strategyState.scoreDiff,
      strategyState.possessionTeamId || "na",
      strategyEvaluation?.recommendation?.ruleId || strategyEvaluation?.status || "na",
      strategyState.manualOverrides ? JSON.stringify(strategyState.manualOverrides) : "no-overrides",
    ].join(":");
  }, [strategyEvaluation?.recommendation?.ruleId, strategyEvaluation?.status, strategyState]);
  const shouldTrackStrategyHistory = Boolean(
    gameId &&
    strategyState?.isLive &&
    strategyState?.period >= 4 &&
    strategyState?.secondsRemaining <= LATE_GAME_HISTORY_WINDOW_SECONDS &&
    strategyState?.secondsRemaining >= 0 &&
    strategySnapshotKey
  );

  const hydrateStrategyHistory = async () => {
    if (!gameId || !user?.id) {
      setStrategyHistoryRecords([]);
      return;
    }
    try {
      setStrategyHistoryLoading(true);
      const historyOptions = { types: [TOOL_RECORD_TYPES.LATE_GAME_RECOMMENDATION], limit: 100 };
      const records = accountsEnabled
        ? await listSavedToolRecordsRemote(user.id, historyOptions)
        : listSavedToolRecords(user.id, historyOptions);
      const filtered = records.filter((record) => (
        record.type === TOOL_RECORD_TYPES.LATE_GAME_RECOMMENDATION &&
        String(record.payload?.gameId || "") === String(gameId)
      ));
      setStrategyHistoryRecords(filtered);
      setStrategyHistoryStatus("");
    } catch (error) {
      const fallback = listSavedToolRecords(user.id, {
        types: [TOOL_RECORD_TYPES.LATE_GAME_RECOMMENDATION],
        limit: 100,
      }).filter((record) => (
        record.type === TOOL_RECORD_TYPES.LATE_GAME_RECOMMENDATION &&
        String(record.payload?.gameId || "") === String(gameId)
      ));
      setStrategyHistoryRecords(fallback);
      setStrategyHistoryStatus("Showing saved local history.");
    } finally {
      setStrategyHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (!strategyPanelError) return;
    recordClientError({
      source: "late-game-strategy",
      message: strategyPanelError,
      route: window.location.hash || window.location.pathname || "",
      userAgent: window.navigator?.userAgent || "",
    });
  }, [strategyPanelError]);

  useEffect(() => {
    setStrategyFeedback(buildDefaultStrategyFeedback());
    setStrategyFeedbackStatus("");
  }, [strategySnapshotKey]);

  useEffect(() => {
    strategyHistorySaveRef.current = "";
    setStrategyOverrides(buildDefaultStrategyOverrides());
    setStrategyManualOpen(false);
  }, [gameId]);

  useEffect(() => {
    if (!shouldTrackStrategyHistory || !strategyState || !strategyEvaluation || !user?.id) return;
    if (strategyHistorySaveRef.current === strategySnapshotKey) return;

    const timestamp = new Date().toISOString();
    const record = {
      id: sanitizeHistoryKey(`late-game-recommendation:${gameId}:${strategySnapshotKey}`),
      type: TOOL_RECORD_TYPES.LATE_GAME_RECOMMENDATION,
      title: `${strategyState.vantageTeam?.teamTricode || "Team"} ${strategyState.periodLabel} ${strategyState.clock} ${strategyEvaluation.headline || "Strategy"}`,
      createdAt: timestamp,
      updatedAt: timestamp,
      payload: {
        gameId,
        strategyState: {
          isLive: strategyState.isLive,
          period: strategyState.period,
          periodLabel: strategyState.periodLabel,
          clock: strategyState.clock,
          secondsRemaining: strategyState.secondsRemaining,
          scoreDiff: strategyState.scoreDiff,
          scoreLabel: strategyState.scoreLabel,
          timeBand: strategyState.timeBand,
          isOurPossession: strategyState.isOurPossession,
          possessionTeamId: strategyState.possessionTeamId,
          foulsToGive: strategyState.foulsToGive,
          opponentFoulsToGive: strategyState.opponentFoulsToGive,
          ourTimeouts: strategyState.ourTimeouts,
          opponentTimeouts: strategyState.opponentTimeouts,
          vantageTeamId: strategyState.vantageTeam?.teamId,
          vantageTeamTricode: strategyState.vantageTeam?.teamTricode,
          opponentTeamId: strategyState.opponentTeam?.teamId,
          opponentTeamTricode: strategyState.opponentTeam?.teamTricode,
          feedPossessionTeamId: strategyState.feedPossessionTeamId,
          feedStatus: strategyState.feedStatus || null,
          manualOverrides: strategyState.manualOverrides || {},
        },
        strategyEvaluation: {
          status: strategyEvaluation.status,
          headline: strategyEvaluation.headline,
          summary: strategyEvaluation.summary,
          rationale: strategyEvaluation.rationale || "",
          notes: Array.isArray(strategyEvaluation.notes) ? strategyEvaluation.notes : [],
          matrixContext: strategyEvaluation.matrixContext || null,
          playMode: strategyEvaluation.playMode || null,
          recommendation: strategyEvaluation.recommendation || null,
          freeThrowLookahead: strategyEvaluation.freeThrowLookahead || null,
          projectedNext: strategyEvaluation.projectedNext || null,
          feedStatus: strategyEvaluation.feedStatus || null,
        },
      },
    };

    strategyHistorySaveRef.current = strategySnapshotKey;
    let cancelled = false;
    (async () => {
      try {
        const savedRecord = accountsEnabled
          ? await saveToolRecordRemote(user.id, record)
          : saveToolRecord(user.id, record);
        if (!savedRecord || cancelled) return;
        setStrategyHistoryRecords((prev) => {
          const next = [savedRecord, ...prev.filter((entry) => entry.id !== savedRecord.id)];
          return next.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        });
      } catch (error) {
        console.error("Failed to save late-game history to Supabase.", error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    accountsEnabled,
    gameId,
    shouldTrackStrategyHistory,
    strategyEvaluation,
    strategySnapshotKey,
    strategyState,
    user?.id,
  ]);

  const toggleStrategyPanel = () => {
    setStrategyPanelCollapsed((prev) => {
      const next = !prev;
      saveLateGamePanelCollapsed(gameId, next);
      return next;
    });
  };

  const toggleAlertsPanel = () => {
    setAlertsPanelCollapsed((prev) => {
      const next = !prev;
      saveAlertsPanelCollapsed(gameId, next);
      return next;
    });
  };

  const applyManualSituationOverride = () => {
    setStrategyOverrides((prev) => ({
      ...prev,
      period: strategyOverrideDraft.period,
      clock: strategyOverrideDraft.clock,
      scoreDiff: strategyOverrideDraft.scoreDiff,
      scoreDiffRange: Boolean(strategyOverrideDraft.scoreDiffRange),
      scoreDiffEnd: strategyOverrideDraft.scoreDiffRange ? strategyOverrideDraft.scoreDiffEnd : "",
      possessionTeamId: strategyOverrideDraft.possessionTeamId,
      ourTimeouts: strategyOverrideDraft.ourTimeouts,
      opponentTimeouts: strategyOverrideDraft.opponentTimeouts,
      ourFouls: strategyOverrideDraft.ourFouls,
      opponentFouls: strategyOverrideDraft.opponentFouls,
    }));
  };

  const clearStrategyOverrides = () => {
    setStrategyOverrides(buildDefaultStrategyOverrides());
    setStrategyOverrideDraft(buildStrategyOverrideDraft(strategyState));
  };

  const openStrategyFeedbackModal = () => {
    setStrategyFeedbackModalOpen(true);
  };

  const closeStrategyFeedbackModal = () => {
    if (strategyFeedbackSaving) return;
    setStrategyFeedbackModalOpen(false);
  };

  const openStrategyHistoryModal = async () => {
    setStrategyHistoryModalOpen(true);
    await hydrateStrategyHistory();
  };

  const closeStrategyHistoryModal = () => {
    if (strategyHistoryLoading) return;
    setStrategyHistoryModalOpen(false);
  };

  const strategyHistoryDisplayRecords = Array.isArray(strategyHistoryRecords)
    ? strategyHistoryRecords.map(buildStrategyHistoryDisplayRecord)
    : [];

  if (isLoading) {
    return <div className={styles.stateMessage}>Loading game details...</div>;
  }

  if (!game) {
    return <div className={styles.stateMessage}>Failed to load game details.</div>;
  }

  if (!homeTeamId || !awayTeamId || !homeTeam || !awayTeam) {
    return <div className={styles.stateMessage}>Loading game details...</div>;
  }

  const renderFouls = (count) => (
    <div className={styles.metaBlock}>
      <div className={styles.metaLabel}>Fouls</div>
      <div className={styles.metaValue}>
        <span className={foulsClass(count, styles, foulWarningCount, foulLimit)}>{count}</span>
      </div>
    </div>
  );
  const renderChallenges = (teamChallenges) => (
    <div className={styles.metaBlock}>
      <div className={styles.metaLabel}>Challenge</div>
      <div className={styles.metaValueRow}>
        {buildChallengeCircles(teamChallenges, useGLeagueResources).map((circle, index) => (
          <span
            key={`${circle.state}-${index}`}
            aria-label={`Challenge ${index + 1}: ${circle.state}`}
            className={`${styles.challengeDot} ${styles[`challenge${circle.state[0].toUpperCase()}${circle.state.slice(1)}`]}`}
          />
        ))}
      </div>
    </div>
  );

  const saveStrategyFeedback = async () => {
    if (!user?.id || !gameId || strategyFeedbackSaving || !strategyState || !strategyEvaluation) return;
    const timestamp = new Date().toISOString();
    const recommendation = strategyEvaluation?.recommendation || null;
    const record = {
      id: crypto.randomUUID(),
      type: TOOL_RECORD_TYPES.LATE_GAME_FEEDBACK,
      title: `${strategyState.vantageTeam?.teamTricode || "Team"} ${strategyState.periodLabel} ${strategyState.clock} ${strategyFeedback.verdict === "correct" ? "Correct" : "Needs Work"}`,
      createdAt: timestamp,
      updatedAt: timestamp,
      payload: {
        gameId,
        verdict: strategyFeedback.verdict,
        suggestedCall: String(strategyFeedback.suggestedCall || "").trim(),
        notes: String(strategyFeedback.notes || "").trim(),
        tags: Array.isArray(strategyFeedback.tags) ? strategyFeedback.tags : [],
        strategyState: {
          isLive: strategyState.isLive,
          period: strategyState.period,
          periodLabel: strategyState.periodLabel,
          clock: strategyState.clock,
          scoreDiff: strategyState.scoreDiff,
          scoreLabel: strategyState.scoreLabel,
          timeBand: strategyState.timeBand,
          isOurPossession: strategyState.isOurPossession,
          possessionTeamId: strategyState.possessionTeamId,
          ourTimeouts: strategyState.ourTimeouts,
          opponentTimeouts: strategyState.opponentTimeouts,
          foulsToGive: strategyState.foulsToGive,
          opponentFoulsToGive: strategyState.opponentFoulsToGive,
          vantageTeamId: strategyState.vantageTeam?.teamId,
          vantageTeamTricode: strategyState.vantageTeam?.teamTricode,
          opponentTeamId: strategyState.opponentTeam?.teamId,
          opponentTeamTricode: strategyState.opponentTeam?.teamTricode,
          feedPossessionTeamId: strategyState.feedPossessionTeamId,
          feedStatus: strategyState.feedStatus || null,
          manualOverrides: strategyState.manualOverrides || {},
        },
        strategyEvaluation: {
          status: strategyEvaluation.status,
          headline: strategyEvaluation.headline,
          summary: strategyEvaluation.summary,
          rationale: strategyEvaluation.rationale || "",
          playMode: strategyEvaluation.playMode || null,
          recommendation,
          matrixContext: strategyEvaluation.matrixContext || null,
          freeThrowLookahead: strategyEvaluation.freeThrowLookahead || null,
          projectedNext: strategyEvaluation.projectedNext || null,
          feedStatus: strategyEvaluation.feedStatus || null,
        },
      },
    };
    try {
      setStrategyFeedbackSaving(true);
      const savedRecord = accountsEnabled
        ? await saveToolRecordRemote(user.id, record)
        : saveToolRecord(user.id, record);
      if (!savedRecord) return;
      setStrategyFeedbackStatus(`Saved to My Vault as ${savedRecord.title}`);
    } catch (error) {
      console.error("Failed to save late-game feedback to Supabase.", error);
      setStrategyFeedbackStatus("Unable to save this feedback to My Vault. It was not saved; try again.");
    } finally {
      setStrategyFeedbackSaving(false);
    }
  };

  const possessionSummaryTable = (
    <div className={styles.possessionTableWrap}>
      <div className={styles.possessionTableLabels}>
        <div className={styles.possessionTableLabelSpacer} />
        <div className={styles.possessionTeamCodeLabel}>{awayTeam?.teamTricode || "AWY"}</div>
        <div className={styles.possessionTeamCodeLabel}>{homeTeam?.teamTricode || "HME"}</div>
      </div>
      <div className={styles.possessionTable}>
        <div className={styles.possessionRow}>
          {["Q1", "Q2", "Q3", "Q4"].map((label) => (
            <div key={label} className={styles.possessionCell}>{label}</div>
          ))}
        </div>
        <div className={`${styles.possessionRow} ${styles.possessionRowTeams}`}>
          {possessionTeams.map((team, index) => (
            <div key={`possession-${index}`} className={styles.possessionCell}>
              {team ? (
                <img
                  className={styles.possessionLogo}
                  src={teamLogoUrl(team.teamId)}
                  alt={`${team.teamName} logo`}
                />
              ) : (
                <div className={styles.possessionPlaceholder} />
              )}
            </div>
          ))}
        </div>
        <div className={styles.possessionRow}>
          {quarterPoints.away.map((points, index) => (
            <div key={`away-quarter-points-${index}`} className={styles.possessionCell}>
              {points}
            </div>
          ))}
        </div>
        <div className={styles.possessionRow}>
          {quarterPoints.home.map((points, index) => (
            <div key={`home-quarter-points-${index}`} className={styles.possessionCell}>
              {points}
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <StatClipProvider key={`${gameId}:${segment}`} game={game} segment={segment}>
    <div className={styles.container}>
      {error && <p role="status">Live update delayed. Showing the last valid snapshot while the feed retries.</p>}
      {game._snapshotSavedAt && <p role="status">Saved game snapshot from {new Date(game._snapshotSavedAt).toLocaleString()}. These are not live updates. Reconnecting automatically.</p>}
      <div className={styles.backRow}>
        <div className={styles.backRowLeft}>
          <Link className={styles.backButton} to={dateParam ? `/?d=${dateParam}` : "/"}>
            Back
          </Link>
          {showExtras ? (
            <Link
              className={styles.backButton}
              to={dateParam ? `/g/${gameId}/atc?d=${dateParam}` : `/g/${gameId}/atc`}
            >
              ATC
            </Link>
          ) : (
            <Link
              className={styles.backButton}
              to={dateParam ? `/g/${gameId}?d=${dateParam}` : `/g/${gameId}`}
            >
              Full Dashboard
            </Link>
          )}
          {showExtras && isWashingtonGame && (
            <Link
              className={styles.backButton}
              to={dateParam ? `/g/${gameId}/pregame?d=${dateParam}` : `/g/${gameId}/pregame`}
            >
              Pre-Game
            </Link>
          )}
          {showExtras && isRotationsGame && (
            <Link
              className={styles.backButton}
              to={dateParam ? `/g/${gameId}/rotations?d=${dateParam}` : `/g/${gameId}/rotations`}
            >
              Rotations
            </Link>
          )}
          {showExtras && isRotationsGame && (
            <Link
              className={styles.backButton}
              to={dateParam ? `/g/${gameId}/kpis?d=${dateParam}` : `/g/${gameId}/kpis`}
            >
              KPIs
            </Link>
          )}
        </div>
        <div className={styles.backRowCenter}>
          {isAtc && (
            <button
              ref={lockButtonRef}
              type="button"
              className={`${styles.lockButton} ${isLocked ? styles.lockButtonLocked : ""}`}
              onMouseDown={startLockPress}
              onMouseUp={endLockPress}
              onMouseLeave={endLockPress}
              onTouchStart={startLockPress}
              onTouchEnd={endLockPress}
              onTouchCancel={endLockPress}
              aria-label={isLocked ? "Unlock page" : "Lock page"}
            >
              {lockIcon} Lock
            </button>
          )}
        </div>
        <div className={styles.backRowRight} />
      </div>
      <div className={styles.contentAlign}>
        <section className={styles.scoreboard}>
          <div className={`${styles.teamBlock} ${styles.awayTeamBlock}`}>
            <div className={`${styles.teamInfoRow} ${styles.awayTeamInfoRow}`}>
              <img
                className={styles.teamLogo}
                src={teamLogoUrl(awayTeam.teamId)}
                alt={`${awayTeam.teamName} logo`}
              />
              <div className={styles.teamValueColumn}>
                <div className={styles.teamScore}>{displayAwayScore}</div>
                <div className={styles.mobileTeamScore}>{displayAwayScore}</div>
                <div className={styles.teamMetaStack}>
                  {(timeouts || isPregame || useGLeagueResources) && (
	                  <div className={styles.teamMetaRow}>
	                    {renderTimeouts(
	                      awayTimeoutsRemaining,
	                      mandatoryTimeoutTeam === "away",
	                      isGLeagueGame && !isSummerLeagueMatch,
	                      awayResetUsed,
	                      awayTimeoutDisplayTotal
	                    )}
	                  </div>
                  )}
                  <div className={styles.teamMetaRow}>
                    {renderFouls(awayFoulsDisplay)}
                  </div>
                  {(challenges || isPregame || useGLeagueResources) && (
                    <div className={styles.teamMetaRow}>
                      {renderChallenges(awayChallenges)}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className={styles.centerColumn}>
            {showExtras && (
              <div className={styles.centerMetrics}>
                <div className={styles.centerMetricRow}>
                  <span className={styles.statValue}>{ortgAway}</span>
                  <span className={styles.statLabel}>ORTG{useTrialPossessions ? "*" : ""}</span>
                  <span className={styles.statValue}>{ortgHome}</span>
                </div>
                <div className={styles.centerMetricDivider} />
                <div className={styles.centerMetricRow}>
                  <span className={styles.statValue}>{netAway >= 0 ? "+" : ""}{netAway}</span>
                  <span className={styles.statLabel}>NET{useTrialPossessions ? "*" : ""}</span>
                  <span className={styles.statValue}>{netHome >= 0 ? "+" : ""}{netHome}</span>
                </div>
                <div className={styles.centerMetricDivider} />
                <div className={styles.centerMetricRow}>
                  <span className={styles.statValue}>{!showPossessionMetrics ? "Unavailable" : formatChancesValue(displayAwayChances)}</span>
                  <span className={styles.statLabel}>Possession Game{useTrialPossessions ? "*" : ""}</span>
                  <span className={styles.statValue}>{!showPossessionMetrics ? "Unavailable" : formatChancesValue(displayHomeChances)}</span>
                </div>
              </div>
            )}
            {showExtras && (
              <div className={styles.paceGroup}>
                <div className={styles.paceRow}>PACE{useTrialPossessions ? "*" : ""} {!showPossessionMetrics ? "Unavailable" : displayPaceValue.toFixed(1)}</div>
              </div>
            )}
            {isAtc && showEventSections && <div className={styles.headerPossessionTable}>{possessionSummaryTable}</div>}
	            <div className={`${styles.status} ${isLive ? styles.statusLive : ""}`}>
	              {status || game.gameStatusText}
	            </div>
	            {clock && <div className={styles.clock}>{clock}</div>}
	          </div>

          <div className={`${styles.teamBlock} ${styles.homeTeamBlock}`}>
            <div className={`${styles.teamInfoRow} ${styles.homeTeamInfoRow}`}>
              <div className={styles.teamValueColumn}>
                <div className={styles.teamScore}>{displayHomeScore}</div>
                <div className={styles.mobileTeamScore}>{displayHomeScore}</div>
                <div className={styles.teamMetaStack}>
                  {(timeouts || isPregame || useGLeagueResources) && (
	                  <div className={styles.teamMetaRow}>
	                    {renderTimeouts(
	                      homeTimeoutsRemaining,
	                      mandatoryTimeoutTeam === "home",
	                      isGLeagueGame && !isSummerLeagueMatch,
	                      homeResetUsed,
	                      homeTimeoutDisplayTotal
	                    )}
	                  </div>
                  )}
                  <div className={styles.teamMetaRow}>
                    {renderFouls(homeFoulsDisplay)}
                  </div>
                  {(challenges || isPregame || useGLeagueResources) && (
                    <div className={styles.teamMetaRow}>
                      {renderChallenges(homeChallenges)}
                    </div>
                  )}
                </div>
              </div>
              <img
                className={styles.teamLogo}
                src={teamLogoUrl(homeTeam.teamId)}
                alt={`${homeTeam.teamName} logo`}
              />
            </div>
          </div>
        </section>

      {shouldShowFreshness && freshness.label ? (
        <div className={styles.freshnessFooter}>
          <div className={`${styles.freshnessBadge} ${styles[`freshness${freshness.level}`] || ""}`}>
            {freshness.label}
          </div>
        </div>
      ) : null}

      {showExtras && (
        <>
          <div className={`${styles.navRow} ${styles.navRowTight}`} ref={statsNavRef}>
            <SegmentSelector value={segment} onChange={handleSegmentChange} />
            {!isLive && snapshotLabel ? <div className={styles.snapshotLabel}>{snapshotLabel}</div> : null}
            <Link to={dateParam ? `/m/${gameId}?d=${dateParam}` : `/m/${gameId}`}>Minutes</Link>
            <Link to={dateParam ? `/g/${gameId}/events?d=${dateParam}` : `/g/${gameId}/events`}>
              Play-by-Play
            </Link>
            <button type="button" className={styles.navButton} onClick={handleScrollToBoxScore}>
              Box Score
            </button>
            <Link to={`/draw?back=${encodeURIComponent(courtBackUrl)}&gameId=${encodeURIComponent(gameId || "")}`}>
              Court
            </Link>
            <button type="button" className={styles.navButton} onClick={openAddNote}>
              Add Note
            </button>
            <button
              type="button"
              className={styles.navButton}
              onClick={openAnalysisModal}
              disabled={!hasAnalysisData || isPregame}
              title={analysisDisabledReason || undefined}
            >
              Analysis
            </button>
          </div>

          {strategyHistoryModalOpen ? (
            <div className={styles.noteOverlay} onClick={closeStrategyHistoryModal}>
              <div
                className={`${styles.noteModal} ${styles.noteModalForm} ${styles.strategyHistoryModal}`}
                onClick={(event) => event.stopPropagation()}
                role="dialog"
                aria-modal="true"
              >
                <h3>Recommendation History</h3>
                <div className={styles.strategyFeedbackSubtitle}>Saved strategy updates from Q4/OT situations tracked in the final 6:00.</div>
                {strategyHistoryStatus ? (
                  <div className={styles.strategyFeedbackStatus}>{strategyHistoryStatus}</div>
                ) : null}
                <div className={styles.strategyHistoryList}>
                  {strategyHistoryLoading ? (
                    <div className={styles.strategyHistoryEmpty}>Loading history...</div>
                  ) : strategyHistoryDisplayRecords.length ? (
                    strategyHistoryDisplayRecords.map((record) => {
                      return (
                        <article key={record.id} className={styles.strategyHistoryCard}>
                          <div className={styles.strategyHistoryCardHeader}>
                            <strong>{record.headline}</strong>
                            <span>{record.periodLabel} {record.clockLabel}</span>
                          </div>
                          <div className={styles.strategyHistoryCardMeta}>
                            {record.scoreLabel} · {record.possessionLabel}
                          </div>
                          <div className={styles.strategyHistoryCardBody}>
                            {record.summary}
                          </div>
                          {record.rationale ? (
                            <div className={styles.strategyHistoryCardNote}>
                              Why: {record.rationale}
                            </div>
                          ) : null}
                        </article>
                      );
                    })
                  ) : (
                    <div className={styles.strategyHistoryEmpty}>No recommendation history saved yet.</div>
                  )}
                </div>
                <div className={styles.noteActions}>
                  <button type="button" className={styles.noteCancel} onClick={closeStrategyHistoryModal}>
                    Close
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {strategyFeedbackModalOpen ? (
            <div className={styles.noteOverlay} onClick={closeStrategyFeedbackModal}>
              <div
                className={`${styles.noteModal} ${styles.noteModalForm}`}
                onClick={(event) => event.stopPropagation()}
                role="dialog"
                aria-modal="true"
              >
                <h3>Late Game Feedback</h3>

                <div className={styles.strategyVerdictRow}>
                  <button
                    type="button"
                    className={`${styles.strategyVerdictButton} ${strategyFeedback.verdict === "correct" ? styles.strategyVerdictButtonActive : ""}`}
                    onClick={() => setStrategyFeedback((prev) => ({ ...prev, verdict: "correct" }))}
                  >
                    Correct
                  </button>
                  <button
                    type="button"
                    className={`${styles.strategyVerdictButton} ${strategyFeedback.verdict === "needs_work" ? styles.strategyVerdictButtonActive : ""}`}
                    onClick={() => setStrategyFeedback((prev) => ({ ...prev, verdict: "needs_work" }))}
                  >
                    Needs Work
                  </button>
                </div>

                <label className={styles.strategyField}>
                  <span>What should it have said?</span>
                  <input
                    type="text"
                    value={strategyFeedback.suggestedCall}
                    onChange={(event) => setStrategyFeedback((prev) => ({ ...prev, suggestedCall: event.target.value }))}
                    placeholder="Example: Foul immediately, no trap"
                  />
                </label>

                <label className={styles.strategyField}>
                  <span>Why?</span>
                  <textarea
                    rows={4}
                    value={strategyFeedback.notes}
                    onChange={(event) => setStrategyFeedback((prev) => ({ ...prev, notes: event.target.value }))}
                    placeholder="Describe the logic miss, blind spot, or boundary issue."
                  />
                </label>

                <div className={styles.noteActions}>
                  <button type="button" className={styles.noteCancel} onClick={closeStrategyFeedbackModal} disabled={strategyFeedbackSaving}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={styles.noteSave}
                    onClick={async () => {
                      await saveStrategyFeedback();
                      setStrategyFeedbackModalOpen(false);
                    }}
                    disabled={strategyFeedbackSaving || !user?.id || !strategyState}
                  >
                    {strategyFeedbackSaving ? "Saving..." : "Save Feedback"}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          <SectionErrorBoundary name="Alerts" key={`alerts:${gameId}`}>
          {showEventSections ? <DashboardAlerts
            game={game}
            basePlayers={basePlayers}
            minutesData={minutesData}
            awayTeam={awayTeam}
            homeTeam={homeTeam}
            collapsed={alertsPanelCollapsed}
            onToggleCollapsed={toggleAlertsPanel}
          /> : <p role="status">Alerts paused while the primary feed is unavailable.</p>}
          </SectionErrorBoundary>

        </>
      )}

          <div className={styles.pbpWheel} ref={pbpWheelRef} onScroll={clearHoldTimer} role="region" aria-label="Play-by-play wheel">
            <div className={styles.pbpWheelInner} ref={pbpWheelInnerRef}>
              {pbpWheelItems.length ? pbpWheelItems.map((action) => {
                const teamTricode = action.teamTricode || "";
                const teamLogo = action.teamId ? teamLogoUrl(action.teamId) : null;
                const teamAlt = action.teamId === awayTeam?.teamId
                  ? awayTeam.teamName
                  : action.teamId === homeTeam?.teamId
                    ? homeTeam.teamName
                    : "Team";
                const clockText = action.clock ? normalizeClock(action.clock) : "";
                const periodText = action.period ? `Q${action.period}` : "";
                const descriptor = cleanWheelDescriptor(describePlayByPlayAction(action) || action.actionType || "");
                const isHome = action.teamId && action.teamId === homeTeam?.teamId;
                const isTimeout = action.actionType === "timeout";
                const killHighlight = isTimeout ? null : killHighlights.get(playByPlayActionKey(action));
                const killClass = killHighlight === "completed" ? styles.pbpCardKill
                  : killHighlight === "missed" ? styles.pbpCardMissedKill : "";
                const scoreText = action.scoreHome && action.scoreAway
                  ? `${action.scoreAway}-${action.scoreHome}`
                  : "";
                const clipUrl = eventClipUrl(game, action);
                return (
                  <div
                    key={action.actionNumber || `${action.period}-${action.clock}-${descriptor}`}
                    className={`${styles.pbpCard} ${isHome ? styles.pbpCardHome : ""} ${isTimeout ? styles.pbpCardTimeout : ""} ${killClass}`}
                    data-kill-highlight={killHighlight || undefined}
                    onMouseDown={handleHoldStart(action)}
                    onMouseUp={handleHoldEnd}
                    onMouseLeave={handleHoldEnd}
                    onMouseMove={handleHoldMove}
                    onTouchStart={handleHoldStart(action)}
                    onTouchMove={handleHoldMove}
                    onTouchEnd={handleHoldEnd}
                    onTouchCancel={handleHoldEnd}
                  >
                    <div className={styles.pbpHeader}>
                      {teamLogo ? (
                        <img className={styles.pbpTeamLogo} src={teamLogo} alt={`${teamAlt} logo`} />
                      ) : (
                        <span className={styles.pbpTeam}>{teamTricode}</span>
                      )}
                      <span className={styles.pbpClock}>{clockText}</span>
                    </div>
                    <div className={styles.pbpBody}>
                      {action.personId ? (
                        <PlayerHeadshot
                          className={styles.pbpHeadshot}
                          personId={action.personId}
                          teamId={action.teamId}
                          alt=""
                          onLoad={() => {
                            const wheel = pbpWheelRef.current;
                            if (wheel) {
                              wheel.scrollLeft = Math.max(0, wheel.scrollWidth - wheel.clientWidth);
                            }
                          }}
                          fallback={<div className={styles.pbpHeadshotPlaceholder} />}
                        />
                      ) : teamLogo ? (
                        <img className={styles.pbpHeadshotLogo} src={teamLogo} alt={`${teamAlt} logo`} />
                      ) : (
                        <div className={styles.pbpHeadshotPlaceholder} />
                      )}
                      <span className={styles.pbpText}>{descriptor}</span>
                    </div>
                    <div className={styles.pbpFooter}>
                      <span>{periodText}</span>
                      <span className={styles.pbpScore}>{scoreText}</span>
                      {clipUrl && <a href={clipUrl} target="_blank" rel="noreferrer" aria-label="Open play clip"
                        title="NBA Clips" onMouseDown={(event) => event.stopPropagation()}
                        onTouchStart={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>▶ Clip</a>}
                    </div>
                  </div>
                );
              }) : (
                <div className={styles.pbpEmpty}>No recent play-by-play yet.</div>
              )}
            </div>
          </div>

      {showExtras && (
        <>
          {showEventSections ? <SectionErrorBoundary name="Game situation matrix" key={`matrix:${gameId}`}><LateGameMatrixPanel
            title="Live Game Situation Matrix"
            collapsed={strategyPanelCollapsed}
            onToggleCollapsed={toggleStrategyPanel}
            awayTeam={awayTeam}
            homeTeam={homeTeam}
            strategyState={strategyState}
            strategyEvaluation={strategyEvaluation}
            strategyVantageTeamId={strategyVantageTeamId}
            setStrategyVantageTeamId={setStrategyVantageTeamId}
            strategyOverrides={strategyOverrides}
            setStrategyOverrides={setStrategyOverrides}
            strategyManualOpen={strategyManualOpen}
            setStrategyManualOpen={setStrategyManualOpen}
            strategyOverrideDraft={strategyOverrideDraft}
            setStrategyOverrideDraft={setStrategyOverrideDraft}
            onApplyManualSituationOverride={applyManualSituationOverride}
            onClearStrategyOverrides={clearStrategyOverrides}
            strategyRangeRecommendations={strategyRangeRecommendations}
            footerActions={
              <>
                {strategyFeedbackStatus ? (
                  <div className={styles.strategyFeedbackStatus}>{strategyFeedbackStatus}</div>
                ) : null}
                <button
                  type="button"
                  className={styles.strategyVaultLink}
                  onClick={openStrategyHistoryModal}
                >
                  Recommendation History
                </button>
                <button
                  type="button"
                  className={styles.strategySaveButton}
                  onClick={openStrategyFeedbackModal}
                >
                  Add Feedback
                </button>
              </>
            }
          /></SectionErrorBoundary> : null}

          {canUseMatchUps ? (
            <MatchUps
              gameId={gameId}
              awayTeam={awayTeam}
              homeTeam={homeTeam}
              boxScore={boxScore}
              minutesData={minutesData}
              awayRosterPlayers={awayRosterPlayers}
              homeRosterPlayers={homeRosterPlayers}
              awayProjectedStarterIds={awayProjectedStarterIds}
              homeProjectedStarterIds={homeProjectedStarterIds}
            />
          ) : null}

          {isWashingtonGame ? <GameKpiTables gameId={gameId} game={game} /> : null}

          {showAdvancedLayout ? <SectionErrorBoundary name="Advanced statistics" key={`advanced:${gameId}`} render={() => (<>
          <StatBars
            title="Four Factors"
            awayTeam={awayTeam}
            homeTeam={homeTeam}
            rows={fourFactorRows}
          />

          <StatBars
            title="Shot Profile"
            awayTeam={awayTeam}
            homeTeam={homeTeam}
            rows={shotProfileRows}
          />

          <StatBars
            title="Shot Efficiency"
            awayTeam={awayTeam}
            homeTeam={homeTeam}
            rows={shotEffRows}
          />

          <div className={styles.statsGrid}>
            <TransitionStats
              awayTeam={awayTeam}
              homeTeam={homeTeam}
              awayStats={awayTransition}
              homeStats={homeTransition}
            />

            <MiscStats
              awayTeam={awayTeam}
              homeTeam={homeTeam}
              awayStats={awayTransition}
              homeStats={homeTransition}
            />

            <CreatingDisruption
              awayTeam={awayTeam}
              homeTeam={homeTeam}
              awayStats={awayCreating}
              homeStats={homeCreating}
              creatingInferred={hasKeyedNbaEvents}
              hasNbaTracking={Boolean(nbaTracking)}
              awayDisruptions={hasKeyedNbaEvents && awayDeflections == null ? `≥${awayDisruptions}` : awayDisruptions}
              homeDisruptions={hasKeyedNbaEvents && homeDeflections == null ? `≥${homeDisruptions}` : homeDisruptions}
              disruptionsMissingDeflections={hasKeyedNbaEvents && (awayDeflections == null || homeDeflections == null)}
              awayKills={killStats.awayKills}
              homeKills={killStats.homeKills}
              awayForcedTurnovers={awayForcedTurnovers}
              homeForcedTurnovers={homeForcedTurnovers}
            />
          </div>
          </>)} /> : game.feedAvailability?.source === "nba-api" && Number(game.gameStatus) >= 2 ? (
            <SectionErrorBoundary name="Shooting and rebounding" key={`box-indicators:${gameId}`}>
              <StatBars
                title="Shooting & Rebounding"
                awayTeam={awayTeam}
                homeTeam={homeTeam}
                rows={[
                  ...fourFactorRows.filter((row) => row.label !== "TOV%"),
                  shotProfileRows.find((row) => row.label === "3P Rate"),
                  shotEffRows.find((row) => row.label === "3P FG%"),
                ].filter(Boolean)}
              />
              {["pointsSecondChance", "pointsFromTurnovers", "pointsInThePaint"].every((key) =>
                Number.isFinite(boxScore?.away?.totals?.[key]) && Number.isFinite(boxScore?.home?.totals?.[key])) && (
                <StatBars
                  title="Scoring Breakdown"
                  awayTeam={awayTeam}
                  homeTeam={homeTeam}
                  rows={[
                    ["2nd Chance", "pointsSecondChance"],
                    ["Pts Off TO", "pointsFromTurnovers"],
                    ["Paint Pts", "pointsInThePaint"],
                  ].map(([label, key]) => ({ label, awayValue: boxScore.away.totals[key], homeValue: boxScore.home.totals[key] }))}
                />
              )}
              <p role="status">Possession-based and other advanced statistics are still being verified.</p>
            </SectionErrorBoundary>
          ) : <p role="status">Advanced statistics are not available yet.</p>}

          <div className={styles.navRow} ref={boxScoreNavRef}>
            <SegmentSelector value={segment} onChange={handleSegmentChange} />
            <Link to={dateParam ? `/m/${gameId}?d=${dateParam}` : `/m/${gameId}`}>Minutes</Link>
            <Link to={dateParam ? `/g/${gameId}/events?d=${dateParam}` : `/g/${gameId}/events`}>
              Play-by-Play
            </Link>
            <button
              type="button"
              className={styles.navButton}
              onClick={handleScrollToAdvanced}
            >
              Advanced
            </button>
          </div>
        </>
      )}

      {analysisModalOpen && (
        <div className={styles.noteOverlay} onClick={requestCancelAnalysis}>
          <div
            className={`${styles.noteModal} ${styles.analysisModal}`}
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <h3>Analysis</h3>

            <SectionErrorBoundary name="Analysis" key={`analysis:${gameId}`} render={() => (<div className={styles.analysisWorkspace}>
              <section className={styles.analysisPane}>
                <div className={styles.analysisPaneHeader}>
                  <div className={styles.analysisPaneTitle}>Game Analysis</div>
                </div>

                {shouldUseSharedAnalysisRecaps ? (
                  <div className={styles.analysisPreparedPanel}>
                    <div className={styles.analysisPreparedTitle}>Prepared Segments</div>
                    <div className={styles.analysisPreparedControlRow}>
                      {selectedPreparedAnalysisSegmentKey ? (
                        <button
                          type="button"
                          className={styles.analysisPreparedClear}
                          onClick={clearPreparedAnalysisSelection}
                          aria-label="Clear prepared analysis segment"
                          title="Clear"
                        >
                          X
                        </button>
                      ) : null}
                      <select
                        className={styles.analysisPreparedSelect}
                        value={selectedPreparedAnalysisSegmentKey}
                        onChange={(event) => {
                          if (!event.target.value) {
                            clearPreparedAnalysisSelection();
                            return;
                          }
                          handlePreparedAnalysisSelect(event.target.value);
                        }}
                      >
                        <option value="">Select</option>
                        {preparedAnalysisSegmentOptions.map((segmentRecord) => (
                          <option
                            key={segmentRecord.key}
                            value={segmentRecord.key}
                            disabled={!segmentRecord.cachedRecord}
                          >
                            {segmentRecord.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {!hasPreparedAnalysisSegments ? (
                      <div className={styles.analysisPreparedEmpty}>
                        {cachedAnalysisSegmentsError
                          ? "Shared recaps are unavailable right now."
                          : "Completed segments will appear here after their scheduled shared analysis is prepared."}
                      </div>
                    ) : null}
                    {cachedAnalysisSegmentsError ? (
                      <div className={styles.analysisPreparedError}>
                        {cachedAnalysisSegmentsError?.message}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {!selectedPreparedAnalysisSegmentKey ? (
                  <details className={styles.analysisCustomPanel}>
                    <summary className={styles.analysisCustomSummary}>Custom Range</summary>
                    <div className={styles.analysisCustomBody}>
                      <div className={styles.noteTimeRow}>
                        <div className={styles.noteTimeLabel}>Start</div>
                        <div className={styles.noteTimeControls}>
                          <select
                            className={styles.noteSelect}
                            value={analysisForm.minPeriod}
                            onChange={(event) => updateAnalysisPoint("min", "Period", event.target.value)}
                          >
                            {analysisPeriodOptions.map((option) => (
                              <option key={`min-${option.value}`} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                          <div className={styles.noteClockSelects}>
                            <select
                              className={styles.noteSelect}
                              value={analysisForm.minMinutes}
                              onChange={(event) => updateAnalysisPoint("min", "Minutes", event.target.value)}
                            >
                              {minMinuteOptions.map((option) => (
                                <option key={`min-minute-${option}`} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                            <span className={styles.noteClockSeparator}>:</span>
                            <select
                              className={styles.noteSelect}
                              value={analysisForm.minSeconds}
                              onChange={(event) => updateAnalysisPoint("min", "Seconds", event.target.value)}
                            >
                              {minSecondOptions.map((option) => (
                                <option key={`min-second-${option}`} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>

                      <div className={styles.noteTimeRow}>
                        <div className={styles.noteTimeLabel}>End</div>
                        <div className={styles.noteTimeControls}>
                          <select
                            className={styles.noteSelect}
                            value={analysisForm.maxPeriod}
                            onChange={(event) => updateAnalysisPoint("max", "Period", event.target.value)}
                          >
                            {analysisPeriodOptions.map((option) => (
                              <option key={`max-${option.value}`} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                          <div className={styles.noteClockSelects}>
                            <select
                              className={styles.noteSelect}
                              value={analysisForm.maxMinutes}
                              onChange={(event) => updateAnalysisPoint("max", "Minutes", event.target.value)}
                            >
                              {maxMinuteOptions.map((option) => (
                                <option key={`max-minute-${option}`} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                            <span className={styles.noteClockSeparator}>:</span>
                            <select
                              className={styles.noteSelect}
                              value={analysisForm.maxSeconds}
                              onChange={(event) => updateAnalysisPoint("max", "Seconds", event.target.value)}
                            >
                              {maxSecondOptions.map((option) => (
                                <option key={`max-second-${option}`} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                          </div>
                          {isLive ? (
                            <span className={styles.analysisLiveCap}>
                              Live max: {analysisPeriodLabel(game?.period)} {clock}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {analysisValidation.error ? (
                        <div className={styles.analysisError}>{analysisValidation.error}</div>
                      ) : (
                        <div className={styles.analysisRangeSummary}>{analysisValidation.rangeLabel}</div>
                      )}
                    </div>
                  </details>
                ) : null}

                {analysisError ? <div className={styles.analysisError}>{analysisError}</div> : null}
                {analysisSaveStatus ? <div className={styles.analysisRangeSummary}>{analysisSaveStatus}</div> : null}

                {analysisResult ? (
                  <div className={styles.analysisResult}>
                    {Array.isArray(analysisResult.dataWarnings) && analysisResult.dataWarnings.length ? (
                      <div className={styles.analysisWarningBox}>
                        <div className={styles.analysisWarningTitle}>Data Notes</div>
                        <ul className={styles.analysisWarningList}>
                          {analysisResult.dataWarnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {analysisResult.headline ? (
                      <div className={styles.analysisHeadline}>{analysisResult.headline}</div>
                    ) : null}
                    {analysisResult.summary ? (
                      <p className={styles.analysisSummary}>{analysisResult.summary}</p>
                    ) : null}
                    {Array.isArray(analysisResult.sections) && analysisResult.sections.length ? (
                      analysisResult.sections.map((section) => (
                        <div key={section.title} className={styles.analysisSection}>
                          <div className={styles.analysisSectionTitle}>{section.title}</div>
                          <ul className={styles.analysisList}>
                            {Array.isArray(section.items) ? section.items.map((item) => (
                              <li key={item}>{item}</li>
                            )) : null}
                          </ul>
                        </div>
                      ))
                    ) : null}
                    {!Array.isArray(analysisResult.sections) || !analysisResult.sections.length ? (
                      Array.isArray(analysisResult.swingFactors) && analysisResult.swingFactors.length ? (
                        <div className={styles.analysisSection}>
                          <div className={styles.analysisSectionTitle}>Swing Factors</div>
                          <ul className={styles.analysisList}>
                            {analysisResult.swingFactors.map((item) => (
                              <li key={item}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null
                    ) : null}
                    {!Array.isArray(analysisResult.sections) || !analysisResult.sections.length ? (
                      Array.isArray(analysisResult.lineupNotes) && analysisResult.lineupNotes.length ? (
                        <div className={styles.analysisSection}>
                          <div className={styles.analysisSectionTitle}>Lineup Notes</div>
                          <ul className={styles.analysisList}>
                            {analysisResult.lineupNotes.map((item) => (
                              <li key={item}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null
                    ) : null}
                    {!Array.isArray(analysisResult.sections) || !analysisResult.sections.length ? (
                      Array.isArray(analysisResult.statOutliers) && analysisResult.statOutliers.length ? (
                        <div className={styles.analysisSection}>
                          <div className={styles.analysisSectionTitle}>Stat Outliers</div>
                          <ul className={styles.analysisList}>
                            {analysisResult.statOutliers.map((item) => (
                              <li key={item}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null
                    ) : null}
                    {analysisResult.uniformDetails && (
                      <div className={styles.analysisUniformWrap}>
                        <button
                          type="button"
                          className={styles.analysisUniformToggle}
                          onClick={() => setAnalysisUniformOpen((prev) => !prev)}
                        >
                          {analysisUniformOpen ? "Hide More" : "Show More"}
                        </button>
                        {analysisUniformOpen ? (
                          <div className={styles.analysisUniformPanel}>
                            {Array.isArray(analysisResult.uniformDetails.swingFactors) && analysisResult.uniformDetails.swingFactors.length ? (
                              <div className={styles.analysisSection}>
                                <div className={styles.analysisSectionTitle}>Swing Factors</div>
                                <ul className={styles.analysisList}>
                                  {analysisResult.uniformDetails.swingFactors.map((item) => (
                                    <li key={item}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                            {Array.isArray(analysisResult.uniformDetails.lineupNotes) && analysisResult.uniformDetails.lineupNotes.length ? (
                              <div className={styles.analysisSection}>
                                <div className={styles.analysisSectionTitle}>Lineup Notes</div>
                                <ul className={styles.analysisList}>
                                  {analysisResult.uniformDetails.lineupNotes.map((item) => (
                                    <li key={item}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                            {Array.isArray(analysisResult.uniformDetails.statOutliers) && analysisResult.uniformDetails.statOutliers.length ? (
                              <div className={styles.analysisSection}>
                                <div className={styles.analysisSectionTitle}>Stat Outliers</div>
                                <ul className={styles.analysisList}>
                                  {analysisResult.uniformDetails.statOutliers.map((item) => (
                                    <li key={item}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                ) : null}

                <div className={styles.analysisPaneActions}>
                  {analysisResult ? (
                    <button type="button" className={styles.noteCancel} onClick={saveAnalysisToVault} disabled={analysisLoading || analysisSaving}>
                      {analysisSaving ? "Saving..." : "Save"}
                    </button>
                  ) : <span />}
                  <button type="button" className={styles.noteSave} onClick={generateAnalysis} disabled={analysisLoading || analysisSaving || Boolean(analysisValidation.error)}>
                    {analysisLoading ? "Generating..." : "Generate Recap"}
                  </button>
                </div>
              </section>
            </div>)} />

            <div className={styles.noteActions}>
              <button type="button" className={styles.noteCancel} onClick={requestCancelAnalysis} disabled={analysisLoading || analysisSaving}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {noteModalOpen && (
        <div className={styles.noteOverlay} onClick={requestCancelNote}>
          <div
            className={`${styles.noteModal} ${styles.noteModalForm}`}
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className={styles.noteModalHeader}>
              <h3>{noteSourceAction ? "Add Note From Play" : "Add Note"}</h3>
              <Link className={styles.noteModalHeaderLink} to={`/g/${gameId}/notes${notesParams}`}>
                View Notes
              </Link>
            </div>
            <div className={styles.noteTimeRow}>
              <div className={styles.noteTimeLabel}>Time left</div>
              <div className={styles.noteTimeControls}>
                <select
                  className={styles.noteSelect}
                  value={noteForm.period}
                  onChange={(event) =>
                    setNoteForm((prev) => ({ ...prev, period: event.target.value }))
                  }
                >
                  {NOTE_PERIOD_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
                <div className={styles.noteClockSelects}>
                  <select
                    className={styles.noteSelect}
                    value={noteForm.minutes}
                    onChange={(event) =>
                      setNoteForm((prev) => ({ ...prev, minutes: event.target.value }))
                    }
                  >
                    {NOTE_MINUTE_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                  <span className={styles.noteClockSeparator}>:</span>
                  <select
                    className={styles.noteSelect}
                    value={noteForm.seconds}
                    onChange={(event) =>
                      setNoteForm((prev) => ({ ...prev, seconds: event.target.value }))
                    }
                  >
                    {NOTE_SECOND_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
            <div className={styles.noteTags}>
              <div>Tags</div>
              <div className={styles.noteTagsGrid}>
                {NOTE_TAG_OPTIONS.map((tag) => {
                  const checked = noteForm.tags.includes(tag);
                  return (
                    <label key={tag} className={styles.noteTagOption}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setNoteForm((prev) => toggleNewNoteTag(
                            prev, tag, checked,
                            noteSourceAction ? buildNoteFormFromAction(noteSourceAction).text : null
                          ));
                        }}
                      />
                      <span>{tag}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <textarea
              rows={4}
              placeholder={noteSourceAction ? "Add context for this play..." : "Type your note..."}
              value={noteForm.text}
              onChange={(event) =>
                setNoteForm((prev) => ({ ...prev, text: event.target.value }))
              }
            />
            <div className={styles.noteActions}>
              <button type="button" className={styles.noteCancel} onClick={requestCancelNote} disabled={savingNewNote}>
                Cancel
              </button>
              <button type="button" className={styles.noteSave} onClick={saveNewNote} disabled={savingNewNote}>
                {savingNewNote ? "Saving..." : "OK"}
              </button>
            </div>
          </div>
        </div>
      )}

      <section className={styles.boxScoreSection}>
        <SectionErrorBoundary name="Box score" key={`box:${gameId}`}>
        <BoxScoreTable
          teamLabel={awayTeam.teamTricode}
          teamLogo={teamLogoUrl(awayTeam.teamId)}
          teamName={awayTeam.teamName}
          teamId={awayTeam.teamId}
          boxScore={{ players: awayPlayers, totals: awayTotals }}
          ratings={{ ortg: ortgAway, drtg: drtgAway }}
          currentPeriod={game.period}
          variant={variant}
          minuteCapsByPersonId={awayMinuteCapsByPersonId}
          limitedFeed={Boolean(game.feedAvailability?.limited && !showAdvancedLayout)}
          estimatedPossessions={useTrialPossessions}
        />
        <BoxScoreTable
          teamLabel={homeTeam.teamTricode}
          teamLogo={teamLogoUrl(homeTeam.teamId)}
          teamName={homeTeam.teamName}
          teamId={homeTeam.teamId}
          boxScore={{ players: homePlayers, totals: homeTotals }}
          ratings={{ ortg: ortgHome, drtg: drtgHome }}
          currentPeriod={game.period}
          variant={variant}
          minuteCapsByPersonId={homeMinuteCapsByPersonId}
          limitedFeed={Boolean(game.feedAvailability?.limited && !showAdvancedLayout)}
          estimatedPossessions={useTrialPossessions}
        />
        </SectionErrorBoundary>
      </section>
      {!isAtc && showEventSections && (
        <section className={styles.possessionSummarySection}>
          {possessionSummaryTable}
        </section>
      )}
      <SectionErrorBoundary name="Officials" key={`officials:${gameId}`}>
      <OfficialsExportPanel
        officials={displayedOfficials}
        gameId={gameId}
        publishedOrder={publishedOfficialOrder}
        gameTimeLocal={game?.gameEt}
      />
      <Officials
        officials={displayedOfficials}
        callsAgainst={callsAgainst}
        homeAbr={homeTeam.teamTricode}
        awayAbr={awayTeam.teamTricode}
        homeTeam={homeTeam}
        awayTeam={awayTeam}
        publishedOrder={publishedOfficialOrder}
      />
      </SectionErrorBoundary>
      {isAtc && (isCapitalCityTeam(homeTeam) || isCapitalCityTeam(awayTeam)) ? (
        <SectionErrorBoundary name="Capital City ATC workspace" key={`atc-workspace:${gameId}`}>
          <CapitalCityAtcWorkspace gameId={gameId} />
        </SectionErrorBoundary>
      ) : null}
      {useTrialPossessions && <p>* Possession counts, pace, and possession-based ratings are estimates from play-by-play outcomes until official advanced counts are available.</p>}
      </div>
    </div>
    </StatClipProvider>
  );
}
