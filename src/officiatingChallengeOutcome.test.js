import test from "node:test";
import assert from "node:assert/strict";
import { officialChallengeOutcome, planChallengeOutcomeRepairs } from "./officiatingChallengeOutcome.js";
const pdf = { id: "pdf", season: "2026-27", game_id: "0022600205", challenging_team: "WAS", period: 4,
  game_clock: "10:01.0", source: "nba_official_challenge_pdf", challenge_outcome: "successful",
  source_payload: { importComplete: true, pdfSha256: "hash", pdfUrl: "official-report", pdfRow: {
    game_id: "0022600205", team_challenged: "WAS", period: 4, game_clock: "10:01.0", challenge_outcome: "Unsuccessful" } } };
test("repairs the official record and matching PBP sibling without changing unrelated fields", () => {
  const sibling = { ...pdf, id: "pbp", game_clock: "PT10M01.00S", source: "play_by_play", source_payload: { clockClipUrl: "keep" } };
  const before = structuredClone([pdf, sibling]);
  const { changes, conflicts } = planChallengeOutcomeRepairs(before);
  assert.equal(changes.length, 2);
  assert.deepEqual(changes.map(c => c.outcome), ["unsuccessful", "unsuccessful"]);
  assert.deepEqual(conflicts, []);
  assert.deepEqual(before, [pdf, sibling]);
  assert.equal(planChallengeOutcomeRepairs(before.map(row => ({ ...row, challenge_outcome: "unsuccessful" }))).changes.length, 0);
});
test("rejects mismatched identities, incomplete imports and ambiguous official reports", () => {
  for (const patch of [{ game_id: "other" }, { challenging_team: "DET" }, { period: 3 }, { game_clock: "09:01" }]) {
    assert.equal(officialChallengeOutcome({ ...pdf, ...patch }), null);
  }
  assert.equal(planChallengeOutcomeRepairs([{ ...pdf, source_payload: { ...pdf.source_payload, importComplete: false } }]).changes.length, 0);
  const contrary = { ...pdf, id: "other", source_payload: { ...pdf.source_payload, pdfRow: { ...pdf.source_payload.pdfRow, challenge_outcome: "Successful" } } };
  const plan = planChallengeOutcomeRepairs([pdf, contrary]);
  assert.equal(plan.changes.length, 0);
  assert.equal(plan.conflicts.length, 2);
});
test("manual decisions and officials marked verified are protected", () => {
  for (const review_status of ["manual", "verified"]) {
    const plan = planChallengeOutcomeRepairs([{ ...pdf, review_status }]);
    assert.equal(plan.changes.length, 0);
    assert.equal(plan.conflicts[0].reason, "protected-manual-decision");
  }
});

test("the owner's WAS Q4 2:48 exception survives outcome audits without certifying whistle attribution", () => {
  const corrected = { ...pdf, game_id: "0022600337", game_clock: "02:48.0", review_status: "needs_review",
    whistling_official_id: null, challenge_outcome: "successful", source_payload: { ...pdf.source_payload,
      pdfRow: { ...pdf.source_payload.pdfRow, game_id: "0022600337", game_clock: "02:48.0" },
      challengeOutcomeOverride: { source: "owner-correction", season: "2026-27", game_id: "0022600337",
        challenging_team: "WAS", period: 4, game_clock: "02:48.0", outcome: "successful", reason: "Owner confirms report error" } } };
  const plan = planChallengeOutcomeRepairs([corrected]);
  assert.equal(plan.changes.length, 0);
  assert.equal(plan.conflicts[0].reason, "protected-outcome-exception");
  assert.equal(corrected.review_status, "needs_review");
  assert.equal(planChallengeOutcomeRepairs([{ ...corrected, source_payload: { ...corrected.source_payload,
    challengeOutcomeOverride: { ...corrected.source_payload.challengeOutcomeOverride, game_id: "0022600205" } } }]).changes.length, 1);
});
