import test from "node:test";
import assert from "node:assert/strict";
import { prepareChallengeImportWrites } from "../scripts/lib/challenge-import-writes.mjs";
const base = { game_id:"0022600162",challenging_team:"WAS",period:4,game_clock:"03:59",source:"nba_official_challenge_pdf" };
test("mixed new/existing imports assign every ID and retain existing references", () => {
  const result = prepareChallengeImportWrites([base,{...base,period:3}], [{...base,id:"existing"}], ()=>"new");
  assert.deepEqual(result.writes.map(row=>row.id),["existing","new"]);
  assert.equal(result.inserted,1);
  assert.equal(result.updated,1);
});
test("weekly reimports preserve source-backed attribution and manual decisions", () => {
  const existing={...base,id:"existing",whistling_official_name:"Ashley Moyer-Gleich",challenge_sub_type:"Foul on Floor",
    review_status:"auto",source_payload:{pdfSha256:"old",gamebookChallenge:{url:"book"}}};
  const incoming={...base,whistling_official_name:"",challenge_sub_type:"",source_payload:{pdfSha256:"new",pdfRow:{initial_call:"Defensive Foul"}}};
  const [write]=prepareChallengeImportWrites([incoming],[existing]).writes;
  assert.equal(write.whistling_official_name,"Ashley Moyer-Gleich");
  assert.equal(write.challenge_sub_type,"Foul on Floor");
  assert.equal(write.source_payload.gamebookChallenge.url,"book");
  assert.equal(write.source_payload.pdfSha256,"new");
  assert.equal(write.review_status,"needs_review");
  assert.equal(prepareChallengeImportWrites([incoming],[{...existing,review_status:"manual"}]).writes[0].review_status,"manual");
});
test("empty or duplicate generated IDs fail before any writes",()=>{
  assert.throws(()=>prepareChallengeImportWrites([base],[],()=>null),/empty ID/);
  assert.throws(()=>prepareChallengeImportWrites([base,{...base,period:3}],[],()=>"duplicate"),/Duplicate/);
});
test("new official PDF records inherit unambiguous gamebook evidence from the PBP sibling",()=>{
  const sibling={...base,source:"play_by_play",game_clock:"PT03M59.00S",id:"pbp-id",whistling_official_name:"Ashley Moyer-Gleich",
    source_payload:{gamebookChallenge:{url:"book"}},review_status:"auto"};
  const {writes,inserted}=prepareChallengeImportWrites([base],[sibling],()=>"pdf-id");
  assert.equal(inserted,1);
  assert.equal(writes[0].id,"pdf-id");
  assert.equal(writes[0].whistling_official_name,"Ashley Moyer-Gleich");
  assert.equal(writes[0].source,"nba_official_challenge_pdf");
});

test("reimports use the explicit PDF outcome instead of retaining a stale gamebook inference", () => {
  const existing = { ...base, id: "existing", challenge_outcome: "successful", review_status: "needs_review",
    source_payload: { pdfSha256: "same", gamebookChallenge: { outcome: "successful" } } };
  const incoming = { ...base, challenge_outcome: "unsuccessful", source_payload: { pdfSha256: "same",
    pdfRow: { challenge_outcome: "Unsuccessful" } } };
  assert.equal(prepareChallengeImportWrites([incoming], [existing]).writes[0].challenge_outcome, "unsuccessful");
  for (const review_status of ["manual", "verified"]) {
    assert.equal(prepareChallengeImportWrites([incoming], [{ ...existing, review_status }]).writes[0].challenge_outcome, "successful");
  }
});

test("an outcome-only exception survives PDF replacement and gamebook reconciliation", async () => {
  const { reconcileGamebookChallenge } = await import("./officiatingGamebookChallenges.js");
  const row = { ...base, game_id: "0022600337", game_clock: "02:48.0", season: "2026-27", challenge_outcome: "successful",
    id: "one-off", review_status: "needs_review", whistling_official_id: null, source_payload: {
      challengeOutcomeOverride: { source: "owner-correction", season: "2026-27", game_id: "0022600337",
        challenging_team: "WAS", period: 4, game_clock: "02:48.0", outcome: "successful", reason: "Report error confirmed by owner" } } };
  const incoming = { ...row, source_payload: { pdfRow: { challenge_outcome: "Unsuccessful" } }, challenge_outcome: "unsuccessful" };
  const [saved] = prepareChallengeImportWrites([incoming], [row]).writes;
  assert.equal(saved.challenge_outcome, "successful");
  assert.equal(saved.review_status, "needs_review");
  assert.equal(saved.whistling_official_id, null);
  assert.equal(reconcileGamebookChallenge(saved, [], [], "book").challenge_outcome, "successful");
  assert.equal(prepareChallengeImportWrites([incoming], []).writes[0].challenge_outcome, "unsuccessful");
});
