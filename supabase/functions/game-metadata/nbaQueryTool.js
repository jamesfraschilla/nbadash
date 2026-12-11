const MEASURES = [
  "TWH_SHOT_CATCH_AND_SHOOT_THREE_FGM",
  "TWH_SHOT_CATCH_AND_SHOOT_THREE_FGA",
  "TWH_DRIVE",
];

async function fetchQueryToolGame(game, apiKey, endpoint, measures, fetcher) {
  if (!apiKey || !/^00\d{8}$/.test(game?.gameId || "") || Number(game.gameStatus) !== 3
      || !["Regular Season", "Playoffs"].includes(game.seasonType) || !/^\d{4}-\d{2}$/.test(game.seasonYear || "")) return null;

  const url = new URL(`https://api.nba.com/v0/api/querytool/game/${endpoint}`);
  url.search = new URLSearchParams({
    LeagueId: "00",
    SeasonYear: game.seasonYear,
    SeasonType: game.seasonType,
    Grouping: "None",
    GameId: game.gameId,
    Measures: measures.join(","),
    ...(endpoint === "player" ? { TeamGrouping: "Y" } : {}),
  }).toString();

  try {
    const response = await fetcher(url, {
      headers: { "X-NBA-Api-Key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(3000),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export async function fetchNbaGameTracking(game, apiKey, fetcher = fetch) {
  const { teams } = await fetchQueryToolGame(game, apiKey, "team", MEASURES, fetcher) || {};
  if (!Array.isArray(teams) || teams.length !== 2) return null;

  const result = {};
  for (const side of ["home", "away"]) {
    const team = game[`${side}Team`];
    const row = teams.find((item) => item?.gameId === game.gameId
      && team?.teamId != null && String(item.teamId) === String(team.teamId));
    const { SHOT_CATCH_AND_SHOOT_THREE_FGM: made, SHOT_CATCH_AND_SHOOT_THREE_FGA: attempted, DRIVE: drives } = row?.stats || {};
    if (![made, attempted, drives].every((value) => Number.isInteger(value) && value >= 0) || made > attempted) return null;
    result[side] = { catchAndShoot3FGMade: made, catchAndShoot3FGAttempted: attempted, drives };
  }
  // Some uncovered games can have base rows with zero-filled tracking measures.
  return result.home.drives + result.away.drives > 0 ? result : null;
}

const PLAYER_RATING_MEASURES = ["ADV_TM_POSS", "ADV_OPP_POSS", "ADV_OFF_RATING", "ADV_DEF_RATING", "BASE_AST", "TWH_PASS_POTENTIAL_AST"];

export async function addNbaQueryPlayerRatings(game, apiKey, fetcher = fetch) {
  const { players } = await fetchQueryToolGame(game, apiKey, "player", PLAYER_RATING_MEASURES, fetcher) || {};
  if (!Array.isArray(players) || !players.length) return game;

  const boxScore = { ...game.boxScore };
  for (const side of ["home", "away"]) {
    const opponent = side === "home" ? "away" : "home";
    const box = game.boxScore[side];
    const team = game[`${side}Team`];
    const rows = players.filter((row) => row?.gameId === game.gameId
      && String(row.teamId) === String(team.teamId)
      && Number(row.teamScore) === game.boxScore[side].totals.points
      && Number(row.opponentScore) === game.boxScore[opponent].totals.points);
    const byPlayer = new Map(rows.map((row) => [String(row.playerId), row.stats]));
    if (byPlayer.size !== rows.length) continue;
    // Tracking can be zero-filled before coverage arrives. Require evidence of
    // actual passing coverage before accepting even a legitimate player zero.
    const hasPassing = rows.some(row => Number.isInteger(row.stats?.PASS_POTENTIAL_AST) && row.stats.PASS_POTENTIAL_AST > 0);
    boxScore[side] = { ...box, players: box.players.map((player) => {
      const stats = byPlayer.get(String(player.personId));
      if (!stats) return player;
      const { AST: assists, PASS_POTENTIAL_AST: potentialAssists } = stats;
      const passing = hasPassing && [assists, potentialAssists].every(value => Number.isInteger(value) && value >= 0)
        && assists === player.assists && potentialAssists >= assists
        ? { potentialAssists, assistOpportunities: potentialAssists - assists } : {};
      const enriched = { ...player, ...passing };
      const { TM_POSS: offensivePossessions, OPP_POSS: defensivePossessions,
        OFF_RATING: offensiveRating, DEF_RATING: defensiveRating } = stats;
      if (![offensivePossessions, defensivePossessions].every((value) => Number.isInteger(value) && value > 0)
          || ![offensiveRating, defensiveRating].every((value) => Number.isFinite(value) && value >= 0)) return enriched;
      return { ...enriched, offensivePossessions, defensivePossessions, offensiveRating, defensiveRating };
    }) };
  }
  return { ...game, boxScore };
}
