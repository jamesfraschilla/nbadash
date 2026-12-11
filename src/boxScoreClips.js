import { eventClipUrl } from "./nbaClipsTrial.js";
import { aggregateSegmentStats, segmentPeriods } from "./segmentStats.js";
import { classifyShotZone } from "../supabase/functions/_shared/shotZone.ts";

export const BOX_SCORE_CLIP_STATS = {
  PF: "Fouls", PTS: "Points", REB: "Rebounds", OREB: "Offensive rebounds",
  AST: "Assists", STL: "Steals", BLK: "Blocks", TO: "Turnovers",
  FG: "Field goals", RIM: "Rim attempts", MID: "Mid-range attempts", "3PT": "Three-pointers", FT: "Free throws",
};

function clockSeconds(clock) {
  const match = /^(?:PT)?(?:(\d+)(?:M|:))?(\d+(?:\.\d+)?)(?:S)?$/.exec(String(clock || ""));
  return match ? Number(match[1] || 0) * 60 + Number(match[2]) : -1;
}

export function boxScoreClipClock(action) {
  const seconds = clockSeconds(action.clock);
  if (seconds < 0) return "Clock unavailable";
  const remaining = Number((seconds % 60).toFixed(2));
  const [whole, fraction] = String(remaining).split(".");
  const clock = `${Math.floor(seconds / 60)}:${whole.padStart(2, "0")}${fraction ? `.${fraction}` : ""}`;
  const period = Number(action.period);
  return `${period <= 4 ? `Q${period}` : period === 5 ? "OT" : `${period - 4}OT`} ${clock}`;
}

// Index the source events, not box-score estimates. Secondary player IDs identify
// assists, steals and blocks; explicit and shot-attached versions count once.
export function buildBoxScoreClipIndex(game, segment = "all") {
  const buckets = new Map();
  const actions = (game?.playByPlayActions || []).filter((a) => segmentPeriods(segment)(Number(a.period)))
    .slice().sort((a, b) => Number(a.period) - Number(b.period)
      || clockSeconds(b.clock) - clockSeconds(a.clock)
      || Number(a.orderNumber ?? a.actionNumber ?? 0) - Number(b.orderNumber ?? b.actionNumber ?? 0));
  const atClock = (a, player) => `${player}:${a.period}:${clockSeconds(a.clock)}`;
  const explicit = (type) => new Set(actions.filter((a) => a.actionType === type && a.personId).map((a) => atClock(a, a.personId)));
  const steals = explicit("steal"), blocks = explicit("block");
  const attachedAssists = new Set(actions.filter((a) => ["2pt", "3pt"].includes(a.actionType)
    && a.shotResult === "Made" && a.assistPersonId).map((a) => atClock(a, a.assistPersonId)));
  const add = (player, stat, action, detail, category = "", points = 0) => {
    if (!player || String(player) === "0") return;
    const key = `${player}:${stat}`;
    if (!buckets.has(key)) buckets.set(key, new Map());
    const id = Number(action.actionNumber) > 0 ? `action:${action.actionNumber}`
      : `${action.period}:${action.clock}:${action.actionType}:${action.personId}:${action.orderNumber ?? ""}`;
    buckets.get(key).set(id, { id, action, detail, category, points,
      label: boxScoreClipClock(action), url: eventClipUrl(game, action),
      description: action.description || detail,
    });
  };
  for (const a of actions) {
    const type = a.actionType, made = a.shotResult === "Made";
    if (["2pt", "3pt", "freethrow"].includes(type)) {
      const detail = `${type === "freethrow" ? "Free throw" : type === "3pt" ? "Three-pointer" : "Two-pointer"} · ${made ? "Made" : "Missed"}`;
      const result = made ? "made" : "missed";
      add(a.personId, type === "freethrow" ? "FT" : "FG", a, detail, result);
      if (made) add(a.personId, "PTS", a, detail, result, type === "3pt" ? 3 : type === "2pt" ? 2 : 1);
      if (type === "3pt") add(a.personId, "3PT", a, detail, result);
      if (type === "2pt") {
        const zone = classifyShotZone(a);
        if (zone === "rim" || zone === "mid") add(a.personId, zone === "rim" ? "RIM" : "MID", a, detail, result);
      }
      if (made && type !== "freethrow" && a.assistPersonId) add(a.assistPersonId, "AST", a, "Assist");
      if (a.blockPersonId && !blocks.has(atClock(a, a.blockPersonId))) add(a.blockPersonId, "BLK", a, "Block");
    }
    if (type === "rebound" && a.personId) {
      const offensive = a.subType === "offensive";
      add(a.personId, "REB", a, offensive ? "Offensive rebound" : "Defensive rebound", offensive ? "offensive" : "defensive");
      if (offensive) add(a.personId, "OREB", a, "Offensive rebound", "offensive");
    }
    if (type === "turnover") {
      add(a.personId, "TO", a, "Turnover");
      if (a.stealPersonId && !steals.has(atClock(a, a.stealPersonId))) add(a.stealPersonId, "STL", a, "Steal");
    }
    if (type === "steal") add(a.personId, "STL", a, "Steal");
    if (type === "block") add(a.personId, "BLK", a, "Block");
    if (type === "assist" && !attachedAssists.has(atClock(a, a.personId))) add(a.personId, "AST", a, "Assist");
    if (type === "foul" && !/technical/i.test(`${a.subType || ""} ${a.description || ""}`)) add(a.personId, "PF", a, "Personal foul");
  }
  return new Map([...buckets].map(([key, entries]) => [key, [...entries.values()]]));
}

