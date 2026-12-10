// Retain known games when a feed temporarily omits them. Published assignments
// and dates replace placeholders with the same ID; verified live results survive
// a pregame-only fixture response for the same matchup.
export function mergeSeasonSchedules(previous = [], incoming = []) {
  const games = new Map(previous.map(game => [String(game.gameId), game]));
  for (const game of incoming) {
    const id = String(game.gameId || "");
    if (!id) continue;
    const old = games.get(id);
    const sameTeams = old && ["homeTeam", "awayTeam"].every(side => String(old[side]?.teamId) === String(game[side]?.teamId));
    const preserveResult = sameTeams && Number(old.gameStatus) >= 2 && Number(game.gameStatus) < Number(old.gameStatus);
    games.set(id, preserveResult ? { ...game, ...old, gameDate: game.gameDate || old.gameDate, gameTimeUTC: game.gameTimeUTC || old.gameTimeUTC } : { ...old, ...game });
  }
  return [...games.values()].sort((a, b) => String(a.gameDate).localeCompare(String(b.gameDate)) || String(a.gameId).localeCompare(String(b.gameId)));
}

export function createRefreshingScheduleLoader({ load, now = Date.now, ttl = 5 * 60_000 }) {
  const memory = new Map(), pending = new Map();
  return async (key, fallback = []) => {
    const cached = memory.get(key);
    if (cached && cached.expiresAt > now()) return cached.games;
    if (pending.has(key)) return pending.get(key);
    const request = Promise.resolve().then(() => load(key)).then(games => {
      if (!Array.isArray(games) || !games.length) throw new Error("Empty season schedule");
      const merged = mergeSeasonSchedules(cached?.games || fallback, games);
      memory.set(key, { games: merged, expiresAt: now() + ttl });
      return merged;
    }).catch(error => {
      const games = cached?.games || fallback;
      if (!games.length) throw error;
      memory.set(key, { games, expiresAt: now() + 30_000 });
      return games;
    }).finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
}
