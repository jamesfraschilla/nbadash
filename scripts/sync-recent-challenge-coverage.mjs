// Independent, append-only recovery after a blocked/failed full-game ingestion.
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { mkdir, writeFile } from "node:fs/promises";
import { fetchNbaPlayByPlay } from "../supabase/functions/_shared/nbaGame.js";
import { dateKeyInTimeZone } from "../src/officiatingNightlyIngestion.js";
import { missingChallengeRows } from "./lib/challenge-coverage-reconciliation.mjs";
import { assertOutsideWizardsGameWindow } from "./lib/game-window-guard.mjs";

const apply = process.argv.includes("--apply");
const season = "2026-27";
if (apply) await assertOutsideWizardsGameWindow("recent challenge coverage recovery");
const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key || !process.env.NBA_API_KEY) throw Error("Database and NBA API server credentials are required");
const db = createClient(url, key, { auth: { persistSession: false } });
const existing = [];
for (let offset = 0; ; offset += 1000) {
  const result = await db.from("nba_coach_challenge_events").select("*").eq("season", season).order("id").range(offset, offset + 999);
  if (result.error) throw Error(result.error.message);
  existing.push(...result.data);
  if (result.data.length < 1000) break;
}
const latestPdf = existing.filter((r) => r.source === "nba_official_challenge_pdf")
  .map((r) => r.game_date).sort().at(-1);
if (!latestPdf) throw Error("Missing official PDF coverage baseline; run the season import first");
const response = await fetch(`https://api.nba.com/v0/api/schedule/full?leagueId=00&season=${season}`, {
  headers: { "X-NBA-Api-Key": process.env.NBA_API_KEY }, signal: AbortSignal.timeout(20000),
});
if (!response.ok) throw Error(`Schedule HTTP ${response.status}`);
const schedule = await response.json();
if (schedule.leagueSchedule?.seasonYear !== season) throw Error("Schedule season mismatch");
const today = dateKeyInTimeZone();
const scheduleGames = schedule.leagueSchedule.gameDates.flatMap((day) => day.games || [])
  .filter((g) => String(g.gameId).startsWith("002") && Number(g.gameStatus) === 3
    && g.gameDateEst?.slice(0, 10) > latestPdf && g.gameDateEst.slice(0, 10) < today);
const report = { checkedAt: new Date().toISOString(), season, apply, latestPdf, games: scheduleGames.length, failures: [], sourceDocuments: [], inserted: 0 };
const sourceGames = [];
for (const game of scheduleGames) {
  try {
    const pbp = await fetchNbaPlayByPlay(game.gameId, process.env.NBA_API_KEY);
    const end = pbp.game.actions.findLast((a) => a.actionType === "game" && a.subType === "end");
    if (!end || Number(end.scoreHome) !== Number(game.homeTeam.score)
      || Number(end.scoreAway) !== Number(game.awayTeam.score)) {
      throw Error("Final play-by-play score does not reconcile with the final schedule");
    }
    report.sourceDocuments.push({ gameId: game.gameId,
      sha256: createHash("sha256").update(JSON.stringify(pbp.game)).digest("hex"),
      actions: pbp.game.actions.length, finalHomeScore: Number(end.scoreHome), finalAwayScore: Number(end.scoreAway),
    });
    sourceGames.push({ ...game, seasonYear: season, seasonType: "Regular Season", gameEt: game.gameDateEst, playByPlayActions: pbp.game.actions });
  } catch (error) { report.failures.push({ gameId: game.gameId, error: error.message }); }
}
const ids = sourceGames.map((g) => g.gameId);
const assignments = ids.length ? await db.from("nba_official_game_assignments").select("*").eq("season", season).in("game_id", ids) : { data: [] };
if (assignments.error) throw Error(assignments.error.message);
const inserts = missingChallengeRows(sourceGames, existing, assignments.data);
report.planned = inserts.map(({ id, game_id, challenging_team, period, game_clock, challenge_outcome }) => ({ id, game_id, challenging_team, period, game_clock, challenge_outcome }));
const dir = "output/challenge-coverage-recovery";
await mkdir(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await writeFile(`${dir}/${stamp}-before.json`, JSON.stringify(existing, null, 2));
await writeFile(`${dir}/${stamp}-sources.json`, JSON.stringify(sourceGames));
// Fail closed before any write if part of the bounded source audit failed.
if (report.failures.length) {
  await writeFile(`${dir}/${stamp}-report.json`, JSON.stringify(report, null, 2));
  throw Error(`Could not verify ${report.failures.length} games; no challenges inserted`);
}
if (apply && inserts.length) {
  const result = await db.from("nba_coach_challenge_events").insert(inserts);
  if (result.error) throw Error(result.error.message);
  report.inserted = inserts.length;
}
await writeFile(`${dir}/${stamp}-report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
