import { captureTrackedPeriodSnapshots, createPeriodSnapshotStore, isTrackedSnapshotGame } from "../_shared/trackedPeriodSnapshots.js";
import { trackedLiveSegment } from "../_shared/trackedLiveSegment.js";
const snapshotCaptureTimes = new Map<string, number>();
async function captureTrackedGame(game: any) {
  if (!isTrackedSnapshotGame(game) || ![2, 3].includes(Number(game.gameStatus))) return;
  const completed = (game.playByPlayActions || []).filter((a: any) => a.actionType === "period" && a.subType === "end").map((a: any) => a.period).join(",");
  if (!completed) return;
  const id = `${game.gameId}:${game.gameStatus}:${completed}`;
  if (Date.now() - (snapshotCaptureTimes.get(id) || 0) < 30000) return;
  try {
    const store = createPeriodSnapshotStore(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "");
    await captureTrackedPeriodSnapshots(game, store);
    if (snapshotCaptureTimes.size > 100) snapshotCaptureTimes.clear();
    snapshotCaptureTimes.set(id, Date.now());
  } catch (e) { console.warn("Optional tracked period capture:", e instanceof Error ? e.message : "Unavailable"); }
}
import { createMinutesArchiveStore, loadArchivedMinutes } from "../_shared/minutesArchive.js";
import { addNbaQueryPlayerRatings, fetchNbaGameTracking } from "./nbaQueryTool.js";
import { fetchNbaMinutes } from "../_shared/nbaMinutes.js";
import { fetchNbaGame, fetchNbaSegmentBox, fetchNbaPlayByPlay } from "../_shared/nbaGame.js";
import { fetchNbaLiveRecovery } from "../_shared/nbaLiveRecovery.ts";
import { fetchNbaSecondaryAssists, applyNbaSecondaryAssists } from "./nbaPlayerTracking.js";
import { fetchNbaHustle, applyNbaHustle } from "./nbaHustle.js";
import { fetchNbaHustleEvents, applyNbaHustleEvents } from "./nbaHustleEvents.ts";
import { fetchNbaKickaheads } from "./nbaKickaheads.js";
import { fetchNbaShotProfileFouls } from "./nbaShotProfileFouls.js";
import { fetchScoringPassReport, applyScoringPassReport } from "../_shared/scoringPasses.js";
const MAX_GAME_IDS = 200;
const REQUEST_DEADLINE_MS = 15_000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(status: number, payload: Record<string, unknown>) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "private, max-age=300" },
  });
}