// Native named-window navigation can reuse a cross-origin NBA tab. Directly
// changing a disowned cross-origin window's location is blocked by browsers.
let videoTab = null;
export async function openBoxScoreClip(url, browser = window) {
  try {
    const destination = new URL(url);
    if (destination.origin !== "https://clips.nba.com" || destination.pathname !== "/") return false;
    const previous = videoTab;
    const target = browser.open(destination.href, "nba-dashboard-box-score-video");
    if (!target) return false;
    videoTab = target;
    // Browsers can discard a window name across sites. Retire our previous tab
    // if that happens instead of accumulating another tab with each selection.
    if (previous && previous !== target && !previous.closed) previous.close();
    target.focus();
    return true;
  } catch {
    return false;
  }
}


export const TEAM_CLIP_STATS = {
  driving: "Driving", cutting: "Cutting", catchShoot: "C&S 3s", dynamite: "Dynamite 3s",
  transitionPoints: "Transition - First 8 Seconds · Points", transitionTurnovers: "Transition - First 8 Seconds · Turnovers",
  secondChancePoints: "2nd Chance", pointsOffTurnovers: "Points off turnovers", paintPoints: "Paint points",
  offFouls: "Offensive fouls drawn", forcedTurnovers: "Forced turnovers",
};
export const SHOT_CLIP_STATS = new Set(["FG", "RIM", "MID", "3PT", "FT", "driving", "cutting", "catchShoot", "dynamite"]);
export const POINT_CLIP_STATS = new Set(["PTS", "transitionPoints", "secondChancePoints", "pointsOffTurnovers", "paintPoints"]);

export function buildTeamStatClipIndex(game, segment = "all") {
  const index = new Map();
  if (!game?.homeTeam?.teamId || !game?.awayTeam?.teamId) return index;
  aggregateSegmentStats({ gameId: game.gameId, actions: game.playByPlayActions || [], segment,
    homeTeam: game.homeTeam, awayTeam: game.awayTeam, basePlayers: [], minutesData: null,
    currentPeriod: game.period, currentClock: game.gameClock, isLive: game.gameStatus === 2,
    onStatEvent: ({ teamId, stat, action, points }) => {
      const key = `${teamId}:${stat}`;
      if (!index.has(key)) index.set(key, new Map());
      const id = Number(action.actionNumber) > 0 ? `action:${action.actionNumber}`
        : `${action.period}:${action.clock}:${action.actionType}:${action.personId}:${action.orderNumber ?? ""}`;
      const category = action.shotResult === "Made" ? "made" : action.shotResult === "Missed" ? "missed" : "";
      const detail = `${TEAM_CLIP_STATS[stat]}${category ? ` · ${category === "made" ? "Made" : "Missed"}` : ""}`;
      index.get(key).set(id, { id, action, points, category, detail, label: boxScoreClipClock(action),
        url: eventClipUrl(game, action), description: action.description || detail });
    },
  });
  return new Map([...index].map(([key, entries]) => [key, [...entries.values()]]));
}


export function buildTeamBoxScoreClipIndex(game, segment = "all", playerIndex = buildBoxScoreClipIndex(game, segment)) {
  const index = new Map();
  for (const side of ["away", "home"]) {
    const teamId = game?.[`${side}Team`]?.teamId;
    if (!teamId) continue;
    for (const player of game.boxScore?.[side]?.players || []) {
      const name = [player.firstName, player.familyName].filter(Boolean).join(" ")
        || player.fullName || player.name || `Player ${player.personId}`;
      for (const stat of Object.keys(BOX_SCORE_CLIP_STATS)) {
        const key = `${teamId}:${stat}`;
        for (const entry of playerIndex.get(`${player.personId}:${stat}`) || []) {
          if (!index.has(key)) index.set(key, new Map());
          index.get(key).set(entry.id, { ...entry, detail: `${entry.detail} · ${name}` });
        }
      }
    }
  }
  return new Map([...index].map(([key, entries]) => [key, [...entries.values()].sort((a, b) =>
    Number(a.action.period) - Number(b.action.period)
    || clockSeconds(b.action.clock) - clockSeconds(a.action.clock)
    || Number(a.action.orderNumber ?? a.action.actionNumber ?? 0) - Number(b.action.orderNumber ?? b.action.actionNumber ?? 0))]));
}
