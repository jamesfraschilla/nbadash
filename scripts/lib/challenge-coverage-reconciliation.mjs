import { randomUUID } from "node:crypto";
import { detectCoachChallengeActions } from "../../src/officiatingParser.js";

function seconds(value) {
  const match = /^(?:PT)?(?:(\d+)(?:M|:))?(\d+(?:\.\d+)?)(?:S)?$/.exec(String(value || ""));
  return match ? Number(match[1] || 0) * 60 + Number(match[2]) : NaN;
}

export function sameChallenge(left, right) {
  return left.game_id === right.game_id && left.challenging_team === right.challenging_team
    && Number(left.period) === Number(right.period)
    && Math.abs(seconds(left.game_clock) - seconds(right.game_clock)) <= 2;
}

// Append only. Existing PDF evidence, IDs, adjudications and context tags win.
export function missingChallengeRows(games, existing, assignments = [], makeId = randomUUID) {
  const inserts = [];
  for (const game of games) {
    if (Number(game.gameStatus) !== 3) throw Error(`${game.gameId}: challenge recovery requires a final game`);
    for (const event of detectCoachChallengeActions(game)) {
      const row = {
        season: event.season, season_type: event.seasonType,
        game_id: event.gameId, game_date: event.gameDate.slice(0, 10),
        home_team: event.homeTeam, away_team: event.awayTeam,
        challenging_team: event.challengingTeam, period: event.period, game_clock: event.gameClock,
        challenge_outcome: event.challengeOutcome, source: "play_by_play",
      };
      if (!row.season || !row.challenging_team || !row.home_team || !row.away_team || !/^\d{4}-\d{2}-\d{2}$/.test(row.game_date)
        || ![row.home_team, row.away_team].includes(row.challenging_team)) {
        throw Error(`${game.gameId}: incomplete challenge identity or outcome`);
      }
      if ([...existing, ...inserts].some((saved) => sameChallenge(saved, row))) continue;
      if (!["successful", "unsuccessful"].includes(row.challenge_outcome)) {
        throw Error(`${game.gameId}: incomplete challenge identity or outcome`);
      }
      const chiefs = assignments.filter((a) => a.game_id === row.game_id && String(a.role_key).toLowerCase() === "crewchief" && !a.is_alternate);
      const chief = chiefs.length === 1 ? chiefs[0] : null;
      inserts.push({ ...row, id: makeId(), video_url: null,
        crew_chief_id: chief?.official_id || null, crew_chief_name: chief?.official_name || null,
        matched_action_number: event.matchedActionNumber,
        match_confidence: event.matchConfidence,
        match_reason: "confirmed-pbp-challenge-pending-gamebook-attribution", review_status: "needs_review",
        source_payload: { ...event.sourcePayload, coverageRecovery: {
          source: "nba-api", gameStatus: 3, recoveredAt: new Date().toISOString(),
        } },
      });
    }
  }
  return inserts;
}