async function mapSettledWithConcurrency<T, R>(values: T[], worker: (value: T) => Promise<R>, concurrency: number) {
  const results: PromiseSettledResult<R>[] = Array(values.length);
  let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = { status: "fulfilled", value: await worker(values[index]) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }));
  return results;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    if (body.minutesGameId != null) {
      const gameId = String(body.minutesGameId);
      if (!/^\d{10}$/.test(gameId)) return jsonResponse(400, { error: "Invalid game ID" });
      try {
        const key = Deno.env.get("NBA_API_KEY") || "";
        const store = createMinutesArchiveStore(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "");
        const minutes = await loadArchivedMinutes(gameId, { store, force: body.refreshMinutes === true, load: async () => {
          const game = await fetchNbaGame(gameId, key);
          return { game, minutes: await fetchNbaMinutes(game, key) };
        } });
        return new Response(JSON.stringify({ minutes }), { headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "private, max-age=10" } });
      } catch (error) {
        console.error("Minutes reconstruction unavailable", error instanceof Error ? error.message : "unknown error");
        return jsonResponse(503, { error: "Minutes data could not be verified; please retry" });
      }
    }
    if (body.liveGameId != null) {
      const gameId = String(body.liveGameId);
      if (!/^\d{10}$/.test(gameId)) return jsonResponse(400, { error: "Invalid game ID" });
      const game = await fetchNbaLiveRecovery(gameId);
      return new Response(JSON.stringify({ game }), { headers: { ...corsHeaders,
        "Content-Type": "application/json", "Cache-Control": "private, max-age=10" } });
    }
    if (body.primaryGameId != null) {
      const gameId = String(body.primaryGameId);
      if (!/^\d{10}$/.test(gameId)) return jsonResponse(400, { error: "Invalid game ID" });
      const forceNbaKpis = body.refreshNbaKpis === true;
      const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
      if (forceNbaKpis && (!serviceKey || req.headers.get("authorization") !== `Bearer ${serviceKey}`)) return jsonResponse(401, { error: "Unauthorized postgame refresh" });
      const key = Deno.env.get("NBA_API_KEY") || "";
      let game = await fetchNbaGame(gameId, key);
      const shotProfileFoulsRequest = fetchNbaShotProfileFouls(game, key);
      const kickaheadsRequest = fetchNbaKickaheads(game, key, fetch, {
        url: Deno.env.get("SUPABASE_URL") || "", key: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
      });
      await captureTrackedGame(game);
      if (body.segment && Number(game.gameStatus) === 2 && isTrackedSnapshotGame(game)) game = trackedLiveSegment(game, String(body.segment));
      if (body.segment && Number(game.gameStatus) === 3) {
        game = await fetchNbaSegmentBox(game, String(body.segment), key);
      }
      const enrichmentRequests = body.segment ? Promise.resolve([game, null, null, null, null, null]) : Promise.all([
        addNbaQueryPlayerRatings(game, key),
        fetchNbaGameTracking(game, key),
        fetchNbaSecondaryAssists(game),
        fetchNbaHustle(game, fetch, { url: Deno.env.get("SUPABASE_URL") || "", key: serviceKey, force: forceNbaKpis }),
        fetchNbaHustleEvents(game, key),
        fetchScoringPassReport(game, Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || ""),
      ]);
      const [[ratedGame, nbaTracking, secondaryAssists, hustle, hustleEvents, scoringPasses], shotProfileFouls, nbaKickaheads] = await Promise.all([enrichmentRequests, shotProfileFoulsRequest, kickaheadsRequest]);
      game = applyScoringPassReport(applyNbaHustleEvents(applyNbaHustle(applyNbaSecondaryAssists(ratedGame, secondaryAssists), hustle), hustleEvents), scoringPasses);
      if (shotProfileFouls) game = { ...game, shotProfileFouls };
      if (nbaKickaheads) game = { ...game, nbaKickaheads };
      return new Response(JSON.stringify({ game: nbaTracking ? { ...game, nbaTracking } : game }), { headers: { ...corsHeaders,
        "Content-Type": "application/json", "Cache-Control": "private, max-age=10" } });
    }
    if (body.primaryPlayByPlayGameId != null) {
      const gameId = String(body.primaryPlayByPlayGameId);
      if (!/^\d{10}$/.test(gameId)) return jsonResponse(400, { error: "Invalid game ID" });
      try {
        const payload = await fetchNbaPlayByPlay(gameId, Deno.env.get("NBA_API_KEY") || "");
        return new Response(JSON.stringify(payload), { headers: {
          ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "private, max-age=10",
        } });
      } catch (error) {
        console.error("Play-by-play recovery unavailable", error instanceof Error ? error.message : "unknown error");
        return jsonResponse(503, { error: "NBA play-by-play temporarily unavailable; please retry" });
      }
    }
    if (body.playByPlayGameId != null) {
      const gameId = String(body.playByPlayGameId);
      if (!/^\d{10}$/.test(gameId)) return jsonResponse(400, { error: "Invalid game ID" });
      const response = await fetch(`https://cdn.nba.com/static/json/liveData/playbyplay/playbyplay_${gameId}.json`, {
        headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0", Referer: "https://www.nba.com/" },
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) return jsonResponse(503, { error: "NBA play-by-play temporarily unavailable" });
      const payload = await response.json();
      if (String(payload?.game?.gameId) !== gameId || !Array.isArray(payload?.game?.actions) || !payload.game.actions.length) {
        return jsonResponse(503, { error: "NBA play-by-play incomplete" });
      }
      return new Response(JSON.stringify(payload), { headers: {
        ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "private, max-age=10",
      } });
    }
    const gameIds = [...new Set(
      (Array.isArray(body.gameIds) ? body.gameIds : [])
        .map((value) => String(value || "").trim())
        .filter((value) => /^\d+$/.test(value))
    )].slice(0, MAX_GAME_IDS);
    if (!gameIds.length) return jsonResponse(200, { games: {}, errors: [] });

    const globalController = new AbortController();
    const deadlineId = setTimeout(() => globalController.abort("global-deadline"), REQUEST_DEADLINE_MS);
    let results: PromiseSettledResult<{ gameId: string; game: unknown }>[];
    try {
      results = await mapSettledWithConcurrency(gameIds, async (gameId) => {
        if (globalController.signal.aborted) throw new Error("Batch deadline reached");
        const game = await fetchNbaGame(gameId, Deno.env.get("NBA_API_KEY") || "");
        return { gameId, game };
      }, 8);
    } finally {
      clearTimeout(deadlineId);
    }

    const games: Record<string, unknown> = {};
    const errors: Array<{ gameId: string; message: string }> = [];
    results.forEach((result, index) => {
      if (result.status === "fulfilled") games[result.value.gameId] = result.value.game;
      else errors.push({
        gameId: gameIds[index],
        message: result.reason instanceof Error ? result.reason.message : "unknown",
      });
    });
    return jsonResponse(200, { games, errors, partial: errors.length > 0 });
  } catch (error) {
    return jsonResponse(500, { error: error instanceof Error ? error.message : "Unable to load game metadata" });
  }
});
