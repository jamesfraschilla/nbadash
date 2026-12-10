import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = path => JSON.parse(fs.readFileSync(new URL(path, import.meta.url), "utf8"));
test("bundled schedule retains all published Cup-result additions and 82 regular-season games for all 30 NBA teams", () => {
  const schedule = read("./data/nbaSchedule2026_27.json");
  const server = read("../supabase/functions/team-games/nbaSchedule2026_27.json");
  assert.deepEqual(server, schedule);
  const counts = new Map(), ids = new Set(schedule.games.map(game => game.gameId));
  for (const game of schedule.games.filter(game => game.gameId.startsWith("002"))) for (const side of ["homeTeam", "awayTeam"]) {
    const id = String(game[side].teamId); counts.set(id, (counts.get(id) || 0) + 1);
  }
  assert.equal(counts.size, 30); for (const [id, count] of counts) assert.equal(count, 82, `Published regular-season coverage for ${id}`);
  for (let number = 1205; number <= 1228; number++) assert.ok(ids.has(`002260${number}`), `Cup-result fixture 002260${number}`);
  assert.equal(ids.size, schedule.games.length);
});
