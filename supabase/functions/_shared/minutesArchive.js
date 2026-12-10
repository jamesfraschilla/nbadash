export const MINUTES_SOURCE_VERSION = 1;
export const isArchivableNbaGame = id => /^00[1246]\d{7}$/.test(String(id));
export const minutesArchiveTtl = gameDate => Date.now() - Date.parse(gameDate) < 3 * 86_400_000 ? 15 * 60_000 : 24 * 60 * 60_000;
export function validArchivedMinutes(data, gameId) {
  if (!isArchivableNbaGame(gameId) || String(data?.gameId) !== String(gameId) || Number(data?.gameStatus) !== 3 || !data?.periods?.length) return false;
  const teams = [data.homeTeam, data.awayTeam];
  if (teams.some(team => !/^16106127\d{2}$/.test(String(team?.teamId))) || String(teams[0].teamId) === String(teams[1].teamId)) return false;
  return data.periods.every(period => Array.isArray(period.stints) && period.stints.length > 0 && period.stints.every(stint =>
    [stint.playersHome, stint.playersAway].every(players => Array.isArray(players) && players.length === 5 && new Set(players.map(player => String(player.personId))).size === 5)
    && Number.isFinite(stint.plusMinus)));
}
export function createMinutesArchiveStore(url, key, fetcher = fetch) {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Accept-Profile": "public", "Content-Profile": "public" };
  const request = async (suffix, options = {}) => {
    const response = await fetcher(`${url}/rest/v1/nba_minutes_archive${suffix}`, { ...options, headers: { ...headers, ...options.headers }, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`Minutes archive storage unavailable (${response.status})`);
    const body = await response.text();
    return body ? JSON.parse(body) : null;
  };
  return {
    async read(gameId) {
      if (!url || !key || !isArchivableNbaGame(gameId)) return null;
      const [row] = await request(`?game_id=eq.${encodeURIComponent(gameId)}&select=*`);
      return row?.source_version === MINUTES_SOURCE_VERSION && validArchivedMinutes(row.payload, gameId) ? row : null;
    },
    async write(minutes, game) {
      if (!url || !key || !validArchivedMinutes(minutes, game.gameId)) return false;
      const gameDate = String(game.gameDate || game.gameEt || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(gameDate)) throw new Error("Archive game date unavailable");
      const year = Number(gameDate.slice(0, 4)) - (Number(gameDate.slice(5, 7)) < 7 ? 1 : 0);
      await request("?on_conflict=game_id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({
        game_id: String(game.gameId), season: `${year}-${String(year + 1).slice(-2)}`, game_date: gameDate,
        home_team_id: String(minutes.homeTeam.teamId), away_team_id: String(minutes.awayTeam.teamId), payload: minutes,
        source_version: MINUTES_SOURCE_VERSION, checked_at: new Date().toISOString(),
      }) });
      return true;
    },
  };
}
// Never replace a verified saved game with an upstream failure. Old data is
// explicitly marked stale so the user can distinguish it from a fresh fetch.
export async function loadArchivedMinutes(gameId, { store, load, now = Date.now, force = false }) {
  let cached;
  try { cached = await store.read(gameId); } catch { /* Continue with source. */ }
  const age = cached ? now() - Date.parse(cached.checked_at) : Infinity;
  const ttl = cached ? (now() - Date.parse(cached.game_date) < 3 * 86_400_000 ? 15 * 60_000 : 24 * 60 * 60_000) : 0;
  if (cached && age < ttl && !force) return { ...cached.payload, _archive: { checkedAt: cached.checked_at, stale: false } };
  try {
    const { minutes, game } = await load();
    let persisted = false;
    try { persisted = await store.write(minutes, game); } catch { /* Source data remains usable if storage is unavailable. */ }
    return { ...minutes, _archive: { checkedAt: new Date(now()).toISOString(), stale: false, persisted } };
  } catch (error) {
    if (cached) return { ...cached.payload, _archive: { checkedAt: cached.checked_at, stale: true } };
    throw error;
  }
}
