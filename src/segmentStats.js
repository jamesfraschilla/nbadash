import { classifyShotZone as classifyShot } from "../supabase/functions/_shared/shotZone.ts";

function parseClock(clock) {
  if (!clock) return 0;
  const parts = clock.split(":");
  if (parts.length !== 2) return 0;
  const minutes = Number(parts[0]);
  const seconds = Number(parts[1]);
  return minutes * 60 + seconds;
}

function parseClockValue(clock) {
  if (!clock) return null;
  const value = String(clock);
  if (value.startsWith("PT")) {
    const match = /PT(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?/.exec(value);
    if (!match) return null;
    const minutes = Number(match[1] || 0);
    const seconds = Number(match[2] || 0);
    return minutes * 60 + seconds;
  }
  if (!/^\d+:\d+(?:\.\d+)?$/.test(value)) return null;
  return parseClock(value);
}

function parseScoreValue(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function orderActions(actions) {
  return [...actions].sort((a, b) => {
    const periodDifference = Number(a.period || 0) - Number(b.period || 0);
    if (periodDifference) return periodDifference;
    const aClock = parseClockValue(a.clock);
    const bClock = parseClockValue(b.clock);
    // Corrected early events can receive late orderNumbers. Game time is the
    // primary chronology; source order still resolves events at the same clock.
    if (aClock != null && bClock != null && aClock !== bClock) return bClock - aClock;
    const aOrder = a.orderNumber ?? a.actionNumber ?? 0;
    const bOrder = b.orderNumber ?? b.actionNumber ?? 0;
    return aOrder - bOrder;
  });
}

function withScoreDeltas(actions) {
  let previousHomeScore = 0;
  let previousAwayScore = 0;
  return orderActions(actions).map((action) => {
    const homeScore = parseScoreValue(action.scoreHome);
    const awayScore = parseScoreValue(action.scoreAway);
    const homeDelta = homeScore == null ? 0 : Math.max(0, homeScore - previousHomeScore);
    const awayDelta = awayScore == null ? 0 : Math.max(0, awayScore - previousAwayScore);
    if (homeScore != null) previousHomeScore = homeScore;
    if (awayScore != null) previousAwayScore = awayScore;
    return {
      ...action,
      __scoreDeltaHome: homeDelta,
      __scoreDeltaAway: awayDelta,
    };
  });
}

function fallbackScoringPoints(action) {
  if (action.actionType === "3pt" && action.shotResult === "Made") return 3;
  if (action.actionType === "2pt" && action.shotResult === "Made") return 2;
  if (action.actionType === "freethrow" && action.shotResult === "Made") {
    const freeThrowText = [
      action.subType,
      action.descriptor,
      action.description,
    ].join(" ");
    const valueMatch = /\b([123])\s*(?:pt|point)\b/i.exec(freeThrowText);
    return valueMatch ? Number(valueMatch[1]) : 1;
  }
  return 0;
}

function scoringPoints(action, homeTeamId, awayTeamId) {
  if (!action || action.shotResult !== "Made") return 0;
  const teamId = Number(action.teamId);
  const delta = teamId === Number(homeTeamId)
    ? action.__scoreDeltaHome
    : teamId === Number(awayTeamId)
      ? action.__scoreDeltaAway
      : null;
  const expected = fallbackScoringPoints(action);
  // Corrected and finalbox events can reset or jump the cumulative score.
  // A single made shot cannot score more than its recorded shot value.
  const maximum = action.actionType === "freethrow" ? 2 : expected;
  return Number.isFinite(delta) && delta > 0 && delta <= maximum ? delta : expected;
}

function isSummerLeagueGameId(gameId) {
  return /^1(?:3|4|5|6)\d{8}$/.test(String(gameId || "").trim());
}

function regulationPeriodLengthSeconds(gameId) {
  return isSummerLeagueGameId(gameId) ? 10 * 60 : 12 * 60;
}

function periodLengthSeconds(period, gameId = null) {
  return period <= 4 ? regulationPeriodLengthSeconds(gameId) : 5 * 60;
}

function normalizeStintClockSeconds(clock, period, gameId = null) {
  return Math.min(parseClock(clock), periodLengthSeconds(period, gameId));
}

export function segmentPeriods(segment) {
  switch (segment) {
    case "q1":
      return (p) => p === 1;
    case "q2":
      return (p) => p === 2;
    case "q3":
      return (p) => p === 3;
    case "q4":
      return (p) => p === 4;
    case "q1-q3":
      return (p) => p >= 1 && p <= 3;
    case "first-half":
      return (p) => p === 1 || p === 2;
    case "second-half":
      return (p) => p === 3 || p === 4;
    default:
      return () => true;
  }
}

export function filterActions(actions, segment) {
  const predicate = segmentPeriods(segment);
  return actions.filter((action) => predicate(action.period));
}

function ensurePlayer(map, playerId, base) {
  if (!map.has(playerId)) {
    map.set(playerId, {
      personId: playerId,
      firstName: base?.firstName || "",
      familyName: base?.familyName || "",
      jerseyNum: base?.jerseyNum || "",
      position: base?.position || "",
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
    });
  }
  return map.get(playerId);
}

function addSeconds(player, seconds) {
  player.minutes += seconds;
}

function addPlusMinus(player, value) {
  player.plusMinusPoints += value;
}

function addRebound(player, isOffensive) {
  player.reboundsTotal += 1;
  if (isOffensive) player.reboundsOffensive += 1;
}

// PBP does not always publish a shot clock. Prefer it when supplied; otherwise
// reconstruct from game-clock time, changes of possession, and 14-second resets.
// Unknown opening clock time is left unclassified rather than called fast break.
function aggregateEarlyClockStats(actions, homeId, awayId, pointsForAction, gameId, onOutcome) {
  const totals = Object.fromEntries([homeId, awayId].map((id) => [id, {
    transitionPoints: 0, transitionPossessions: 0, transitionTurnovers: 0,
  }]));
  const validTeam = (value) => value != null && totals[value] ? String(value) : null;
  const opponent = (team) => String(team) === String(homeId) ? String(awayId) : String(homeId);
  let period = null;
  let state = null;
  let pending = null;
  let periodStart = null;
  for (const action of actions) {
    const clock = parseClockValue(action.clock);
    if (action.period !== period) {
      period = action.period;
      state = null;
      pending = null;
      periodStart = null;
    }
    if (action.actionType === "period" && action.subType === "start") {
      periodStart = periodLengthSeconds(Number(period), gameId);
    }
    const team = validTeam(action.possession) || (["2pt", "3pt", "turnover", "freethrow"].includes(action.actionType)
      ? validTeam(action.teamId) : null);
    if (team && team !== state?.team) {
      state = {
        team, start: pending?.team === team ? pending.clock : periodStart ?? clock,
        remaining: 24, counted: false, freeThrowEarly: null,
        known: pending?.team === team || periodStart != null
          || ["rebound", "steal", "jumpball"].includes(action.actionType),
      };
      pending = null;
      periodStart = null;
    }
    if (!state) continue;
    const actor = validTeam(action.teamId);
    const type = action.actionType;
    const text = `${action.subType || ""} ${action.description || ""}`.toLowerCase();
    const technical = /technical|defensive.?3.?second/.test(text);
    let shotClock = action.shotClock;
    shotClock = shotClock == null || shotClock === "" ? null
      : typeof shotClock === "number" || /^\d+(?:\.\d+)?$/.test(shotClock)
        ? Number(shotClock) : parseClockValue(shotClock);
    if (!(shotClock >= 0 && shotClock <= 24)) shotClock = null;
    const remaining = shotClock ?? (state.known && state.start != null && clock != null
      ? Math.max(0, state.remaining - (state.start - clock)) : null);
    const early = remaining != null && remaining >= 16 && remaining <= 24;
    if (shotClock != null) {
      state.remaining = shotClock;
      state.start = clock;
      state.known = true;
    }
    const credit = (eligible, points = 0, turnover = false) => {
      if (!eligible) return;
      onOutcome?.({ teamId: state.team, action, points, turnover });
      const stats = totals[state.team];
      if (!state.counted) stats.transitionPossessions += 1;
      state.counted = true;
      stats.transitionPoints += points;
      if (turnover) stats.transitionTurnovers += 1;
    };
    if ((type === "2pt" || type === "3pt") && actor === state.team) {
      credit(early, pointsForAction(action));
      state.freeThrowEarly = early;
      if (action.shotResult === "Made") pending = { team: opponent(actor), clock };
    } else if (type === "turnover" && actor === state.team) {
      credit(early, 0, true);
      pending = { team: opponent(actor), clock };
    } else if (type === "freethrow" && actor === state.team && !technical) {
      // Preserve the clock classification of the shot/foul for the whole trip.
      state.freeThrowEarly ??= early;
      credit(state.freeThrowEarly, pointsForAction(action));
      if (/([123]) of \1/.test(text) && action.shotResult === "Made") {
        pending = { team: opponent(actor), clock };
      }
    } else if (type === "foul" && actor !== state.team && !technical) {
      state.freeThrowEarly = early;
      if (!/shooting/.test(text)) {
        state.remaining = Math.max(14, remaining ?? 14);
        state.start = clock;
      }
    }
    if (type === "rebound" && actor === state.team) {
      if (action.subType === "offensive") {
        state.remaining = 14;
        state.start = clock;
        state.known = true;
      } else if (action.subType === "defensive") {
        state.remaining = 24;
        state.start = clock;
        state.known = true;
      }
      state.freeThrowEarly = null;
      pending = null;
    }
    if (type === "period" && action.subType === "end") {
      state = null;
      pending = null;
    }
  }
  return totals;
}

export function aggregateSegmentStats({
  gameId = null,
  actions,
  segment,
  minutesData,
  homeTeam,
  awayTeam,
  basePlayers,
  currentPeriod,
  currentClock,
  isLive,
  onStatEvent,
}) {
  const predicate = segmentPeriods(segment);
  const livePeriod = isLive ? Number(currentPeriod) || null : null;
  const liveClockSec = isLive ? parseClockValue(currentClock) : null;
  const actionsWithScoreDeltas = withScoreDeltas(actions);
  const segmentSeconds =
    minutesData?.periods?.reduce((sum, period) => {
      if (!predicate(period.period)) return sum;
      const stints = period.stints || [];
      return (
        sum +
        stints.reduce(
          (stintSum, stint) => stintSum + (
            normalizeStintClockSeconds(stint.startClock, period.period, gameId)
            - normalizeStintClockSeconds(stint.endClock, period.period, gameId)
          ),
          0
        )
      );
    }, 0) ?? null;
  const orderedActions = actionsWithScoreDeltas.filter((action) => predicate(action.period));
  const segmentActions = orderedActions;
  const actionByNumber = new Map(segmentActions.map((action) => [action.actionNumber, action]));
  const actionsByPeriod = new Map();
  orderedActions.forEach((action) => {
    const period = Number(action.period);
    if (!period) return;
    if (!actionsByPeriod.has(period)) actionsByPeriod.set(period, []);
    actionsByPeriod.get(period).push(action);
  });

  const playerMap = new Map();
  const baseMap = new Map();
  basePlayers.forEach((player) => baseMap.set(player.personId, player));
  const foulActionKey = (action) => `${action.actionNumber ?? action.orderNumber ?? ""}:${action.period || ""}:${action.clock || ""}`;
  const countableTechnicalFouls = new Set();
  const foulsByPlayer = new Map();
  actionsWithScoreDeltas.forEach((action) => {
    if (action.actionType !== "foul" || !action.personId) return;
    const playerFouls = foulsByPlayer.get(action.personId) || { nonTechnical: 0, technicals: [] };
    if (String(action.subType || "").toLowerCase().includes("technical")) playerFouls.technicals.push(action);
    else playerFouls.nonTechnical += 1;
    foulsByPlayer.set(action.personId, playerFouls);
  });
  foulsByPlayer.forEach((playerFouls, personId) => {
    const officialTotal = Number(baseMap.get(personId)?.foulsPersonal);
    if (!Number.isFinite(officialTotal)) return;
    const technicalsThatCount = Math.max(0, officialTotal - playerFouls.nonTechnical);
    playerFouls.technicals.slice(0, technicalsThatCount)
      .forEach((action) => countableTechnicalFouls.add(foulActionKey(action)));
  });
  const creditedBlocks = new Set();

  const blockKey = (playerId, period, clock) =>
    `${playerId}:${period || "na"}:${clock || "na"}`;

  const creditBlock = (playerId, teamId, key) => {
    if (!playerId || !teamId) return;
    if (key && creditedBlocks.has(key)) return;
    if (key) creditedBlocks.add(key);
    const blocker = ensurePlayer(playerMap, playerId, baseMap.get(playerId));
    blocker.blocks += 1;
    if (teamTotals[teamId]) teamTotals[teamId].blocks += 1;
  };


  const emit = (teamId, stat, action, points = 0) => onStatEvent?.({ teamId, stat, action, points });
  const teamTotals = {
    [awayTeam.teamId]: {
      points: 0,
      reboundsTotal: 0,
      reboundsOffensive: 0,
      assists: 0,
      blocks: 0,
      steals: 0,
      turnovers: 0,
      foulsPersonal: 0,
      transitionPoints: 0,
      transitionTurnovers: 0,
      transitionPossessions: 0,
      secondChancePoints: 0,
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
      drivingFGMade: 0,
      drivingFGAttempted: 0,
      cuttingFGMade: 0,
      cuttingFGAttempted: 0,
      catchAndShoot3FGMade: 0,
      catchAndShoot3FGAttempted: 0,
      secondChance3FGMade: 0,
      secondChance3FGAttempted: 0,
      pointsOffTurnovers: 0,
      paintPoints: 0,
    },
    [homeTeam.teamId]: {
      points: 0,
      reboundsTotal: 0,
      reboundsOffensive: 0,
      assists: 0,
      blocks: 0,
      steals: 0,
      turnovers: 0,
      foulsPersonal: 0,
      transitionPoints: 0,
      transitionTurnovers: 0,
      transitionPossessions: 0,
      secondChancePoints: 0,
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
      drivingFGMade: 0,
      drivingFGAttempted: 0,
      cuttingFGMade: 0,
      cuttingFGAttempted: 0,
      catchAndShoot3FGMade: 0,
      catchAndShoot3FGAttempted: 0,
      secondChance3FGMade: 0,
      secondChance3FGAttempted: 0,
      pointsOffTurnovers: 0,
      paintPoints: 0,
    },
  };

  if (segment !== "all" && segmentSeconds === 0 && segmentActions.length === 0) {
    return {
      playerMap,
      teamTotals,
    };
  }

  const lastMissedShotByTeam = new Map();

  let currentPossession = null;
  let possessionTeam = null;
  let orebInPossession = false;

  const sameTeam = (a, b) => Number(a) === Number(b);
  const isStoppage = (action) =>
    action.actionType === "timeout" ||
    action.actionType === "foul" ||
    action.actionType === "freethrow" ||
    action.actionType === "substitution" ||
    action.actionType === "violation";

  orderedActions.forEach((action) => {
    if (action.possession != null) {
      const nextPossession = Number(action.possession);
      if (Number.isFinite(nextPossession) && nextPossession !== currentPossession) {
        currentPossession = nextPossession;
        possessionTeam = nextPossession;
        orebInPossession = false;
      }
    }


    const teamId = action.teamId;
    const isHome = teamId === homeTeam.teamId;
    const isAway = teamId === awayTeam.teamId;

    const teamStats = teamTotals[teamId];

    if (orebInPossession && isStoppage(action)) {
      orebInPossession = false;
    }

    if (action.actionType === "2pt" || action.actionType === "3pt") {
      const description = `${action.description || ""} ${action.descriptor || ""}`.toLowerCase();
      const drivingKeywords = ["driving layup", "driving dunk", "driving float", "driving hook"];
      const shotDistance = Number(action.shotDistance || 0);
      const isDriving =
        action.actionType === "2pt" &&
        shotDistance <= 7 &&
        drivingKeywords.some((keyword) => description.includes(keyword));
      const isCutting = description.includes("cutting");
      const isPullup = /pull.?up/.test(description);
      const isStepBack = /step.?back/.test(description);
      const isCatchAndShoot3 = action.actionType === "3pt" && !isPullup && !isStepBack;

      const qualifiers = action.qualifiers || [];
      const isSecondChance = qualifiers.includes("2ndchance") || qualifiers.includes("secondchance");
      const isFromTurnover = qualifiers.includes("fromturnover");


      if (teamStats) {
        teamStats.fieldGoalsAttempted += 1;
        const shotType = classifyShot(action);
        if (shotType === "three") teamStats.threePointersAttempted += 1;
        if (shotType === "rim") teamStats.rimFieldGoalsAttempted += 1;
        if (shotType === "mid") teamStats.midFieldGoalsAttempted += 1;
        if (isDriving) { teamStats.drivingFGAttempted += 1; emit(teamId, "driving", action); }
        if (isCutting) { teamStats.cuttingFGAttempted += 1; emit(teamId, "cutting", action); }
        if (isCatchAndShoot3) { teamStats.catchAndShoot3FGAttempted += 1; emit(teamId, "catchShoot", action); }
        if (
          action.actionType === "3pt" &&
          orebInPossession &&
          sameTeam(teamId, possessionTeam)
        ) {
          teamStats.secondChance3FGAttempted += 1;
          emit(teamId, "dynamite", action);
        }
      }
      if (action.shotResult === "Made") {
        const points = scoringPoints(action, homeTeam.teamId, awayTeam.teamId);
        if (teamStats) {
          teamStats.points += points;
          if (isSecondChance) { teamStats.secondChancePoints += points; emit(teamId, "secondChancePoints", action, points); }
          teamStats.fieldGoalsMade += 1;
          if (action.actionType === "3pt") teamStats.threePointersMade += 1;
          if (classifyShot(action) === "rim") teamStats.rimFieldGoalsMade += 1;
          if (classifyShot(action) === "mid") teamStats.midFieldGoalsMade += 1;
          if (isDriving) teamStats.drivingFGMade += 1;
          if (isCutting) teamStats.cuttingFGMade += 1;
          if (isCatchAndShoot3) teamStats.catchAndShoot3FGMade += 1;
          if (qualifiers.includes("fromturnover")) { teamStats.pointsOffTurnovers += points; emit(teamId, "pointsOffTurnovers", action, points); }
          if (qualifiers.includes("pointsinthepaint")) { teamStats.paintPoints += points; emit(teamId, "paintPoints", action, points); }
          if (
            action.actionType === "3pt" &&
            orebInPossession &&
            sameTeam(teamId, possessionTeam)
          ) {
            teamStats.secondChance3FGMade += 1;
          }
        }
      } else if (teamId) {
        lastMissedShotByTeam.set(teamId, action);
      }

      if (action.personId) {
        const player = ensurePlayer(playerMap, action.personId, baseMap.get(action.personId));
        player.fieldGoalsAttempted += 1;
        const shotType = classifyShot(action);
        if (shotType === "three") player.threePointersAttempted += 1;
        if (shotType === "rim") player.rimFieldGoalsAttempted += 1;
        if (shotType === "mid") player.midFieldGoalsAttempted += 1;
        if (action.shotResult === "Made") {
          const points = scoringPoints(action, homeTeam.teamId, awayTeam.teamId);
          player.points += points;
          player.fieldGoalsMade += 1;
          if (shotType === "three") player.threePointersMade += 1;
          if (shotType === "rim") player.rimFieldGoalsMade += 1;
          if (shotType === "mid") player.midFieldGoalsMade += 1;
        }
      }

      if (action.assistPersonId) {
        const assister = ensurePlayer(playerMap, action.assistPersonId, baseMap.get(action.assistPersonId));
        assister.assists += 1;
        if (teamStats) teamStats.assists += 1;
      }

      if (action.blockPersonId) {
        const blockTeamId = isHome ? awayTeam.teamId : isAway ? homeTeam.teamId : null;
        const key = blockKey(action.blockPersonId, action.period, action.clock);
        creditBlock(action.blockPersonId, blockTeamId, key);
      }
    }

    if (action.actionType === "freethrow") {
      const qualifiers = action.qualifiers || [];
      if (teamStats) teamStats.freeThrowsAttempted += 1;
      if (action.personId) {
        const player = ensurePlayer(playerMap, action.personId, baseMap.get(action.personId));
        player.freeThrowsAttempted += 1;
        if (action.shotResult === "Made") {
          const points = scoringPoints(action, homeTeam.teamId, awayTeam.teamId);
          player.freeThrowsMade += 1;
          player.points += points;
        }
      }
      if (action.shotResult === "Made" && teamStats) {
        const points = scoringPoints(action, homeTeam.teamId, awayTeam.teamId);
        teamStats.freeThrowsMade += 1;
        teamStats.points += points;
        if (qualifiers.includes("2ndchance") || qualifiers.includes("secondchance")) { teamStats.secondChancePoints += points; emit(teamId, "secondChancePoints", action, points); }
        if (qualifiers.includes("fromturnover")) { teamStats.pointsOffTurnovers += points; emit(teamId, "pointsOffTurnovers", action, points); }
      }
    }

    if (action.actionType === "rebound") {
      const isOffensive = action.subType === "offensive";
      // Team/dead-ball rebound bookkeeping rows do not count toward standard
      // box-score REB/OREB totals.
      if (teamStats && action.personId) {
        teamStats.reboundsTotal += 1;
        if (isOffensive) teamStats.reboundsOffensive += 1;
      }
      if (action.personId) {
        const player = ensurePlayer(playerMap, action.personId, baseMap.get(action.personId));
        addRebound(player, isOffensive);
      }

      if (isOffensive) {
        if (sameTeam(teamId, possessionTeam)) {
          if (action.personId) {
            orebInPossession = true;
          } else {
            orebInPossession = false;
          }
        }
        const shot = action.shotActionNumber ? actionByNumber.get(action.shotActionNumber) : null;
        const lastMiss = lastMissedShotByTeam.get(teamId);
        const isThreePointMiss =
          shot?.actionType === "3pt" || lastMiss?.actionType === "3pt";
        if (isThreePointMiss && teamStats) {
          teamStats.threePointOReb = (teamStats.threePointOReb || 0) + 1;
        }
        if (teamId) lastMissedShotByTeam.delete(teamId);
      } else {
        const opponentId = isHome ? awayTeam.teamId : isAway ? homeTeam.teamId : null;
        if (opponentId) lastMissedShotByTeam.delete(opponentId);
      }
    }

    if (action.actionType === "steal" && action.personId) {
      const player = ensurePlayer(playerMap, action.personId, baseMap.get(action.personId));
      player.steals += 1;
      if (teamStats) { teamStats.steals += 1; emit(teamId, "forcedTurnovers", action); }
    }

    if (action.actionType === "block" && action.personId) {
      const key = blockKey(action.personId, action.period, action.clock);
      creditBlock(action.personId, action.teamId, key);
    }

    if (action.actionType === "turnover" && action.personId) {
      const player = ensurePlayer(playerMap, action.personId, baseMap.get(action.personId));
      player.turnovers += 1;
      if (teamStats) {
        teamStats.turnovers += 1;
      }
    }

    if (action.actionType === "foul" && action.personId) {
      const isTechnical = String(action.subType || "").toLowerCase().includes("technical");
      // Some player technicals count toward the NBA PF column and others do
      // not. Reconcile them against the official player total, while bonus
      // and team-foul logic remains separate in gameRules.js.
      if (!isTechnical || countableTechnicalFouls.has(foulActionKey(action))) {
        const player = ensurePlayer(playerMap, action.personId, baseMap.get(action.personId));
        player.foulsPersonal += 1;
        if (teamStats) teamStats.foulsPersonal += 1;
      }
    }

    if (action.actionType === "foul" && action.subType === "offensive") {
      const opponentId = isHome ? awayTeam.teamId : isAway ? homeTeam.teamId : null;
      if (opponentId && teamTotals[opponentId]) {
        emit(opponentId, "offFouls", action);
        emit(opponentId, "forcedTurnovers", action);
        teamTotals[opponentId].offensiveFoulsDrawn = (teamTotals[opponentId].offensiveFoulsDrawn || 0) + 1;
        if (/\bcharg(?:e|ing)\b/i.test(String(action.description || ""))) {
          teamTotals[opponentId].chargesDrawn = (teamTotals[opponentId].chargesDrawn || 0) + 1;
        }
      }
    }
  });

  const earlyClock = aggregateEarlyClockStats(orderedActions, homeTeam.teamId, awayTeam.teamId,
    (action) => scoringPoints(action, homeTeam.teamId, awayTeam.teamId), gameId,
    onStatEvent ? ({ teamId, action, points, turnover }) => {
      if (points > 0) emit(teamId, "transitionPoints", action, points);
      if (turnover) emit(teamId, "transitionTurnovers", action);
    } : undefined);
  Object.entries(earlyClock).forEach(([teamId, stats]) => Object.assign(teamTotals[teamId], stats));

  const startersByPeriod = new Map();
  if (minutesData?.periods) {
    minutesData.periods.forEach((period) => {
      const stints = period.stints || [];
      if (!stints.length) return;
      const firstStint = [...stints].sort(
        (a, b) => (
          normalizeStintClockSeconds(b.startClock, period.period, gameId)
          - normalizeStintClockSeconds(a.startClock, period.period, gameId)
        )
      )[0];
      if (!firstStint) return;
      startersByPeriod.set(period.period, {
        home: firstStint.playersHome || [],
        away: firstStint.playersAway || [],
      });
    });
  }

  const addLineupStats = ({
    lineup,
    duration,
    pointsFor,
    pointsAgainst,
    possessionsFor,
    possessionsAgainst,
    plusMinus,
  }) => {
    lineup.forEach((personId) => {
      const entry = ensurePlayer(playerMap, personId, baseMap.get(personId));
      addSeconds(entry, duration);
      addPlusMinus(entry, plusMinus);
      entry.pointsFor += pointsFor;
      entry.pointsAgainst += pointsAgainst;
      entry.possessionsFor += possessionsFor;
      entry.possessionsAgainst += possessionsAgainst;
    });
  };

  if (actionsByPeriod.size && startersByPeriod.size) {
    actionsByPeriod.forEach((periodActions, period) => {
      if (!predicate(period)) return;
      const starters = startersByPeriod.get(period);
      if (!starters?.home?.length || !starters?.away?.length) return;

      const homeLineup = new Set(starters.home.map((player) => player.personId));
      const awayLineup = new Set(starters.away.map((player) => player.personId));
      let currentStartSec = periodLengthSeconds(period, gameId);
      let stintPointsHome = 0;
      let stintPointsAway = 0;
      let stintPossHome = 0;
      let stintPossAway = 0;
      let lastPossession = null;
      let inSubBlock = false;

      const finalizeStint = (endSec) => {
        const duration = Math.max(0, currentStartSec - endSec);
        if (
          duration === 0 &&
          stintPointsHome === 0 &&
          stintPointsAway === 0 &&
          stintPossHome === 0 &&
          stintPossAway === 0
        ) {
          currentStartSec = endSec;
          return;
        }
        const homePlusMinus = stintPointsHome - stintPointsAway;
        addLineupStats({
          lineup: homeLineup,
          duration,
          pointsFor: stintPointsHome,
          pointsAgainst: stintPointsAway,
          possessionsFor: stintPossHome,
          possessionsAgainst: stintPossAway,
          plusMinus: homePlusMinus,
        });
        addLineupStats({
          lineup: awayLineup,
          duration,
          pointsFor: stintPointsAway,
          pointsAgainst: stintPointsHome,
          possessionsFor: stintPossAway,
          possessionsAgainst: stintPossHome,
          plusMinus: -homePlusMinus,
        });
        currentStartSec = endSec;
        stintPointsHome = 0;
        stintPointsAway = 0;
        stintPossHome = 0;
        stintPossAway = 0;
      };

      periodActions.forEach((action) => {
        const actionSec = action.clock ? parseClockValue(action.clock) : null;
        if (action.actionType === "substitution") {
          if (actionSec != null && !inSubBlock) {
            finalizeStint(actionSec);
          }
          inSubBlock = true;
          const target =
            action.teamId === homeTeam.teamId
              ? homeLineup
              : action.teamId === awayTeam.teamId
                ? awayLineup
                : null;
          if (target && action.personId) {
            if (action.subType === "out") target.delete(action.personId);
            if (action.subType === "in") target.add(action.personId);
          }
          if (action.possession != null && action.possession !== lastPossession) {
            if (Number(action.possession) === Number(homeTeam.teamId)) stintPossHome += 1;
            if (Number(action.possession) === Number(awayTeam.teamId)) stintPossAway += 1;
            lastPossession = action.possession;
          }
          return;
        }

        if (inSubBlock) inSubBlock = false;

        const points = scoringPoints(action, homeTeam.teamId, awayTeam.teamId);
        if (points > 0) {
          if (action.teamId === homeTeam.teamId) stintPointsHome += points;
          if (action.teamId === awayTeam.teamId) stintPointsAway += points;
        }

        if (action.possession != null && action.possession !== lastPossession) {
          if (Number(action.possession) === Number(homeTeam.teamId)) stintPossHome += 1;
          if (Number(action.possession) === Number(awayTeam.teamId)) stintPossAway += 1;
          lastPossession = action.possession;
        }
      });

      const endSec =
        livePeriod === period && liveClockSec != null
          ? Math.min(liveClockSec, currentStartSec)
          : 0;
      finalizeStint(endSec);
    });
  }

  Object.values(teamTotals).forEach((team) => {
    team.threePointOReb = team.threePointOReb || 0;
    team.offensiveFoulsDrawn = team.offensiveFoulsDrawn || 0;
    team.secondChance3FGMade = team.secondChance3FGMade || 0;
    team.secondChance3FGAttempted = team.secondChance3FGAttempted || 0;
  });

  return {
    playerMap,
    teamTotals,
  };
}

export function computeKills(actions, segment, homeTeamId, awayTeamId) {
  const predicate = segmentPeriods(segment);
  const homeId = String(homeTeamId ?? "").trim();
  const awayId = String(awayTeamId ?? "").trim();
  const segmentActions = orderActions(actions.filter((action) => predicate(action.period)));

  const streaks = {
    [homeId]: 0,
    [awayId]: 0,
  };
  const kills = {
    [homeId]: 0,
    [awayId]: 0,
  };

  let currentPossession = null;
  let possessionScored = false;
  let possessionTeam = null;
  let possessionHasOutcome = false;
  let possessionPeriod = 0;

  const finishPossession = () => {
    if (!possessionTeam || !possessionHasOutcome) return;
    if (!possessionScored) {
      streaks[possessionTeam] += 1;
      if (streaks[possessionTeam] % 3 === 0) {
        const opponent = possessionTeam === homeId ? awayId : homeId;
        if (opponent) kills[opponent] += 1;
      }
    } else {
      streaks[possessionTeam] = 0;
    }
  };

  segmentActions.forEach((action) => {
    const actionPeriod = Number(action?.period || 0);
    if (possessionTeam && actionPeriod && possessionPeriod && actionPeriod !== possessionPeriod) {
      finishPossession();
      currentPossession = null;
      possessionTeam = null;
      possessionScored = false;
      possessionHasOutcome = false;
    }

    const nextPossession = String(action?.possession ?? "").trim();
    if (nextPossession && nextPossession !== "0" && nextPossession !== currentPossession) {
      finishPossession();
      currentPossession = nextPossession;
      possessionTeam = nextPossession;
      possessionScored = false;
      possessionHasOutcome = false;
    }

    if (!possessionTeam) return;
    possessionPeriod = actionPeriod || possessionPeriod;
    const actionTeam = String(action?.teamId ?? "").trim();

    if (actionTeam === possessionTeam && (action.actionType === "2pt" || action.actionType === "3pt")) {
      possessionHasOutcome = true;
      if (action.shotResult === "Made") possessionScored = true;
    }

    if (actionTeam === possessionTeam && action.actionType === "freethrow") {
      possessionHasOutcome = true;
      if (action.shotResult === "Made") possessionScored = true;
    }

    if (actionTeam === possessionTeam && action.actionType === "turnover") possessionHasOutcome = true;
    const isTurnoverHeave = action.actionType === "heave"
      && (Array.isArray(action.qualifiers) ? action.qualifiers : [])
        .some((qualifier) => String(qualifier || "").toLowerCase() === "fromturnover");
    if (actionTeam === possessionTeam && isTurnoverHeave) possessionHasOutcome = true;
  });

  finishPossession();

  return {
    homeKills: kills[homeId] || 0,
    awayKills: kills[awayId] || 0,
  };
}

export function countPossessionsByTeam(actions, segment, homeTeamId, awayTeamId) {
  const predicate = segmentPeriods(segment);
  const homeId = Number(homeTeamId);
  const awayId = Number(awayTeamId);
  const segmentActions = orderActions(actions.filter((action) => predicate(action.period)));

  let currentPossession = null;
  let homePossessions = 0;
  let awayPossessions = 0;
  let currentPeriod = null;

  segmentActions.forEach((action) => {
    if (action.period !== currentPeriod) {
      currentPossession = null;
      currentPeriod = action.period;
    }
    if (action.possession == null) return;
    const possessionTeam = Number(action.possession);
    if (possessionTeam !== homeId && possessionTeam !== awayId) return;
    if (possessionTeam === currentPossession) return;
    currentPossession = possessionTeam;
    if (possessionTeam === homeId) homePossessions += 1;
    if (possessionTeam === awayId) awayPossessions += 1;
  });

  return { homePossessions, awayPossessions };
}

// One-game live trial: reproduce the previous feed's completed-outcome counts.
// This remains an estimate, especially for the currently incomplete possession.
export function countOutcomePossessionsByTeam(actions, segment, homeTeamId, awayTeamId) {
  const predicate = segmentPeriods(segment);
  const homeId = Number(homeTeamId), awayId = Number(awayTeamId);
  let current = null;
  const result = { homePossessions: 0, awayPossessions: 0 };
  const finish = () => {
    if (!current?.hasOutcome) return;
    if (current.team === homeId) result.homePossessions += 1;
    if (current.team === awayId) result.awayPossessions += 1;
  };
  for (const action of orderActions(actions.filter((entry) => predicate(entry.period)))) {
    const team = Number(action.possession);
    if (team !== homeId && team !== awayId) continue;
    if (!current || current.team !== team || current.period !== action.period) {
      finish();
      current = { team, period: action.period, hasOutcome: false };
    }
    const type = String(action.actionType || "").toLowerCase();
    if (Number(action.teamId) === team && ["2pt", "3pt", "freethrow", "turnover"].includes(type)) {
      current.hasOutcome = true;
    }
  }
  finish();
  return result;
}
