import { formatDateInputInTimeZone } from "./utils.js";

// The bundled season schedule provides fixtures, not authoritative results.
// Share small daily-scoreboard requests across teams and opponent filters.
function createScheduleDateLoader(fetchDate, now, nonFinalTtl = 30_000) {
  const cache = new Map();
  const pending = new Map();
  const loadDate = async (date) => {
    const cached = cache.get(date);
    if (cached && cached.expiresAt > now()) return cached.games;
    if (pending.has(date)) return pending.get(date);
    const request = Promise.resolve().then(() => fetchDate(date)).then((games) => {
      const list = Array.isArray(games) ? games : [];
      const final = list.length > 0 && list.every((game) => Number(game.gameStatus) === 3);
      cache.set(date, { games: list, expiresAt: now() + (final ? 6 * 60 * 60_000 : nonFinalTtl) });
      if (cache.size > 400) cache.delete(cache.keys().next().value);
      return list;
    }).catch(() => {
      // Never convert an unavailable scoreboard into a final or a zero score.
      cache.set(date, { games: [], expiresAt: now() + 30_000 });
      return [];
    }).finally(() => pending.delete(date));
    pending.set(date, request);
    return request;
  };

  return async (dates) => {
    const byDate = new Map();
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(4, dates.length) }, async () => {
      while (index < dates.length) {
        const date = dates[index++];
        byDate.set(date, await loadDate(date));
      }
    }));
    return byDate;
  };
}

export function createUpcomingTeamFixturesLoader(fetchDate, { now = Date.now } = {}) {
  const loadDates = createScheduleDateLoader(fetchDate, now, 5 * 60_000);
  return async (games, teamId) => {
    const today = formatDateInputInTimeZone(new Date(now()), "America/New_York");
    const firstDay = Date.parse(today);
    const existingIds = new Set(games.map(({ gameId }) => String(gameId)));
    const bookedDates = new Set(games.map(({ gameDate }) => gameDate));
    // The daily scoreboard can publish new fixtures before the season schedule.
    const gaps = Array.from({ length: 8 }, (_, index) => new Date(firstDay + index * 86_400_000).toISOString().slice(0, 10))
      .filter((date) => !bookedDates.has(date));
    const byDate = await loadDates(gaps);
    const additions = [];
    for (const [date, scoreboard] of byDate) {
      for (const game of scoreboard) {
        const id = String(game?.gameId || "");
        const home = String(game?.homeTeam?.teamId || "");
        const away = String(game?.awayTeam?.teamId || "");
        if (!id || existingIds.has(id) || game.gameDate !== date || !home || !away || home === away
          || (home !== teamId && away !== teamId)) continue;
        existingIds.add(id);
        additions.push(game);
      }
    }
    return additions.length ? [...games, ...additions] : games;
  };
}

export function createTeamScheduleResultsLoader(fetchDate, { now = Date.now } = {}) {
  const loadDates = createScheduleDateLoader(fetchDate, now);
  return async (games) => {
    const today = formatDateInputInTimeZone(new Date(now()), "America/New_York");
    const dates = [...new Set(games.filter((game) => Number(game.gameStatus) !== 3
      && game.gameDate && game.gameDate <= today).map((game) => game.gameDate))];
    const byDate = await loadDates(dates);
    const results = new Map([...byDate.values()].flat().map((game) => [String(game.gameId), game]));
    return games.map((game) => {
      if (Number(game.gameStatus) === 3) return game;
      const result = results.get(String(game.gameId));
      if (!result || ![2, 3].includes(Number(result.gameStatus))) return game;
      return {
        ...game,
        ...result,
        gameDate: game.gameDate,
        seasonType: result.seasonType || game.seasonType,
        arena: { ...game.arena, ...result.arena },
        homeTeam: { ...game.homeTeam, ...result.homeTeam },
        awayTeam: { ...game.awayTeam, ...result.awayTeam },
      };
    });
  };
}
