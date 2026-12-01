import test from "node:test";
import assert from "node:assert/strict";
import { halfCourtPPP, threePointOffensiveReboundPercent, reconcileShotZoneTotals, mergeEventDerivedTotals, mergeSegmentSnapshotTotals } from "./customStatRates.js";

test("full-game box totals retain creating and drawn-foul counts from play-by-play", () => {
  const merged = mergeEventDerivedTotals({ points: 140, steals: 6, blocks: 6 },
    { points: 0, drivingFGMade: 6, drivingFGAttempted: 9,
      cuttingFGMade: 2, cuttingFGAttempted: 3,
      catchAndShoot3FGMade: 12, catchAndShoot3FGAttempted: 29,
      offensiveFoulsDrawn: 4, chargesDrawn: 2 });
  assert.deepEqual(merged, { points: 140, steals: 6, blocks: 6,
    drivingFGMade: 6, drivingFGAttempted: 9, cuttingFGMade: 2, cuttingFGAttempted: 3,
    catchAndShoot3FGMade: 12, catchAndShoot3FGAttempted: 29,
    offensiveFoulsDrawn: 4, chargesDrawn: 2 });
});

test("WAS–CLE halftime 3P-OR% uses 4 of 9 missed threes, not 4 of 4 OReb", () => {
  assert.equal(threePointOffensiveReboundPercent({ threePointOReb: 4, reboundsOffensive: 4,
    threePointersMade: 3, threePointersAttempted: 12 }).toFixed(1), "44.4");
  assert.equal(threePointOffensiveReboundPercent({ threePointOReb: 8,
    threePointersMade: 8, threePointersAttempted: 21 }).toFixed(1), "61.5");
  assert.equal(threePointOffensiveReboundPercent({}), 0);
  assert.equal(threePointOffensiveReboundPercent({ threePointersMade: 2, threePointersAttempted: 2 }), 0);
});

test("team zones agree with segment/player zones only when shot coverage is complete", () => {
  const base = { fieldGoalsMade: 28, fieldGoalsAttempted: 45, points: 69, rimFieldGoalsMade: 17 };
  const derived = { fieldGoalsMade: 28, fieldGoalsAttempted: 45, points: 0, rimFieldGoalsMade: 18,
    rimFieldGoalsAttempted: 20, midFieldGoalsMade: 7, midFieldGoalsAttempted: 13, threePointersMade: 3, threePointersAttempted: 12 };
  assert.equal(reconcileShotZoneTotals(base, derived).rimFieldGoalsMade, 18);
  assert.equal(reconcileShotZoneTotals(base, derived).points, 69);
  assert.equal(reconcileShotZoneTotals(base, { ...derived, fieldGoalsAttempted: 44 }), base);
  assert.equal(reconcileShotZoneTotals(base, { ...derived, rimFieldGoalsAttempted: 19 }), base);
});
test("legacy segment snapshots cannot overwrite complete current shot-zone calculations",()=>{
  const computed={fieldGoalsMade:13,fieldGoalsAttempted:20,rimFieldGoalsMade:4,rimFieldGoalsAttempted:4,
    midFieldGoalsMade:3,midFieldGoalsAttempted:5,threePointersMade:6,threePointersAttempted:11};
  const old={...computed,rimFieldGoalsMade:3,rimFieldGoalsAttempted:3,midFieldGoalsMade:4,midFieldGoalsAttempted:6,points:33};
  const merged=mergeSegmentSnapshotTotals(computed,old);
  assert.equal(merged.rimFieldGoalsMade,4);
  assert.equal(merged.midFieldGoalsMade,3);
  assert.equal(merged.points,33);
  assert.equal(mergeSegmentSnapshotTotals({...computed,fieldGoalsAttempted:19},old).rimFieldGoalsMade,3);
});

test("half-court first-shot PPP uses half-court possessions and excludes second chance points", () => {
  const input = { points: 116, possessions: 91, transitionPoints: 7, transitionPossessions: 9, secondChancePoints: 20 };
  assert.equal(halfCourtPPP(input), 89 / 82);
  assert.equal(halfCourtPPP({ ...input, transitionPossessions: 91 }), null);
  assert.equal(halfCourtPPP({ ...input, secondChancePoints: undefined }), null);
});
