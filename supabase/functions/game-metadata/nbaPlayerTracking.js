const count = value => typeof value === "number" && Number.isInteger(value) && value >= 0;
const zeroMinutes = value => /^(?:0+:)*0+(?:\.0+)?$/.test(String(value || "0"))
  || /^PT(?:0+H)?(?:0+M)?(?:0+(?:\.0+)?S)?$/.test(String(value));
const playerId = value => /^\d+$/.test(String(value ?? "")) && Number(value) > 0 ? String(value) : "";

// Optional postgame enrichment. An absent/partial tracking feed must never turn
// unavailable HA into zero or prevent the traditional box score from loading.
export async function fetchNbaSecondaryAssists(game, fetcher = fetch) {
  if (!/^00\d{8}$/.test(game?.gameId || "") || Number(game.gameStatus) !== 3 || game.segmentDataQuality) return null;
  try {
    const url = new URL("https://stats.nba.com/stats/boxscoreplayertrackv3");
    url.searchParams.set("GameID", game.gameId);
    const response = await fetcher(url, {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0", Referer: "https://www.nba.com/",
        Origin: "https://www.nba.com", "x-nba-stats-origin": "stats", "x-nba-stats-token": "true" },
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const box = (await response.json())?.boxScorePlayerTrack;
    if (String(box?.gameId) !== game.gameId) return null;
    const result = {};
    for (const side of ["home", "away"]) {
      const team = box[`${side}Team`];
      const official = game.boxScore?.[side];
      const teamId = String(game[`${side}Team`]?.teamId);
      if (!playerId(teamId) || String(box[`${side}TeamId`]) !== teamId
          || String(team?.teamId) !== teamId || String(official?.teamId) !== teamId) continue;
      const fields = ["secondaryAssists", "assists", "passes"];
      if (!fields.every(field => count(team.statistics?.[field])) || team.statistics.passes <= 0
          || team.statistics.assists !== official.totals?.assists || !Array.isArray(team.players)) continue;
      const basePlayers = new Map((official.players || []).map(p => [playerId(p.personId), p]));
      const values = {};
      const sums = { secondaryAssists: 0, assists: 0, passes: 0 };
      let valid = team.players.length > 0;
      for (const player of team.players) {
        const id = playerId(player.personId);
        const base = basePlayers.get(id);
        const stats = player.statistics;
        if (!id || Object.hasOwn(values, id) || !base || !fields.every(field => count(stats?.[field]))) { valid = false; break; }
        values[id] = stats.secondaryAssists;
        for (const field of fields) sums[field] += stats[field];
      }
      // Include every official participant; a missing DNP with zero minutes is
      // harmless, but a player with minutes cannot silently disappear.
      const complete = [...basePlayers].every(([id, player]) => Object.hasOwn(values, id)
        || (zeroMinutes(player.minutes) && player.assists === 0));
      if (valid && complete && fields.every(field => sums[field] === team.statistics[field])) result[side] = values;
    }
    return Object.keys(result).length ? result : null;
  } catch { return null; }
}

export function applyNbaSecondaryAssists(game, tracking) {
  if (!tracking) return game;
  const boxScore = { ...game.boxScore };
  for (const side of ["home", "away"]) {
    if (!tracking[side] || !boxScore[side]) continue;
    boxScore[side] = { ...boxScore[side], players: boxScore[side].players.map(player => {
      const value = tracking[side][String(player.personId)];
      return count(value) ? { ...player, secondaryAssists: value } : player;
    }) };
  }
  return { ...game, boxScore };
}
