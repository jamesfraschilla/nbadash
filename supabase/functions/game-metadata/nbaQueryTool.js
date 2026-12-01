const MEASURES = [
  "TWH_SHOT_CATCH_AND_SHOOT_THREE_FGM",
  "TWH_SHOT_CATCH_AND_SHOOT_THREE_FGA",
  "TWH_DRIVE",
];

export async function fetchNbaGameTracking(game, apiKey, fetcher = fetch) {
  if (!apiKey || !/^00\d{8}$/.test(game?.gameId || "") || Number(game.gameStatus) !== 3
      || !["Regular Season", "Playoffs"].includes(game.seasonType) || !/^\d{4}-\d{2}$/.test(game.seasonYear || "")) return null;

  const url = new URL("https://api.nba.com/v0/api/querytool/game/team");
  url.search = new URLSearchParams({
    LeagueId: "00",
    SeasonYear: game.seasonYear,
    SeasonType: game.seasonType,
    Grouping: "None",
    GameId: game.gameId,
    Measures: MEASURES.join(","),
  }).toString();

  try {
    const response = await fetcher(url, {
      headers: { "X-NBA-Api-Key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return null;
    const { teams } = await response.json();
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
  } catch {
    return null;
  }
}
