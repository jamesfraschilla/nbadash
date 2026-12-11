import test from "node:test";
import assert from "node:assert/strict";
import { missingChallengeRows } from "../scripts/lib/challenge-coverage-reconciliation.mjs";
const game = { gameId: "0022601218", gameStatus: 3, seasonYear: "2026-27", seasonType: "Regular Season",
  gameEt: "2026-12-10", homeTeam: { teamTricode: "WAS" }, awayTeam: { teamTricode: "IND" },
  playByPlayActions: [{ actionType: "instantreplay", subType: "challenge", descriptor: "overturned",
    actionNumber: 42, teamTricode: "WAS", period: 2, clock: "PT09M08.00S" }] };

test("recovery adds confirmed missing challenges without fabricating PDF video or whistle", () => {
  const [row] = missingChallengeRows([game], [], [], () => "new-id");
  assert.equal(row.id, "new-id");
  assert.equal(row.challenging_team, "WAS");
  assert.equal(row.challenge_outcome, "successful");
  assert.equal(row.video_url, null);
  assert.equal(row.whistling_official_name, undefined);
  assert.equal(row.review_status, "needs_review");
});
test("PDF rows and retained manual PBP decisions win despite alternate clock formatting", () => {
  for (const source of ["nba_official_challenge_pdf", "play_by_play"]) {
    const saved = { id: "retained", game_id: game.gameId, challenging_team: "WAS", period: 2,
      game_clock: "09:08.0", source, review_status: "manual", source_payload: { note: "protected" } };
    const before = structuredClone(saved);
    assert.deepEqual(missingChallengeRows([game], [saved]), []);
    assert.deepEqual(saved, before);
  }
});
test("recovery is idempotent and distinguishes two challenges in one game", () => {
  const second = { ...game.playByPlayActions[0], clock: "PT01M00S", actionNumber: 43 };
  const both = { ...game, playByPlayActions: [...game.playByPlayActions, second] };
  const rows = missingChallengeRows([both], []);
  assert.equal(rows.length, 2);
  assert.deepEqual(missingChallengeRows([both], rows), []);
});
test("unresolved outcomes and live games block a write plan", () => {
  assert.throws(() => missingChallengeRows([{ ...game, gameStatus: 2 }], []), /final/);
  assert.throws(() => missingChallengeRows([{ ...game, playByPlayActions: [{ ...game.playByPlayActions[0], descriptor: "" }] }], []), /incomplete/);
});


test("retained decisions survive a later source missing its outcome", () => {
  const [saved] = missingChallengeRows([game], []);
  assert.deepEqual(missingChallengeRows([{ ...game, playByPlayActions: [{ ...game.playByPlayActions[0], descriptor: "" }] }], [saved]), []);
});
test("crew chief is taken from a unique identified assignment, never guessed", () => {
  const [row] = missingChallengeRows([game], [], [{ game_id: game.gameId, role_key: "crewChief", official_id: "2882", official_name: "Sean Wright", is_alternate: false }]);
  assert.equal(row.crew_chief_id, "2882");
});
