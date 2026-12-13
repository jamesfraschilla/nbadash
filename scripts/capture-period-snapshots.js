import { fetchScoreboard } from '../supabase/functions/_shared/scoreboard.js';
import { fetchRecoverableGame } from '../supabase/functions/_shared/nbaLiveRecovery.ts';
import { captureTrackedPeriodSnapshots, createPeriodSnapshotStore, finalSnapshotsCurrent, isTrackedSnapshotGame } from '../supabase/functions/_shared/trackedPeriodSnapshots.js';

// GitHub is a reconciliation fallback; the minute-by-minute live worker runs
// independently in Supabase and game requests also capture completed periods.
const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('Supabase credentials are required.');
const store = createPeriodSnapshotStore(url, key);
const games = new Map();
const errors = [];
const targets = String(process.env.CAPTURE_GAME_IDS || '').split(',').filter(Boolean);
if (targets.some(id => !/^\d{10}$/.test(id)) || targets.length > 50) throw new Error('Invalid targeted snapshot game IDs');
for (const id of targets) games.set(id, null);
const lookback = Math.max(1, Math.min(14, Number(process.env.CAPTURE_LOOKBACK_DAYS || 3)));
for (let offset = 0; !targets.length && offset < lookback; offset++) {
  const date = new Date(Date.now() - offset * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  await Promise.all(['00', '20'].map(async league => {
    try {
      for (const game of await fetchScoreboard(date, process.env.NBA_API_KEY, [league])) {
        if (isTrackedSnapshotGame(game) && [2, 3].includes(Number(game.gameStatus))) games.set(String(game.gameId), game);
      }
    } catch (e) { errors.push({ date, league, message: e.message }); }
  }));
}
let written = 0, verified = 0;
for (const [gameId, card] of games) {
  try {
    if (card && finalSnapshotsCurrent(await store.read(gameId), card)) continue;
    const game = await fetchRecoverableGame(gameId);
    if (!isTrackedSnapshotGame(game)) throw new Error('Snapshot capture is limited to Wizards and Go-Go games');
    const result = await captureTrackedPeriodSnapshots(game, store);
    written += result.written; verified += result.verified;
  } catch (e) { errors.push({ gameId, message: e.message }); }
}
console.log(JSON.stringify({ checkedGames: games.size, verifiedSnapshots: verified, updatedSnapshots: written, errors }));
if (errors.length) process.exitCode = 1;
