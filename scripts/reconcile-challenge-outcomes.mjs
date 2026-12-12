#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { planChallengeOutcomeRepairs } from "../src/officiatingChallengeOutcome.js";
import { assertOutsideWizardsGameWindow } from "./lib/game-window-guard.mjs";

const arg = (name, fallback) => process.argv.find(v => v.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const season = arg("season", "2026-27");
const apply = process.argv.includes("--apply");
if (apply) await assertOutsideWizardsGameWindow("official challenge outcome reconciliation");
const db = createClient(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: "public" }, auth: { persistSession: false } });
const rows = [];
for (let offset = 0; ; offset += 1000) {
  const { data, error } = await db.from("nba_coach_challenge_events").select("*")
    .eq("season", season).order("id").range(offset, offset + 999);
  if (error) throw error;
  rows.push(...data);
  if (data.length < 1000) break;
}
const { changes, conflicts } = planChallengeOutcomeRepairs(rows);
const dir = path.resolve(arg("output", "output/challenge-outcome-audit"));
await mkdir(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
// Persist full recovery records before the first optimistic, outcome-only patch.
await writeFile(path.join(dir, `${stamp}-before.json`), JSON.stringify(rows, null, 2));
const report = { season, mode: apply ? "apply" : "dry-run", rows: rows.length, conflicts,
  changes: changes.map(({ before, outcome, evidence }) => ({ id: before.id, gameId: before.game_id,
    team: before.challenging_team, period: before.period, clock: before.game_clock,
    before: before.challenge_outcome, after: outcome, evidence })), applied: 0 };
const saveReport = () => writeFile(path.join(dir, `${stamp}-report.json`), JSON.stringify(report, null, 2));
await saveReport();
for (const { before, outcome, evidence } of changes) {
  if (!apply) continue;
  const { data, error } = await db.from("nba_coach_challenge_events").update({
    challenge_outcome: outcome,
    source_payload: { ...before.source_payload, challengeOutcomeResolution: evidence },
    updated_at: new Date().toISOString(),
  }).eq("id", before.id).eq("updated_at", before.updated_at).select("id");
  if (error || data?.length !== 1) throw new Error(error?.message || `Concurrent edit: ${before.id}`);
  report.applied++;
  await saveReport();
}
console.log(JSON.stringify(report, null, 2));
if (conflicts.some(row => row.reason === "official-reports-disagree")) process.exitCode = 1;
