export const NBA_SCHEDULE_CDN = "https://cdn.nba.com/static/json/staticData/scheduleLeagueV2_1.json";
// Preserve the existing CDN source; the documented keyed schedule is a verified
// fallback for blocked CDN requests and contains newly assigned Cup fixtures.
export async function fetchOfficialNbaSchedule(season, apiKey = "", fetcher = fetch) {
  if (!/^\d{4}-\d{2}$/.test(season)) throw new Error("Invalid schedule season");
  const urls = [NBA_SCHEDULE_CDN];
  if (apiKey) urls.push(`https://api.nba.com/v0/api/schedule/full?leagueId=00&season=${season}`);
  let failure;
  for (const url of urls) {
    try {
      const keyed = url.startsWith("https://api.nba.com/");
      const response = await fetcher(url, {
        headers: { Accept: "application/json", ...(keyed ? { "X-NBA-Api-Key": apiKey } : { Referer: "https://www.nba.com/schedule", "User-Agent": "Mozilla/5.0 (compatible; NBA Dashboard Schedule)" }) },
        signal: AbortSignal.timeout(8_000), cache: "no-store",
      });
      if (!response.ok) throw new Error(`Schedule request failed (${response.status})`);
      const payload = await response.json();
      const schedule = payload?.leagueSchedule;
      if (schedule?.seasonYear !== season || !Array.isArray(schedule.gameDates)) throw new Error("Schedule season or shape mismatch");
      const games = schedule.gameDates.flatMap(date => Array.isArray(date.games) ? date.games : []);
      if (!games.length || games.some(game => !/^00\d{8}$/.test(String(game.gameId)))) throw new Error("Schedule has invalid game identities");
      if (new Set(games.map(game => String(game.gameId))).size !== games.length) throw new Error("Schedule has duplicate game identities");
      return payload;
    } catch (error) { failure = error; }
  }
  throw failure || new Error("Schedule unavailable");
}
