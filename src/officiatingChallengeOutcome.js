import { challengeLinkIdentity } from "./officiatingChallengeLinks.js";

const outcome = value => {
  const text = String(value || "").trim().toLowerCase();
  return ["successful", "unsuccessful"].includes(text) ? text : null;
};
export const protectedChallengeDecision = row => ["manual", "verified"].includes(row.review_status);

// An outcome-only owner correction must not certify referee attribution.
export function challengeOutcomeOverride(row) {
  const override = row.source_payload?.challengeOutcomeOverride;
  if (!override || override.source !== "owner-correction" || !override.reason
    || override.season !== row.season || !override.game_id || !override.challenging_team
    || !override.period || !override.game_clock
    || challengeLinkIdentity(override).includes("NaN")
    || challengeLinkIdentity(override) !== challengeLinkIdentity(row)) return null;
  return outcome(override.outcome);
}

// The report's explicit Challenge Outcome is distinct from a changed call
// classification (e.g. offensive foul corrected to loose-ball foul).
export function officialChallengeOutcome(row) {
  const pdf = row.source_payload?.pdfRow || row.source_payload?.officialOriginalCall;
  if (!pdf) return null;
  if (pdf.game_id && String(pdf.game_id) !== String(row.game_id)
    || pdf.team_challenged && pdf.team_challenged !== row.challenging_team
    || pdf.period != null && Number(pdf.period) !== Number(row.period)) return null;
  if (pdf.game_clock && challengeLinkIdentity({ ...row, game_clock: pdf.game_clock }) !== challengeLinkIdentity(row)) return null;
  return outcome(pdf.challenge_outcome);
}

export function resolvedChallengeOutcome(row) {
  return protectedChallengeDecision(row) ? row.challenge_outcome
    : challengeOutcomeOverride(row) || officialChallengeOutcome(row) || row.challenge_outcome;
}

export function planChallengeOutcomeRepairs(rows) {
  const reports = new Map();
  const keyFor = row => `${row.season}|${challengeLinkIdentity(row)}`;
  for (const row of rows) {
    // Only completed, fingerprinted official imports can repair siblings.
    if (row.source !== "nba_official_challenge_pdf" || !row.source_payload?.importComplete
      || !row.source_payload?.pdfSha256 || !officialChallengeOutcome(row)) continue;
    const pdf = row.source_payload.pdfRow;
    if (!pdf?.game_id || !pdf.team_challenged || !pdf.period || !pdf.game_clock
      || challengeLinkIdentity(row).includes("NaN")) continue;
    const key = keyFor(row);
    reports.set(key, [...(reports.get(key) || []), row]);
  }
  const changes = [], conflicts = [];
  for (const row of rows) {
    const evidence = reports.get(keyFor(row)) || [];
    const outcomes = new Set(evidence.map(officialChallengeOutcome));
    if (outcomes.size !== 1) {
      if (outcomes.size > 1) conflicts.push({ id: row.id, reason: "official-reports-disagree" });
      continue;
    }
    const next = [...outcomes][0];
    if (row.challenge_outcome === next) continue;
    if (protectedChallengeDecision(row) || challengeOutcomeOverride(row)) {
      conflicts.push({ id: row.id, reason: challengeOutcomeOverride(row) ? "protected-outcome-exception" : "protected-manual-decision", officialOutcome: next });
      continue;
    }
    const source = evidence[0];
    changes.push({ before: row, outcome: next, evidence: {
      version: "official-challenge-outcome-v1", sourceId: source.id,
      pdfUrl: source.source_payload.pdfUrl, pdfSha256: source.source_payload.pdfSha256,
      previousOutcome: row.challenge_outcome, officialOutcome: next,
    } });
  }
  return { changes, conflicts };
}
