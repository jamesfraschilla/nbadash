import test from "node:test";
import assert from "node:assert/strict";
import { classifyShotZone, detailedShotZone } from "../supabase/functions/_shared/shotZone.ts";

test("rim zones use shot-type thresholds and rounded layup distances", () => {
  const zone = (distance, text) => classifyShotZone({ actionType: "2pt", shotDistance: distance, description: text });
  assert.equal(zone(4, "Jump Shot"), "rim");
  assert.equal(zone(4.1, "Floating Jump Shot"), "mid");
  assert.equal(zone(5.49, "Driving Layup"), "rim");
  assert.equal(zone(5.5, "Driving Layup"), "mid");
  assert.equal(zone(6.49, "Cutting Layup"), "rim");
  assert.equal(zone(6.5, "Cutting Layup"), "mid");
  assert.equal(zone(4.49, "Reverse Layup"), "rim");
  assert.equal(zone(4.5, "Reverse Layup"), "mid");
  assert.equal(zone(12, "Alley Oop Dunk"), "rim");
  assert.equal(zone(12.01, "Dunk"), "mid");
  for (const distance of [null, undefined, "", " ", -1, "bad"]) assert.equal(zone(distance, "Layup"), "unknown");
  assert.equal(classifyShotZone({ actionType: "3pt" }), "three");
});

test("detailed zones distinguish paint touch shots and short/long midrange", () => {
  const zone = (distance, text, x = 0, y = 80) => detailedShotZone({ shotDistance: distance, description: text, LOC_X: x, LOC_Y: y });
  assert.equal(zone(8, "Floating Jump Shot"), "paint");
  assert.equal(zone(8, "Hook Shot"), "paint");
  assert.equal(zone(8, "Turnaround Bank Shot"), "paint");
  assert.equal(zone(8, "Pullup Jump Shot"), "shortMid");
  assert.equal(zone(5, "Jump Shot"), "paint");
  assert.equal(zone(12, "Hook Shot", 100, 60), "shortMid");
  assert.equal(zone(16, "Jump Shot"), "longMid");
});
