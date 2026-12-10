import fs from "node:fs/promises";
import { fetchOfficialNbaSchedule } from "../supabase/functions/_shared/nbaSchedule.js";
const season = process.env.NBA_SEASON || "2026-27";
const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key || !process.env.NBA_API_KEY) throw new Error("Archive requires Supabase service credentials and NBA_API_KEY");
const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Accept-Profile": "public", "Content-Profile": "public" };
const source = await fetchOfficialNbaSchedule(season, process.env.NBA_API_KEY);
const games = source.leagueSchedule.gameDates.flatMap(date => date.games || []).filter(game => Number(game.gameStatus) === 3
  && /^00[1246]\d{7}$/.test(game.gameId) && [game.homeTeam, game.awayTeam].every(team => /^16106127\d{2}$/.test(String(team.teamId))));
const existing = new Map();
for (let offset = 0; ; offset += 1000) {
  const response = await fetch(`${url}/rest/v1/nba_minutes_archive?season=eq.${season}&select=game_id,checked_at,source_version&order=game_id&limit=1000&offset=${offset}`, { headers, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Archive inventory failed (${response.status})`);
  const rows = await response.json(); rows.forEach(row => existing.set(row.game_id, row));
  if (rows.length < 1000) break;
}
const backfill = process.argv.includes("--backfill");
const now = Date.now(), day = new Date().getUTCDay();
const pending = games.filter(game => {
  const saved = existing.get(game.gameId);
  if (!saved || saved.source_version !== 1) return true;
  if (backfill) return true;
  if (now - Date.parse(saved.checked_at) < 20 * 60 * 60_000) return false;
  return now - Date.parse(game.gameDateEst) < 7 * 86_400_000 || Number(game.gameId.slice(-5)) % 7 === day;
}).sort((a, b) => Number(existing.has(a.gameId)) - Number(existing.has(b.gameId)));
const report = { season, generatedAt: new Date().toISOString(), completedSourceGames: games.length, archivedBefore: existing.size, attempted: pending.length, stored: [], failed: [] };
let next = 0;
await Promise.all(Array.from({ length: Math.min(2, pending.length) }, async () => {
  while (next < pending.length) {
    const game = pending[next++];
    try {
      const response = await fetch(`${url}/functions/v1/game-metadata`, { method: "POST", headers,
        body: JSON.stringify({ minutesGameId: game.gameId, refreshMinutes: true }), signal: AbortSignal.timeout(90_000) });
      const result = await response.json();
      if (!response.ok || result.minutes?._archive?.persisted !== true) throw new Error(result.error || "Verified minutes were not persisted");
      report.stored.push(game.gameId);
    } catch (error) { report.failed.push({ gameId: game.gameId, reason: error.message }); }
    console.log(`NBA minutes archive: ${report.stored.length} stored, ${report.failed.length} unavailable, ${pending.length - report.stored.length - report.failed.length} pending`);
  }
}));
await fs.mkdir("output/nba-minutes-archive", { recursive: true });
await fs.writeFile("output/nba-minutes-archive/report.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify({ completedSourceGames: games.length, stored: report.stored.length, unavailable: report.failed.length }));
if (report.failed.length) process.exitCode = 1;
