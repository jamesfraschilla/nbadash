import { buildCompletedPeriodSnapshots, PERIOD_SNAPSHOT_CAPTURE_VERSION } from '../../../src/periodSnapshotTotals.js';

export function isTrackedSnapshotGame(game) {
  return /^(00|20)\d{8}$/.test(String(game?.gameId || '')) && ['homeTeam', 'awayTeam'].some(side => {
    const team = game?.[side];
    return ['1610612764', '1612709928'].includes(String(team?.teamId))
      || ['WAS', 'CCG'].includes(String(team?.teamTricode || '').toUpperCase());
  });
}
export const snapshotDate = now => new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
export function finalSnapshotsCurrent(rows, game, now = Date.now()) {
  return Number(game.gameStatus) === 3 && rows.length === Number(game.period) * 2
    && rows.every(row => row.totals?._captureVersion === PERIOD_SNAPSHOT_CAPTURE_VERSION
      && row.totals?._gameStatus === 3 && row.totals?._verifiedDate === snapshotDate(now));
}
export function createPeriodSnapshotStore(url, key, fetcher = fetch) {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Accept-Profile': 'public', 'Content-Profile': 'public' };
  async function request(path, options = {}) {
    const response = await fetcher(`${url}/rest/v1/${path}`, { ...options, headers, signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error(`Period snapshot storage HTTP ${response.status}`);
    return response.json();
  }
  return {
    read: gameId => request(`period_snapshots?game_id=eq.${encodeURIComponent(gameId)}&select=period,team_id,totals`),
    write: rows => request('rpc/upsert_tracked_period_snapshots', { method: 'POST', body: JSON.stringify({ p_rows: rows }) }),
  };
}
export async function captureTrackedPeriodSnapshots(game, store, now = Date.now()) {
  if (!isTrackedSnapshotGame(game) || ![2, 3].includes(Number(game.gameStatus))) return { verified: 0, written: 0 };
  const snapshots = buildCompletedPeriodSnapshots(game).map(row => ({ ...row,
    totals: { ...row.totals, _gameStatus: Number(game.gameStatus), _verifiedDate: snapshotDate(now) } }));
  if (Number(game.gameStatus) === 3 && snapshots.length !== Number(game.period) * 2) throw new Error(`Missing verified period endings for ${game.gameId}`);
  if (!snapshots.length) return { verified: 0, written: 0 };
  const existing = await store.read(game.gameId);
  // A request started before the buzzer must not replace a reconciled final.
  const changed = snapshots.filter(row => {
    const old = existing.find(item => Number(item.period) === row.period && String(item.team_id) === String(row.team_id));
    if (old?.totals?._gameStatus === 3 && row.totals._gameStatus !== 3) return false;
    return !old || Object.keys(row.totals).length !== Object.keys(old.totals || {}).length
      || Object.keys(row.totals).some(key => row.totals[key] !== old.totals?.[key]);
  });
  const changedPeriods = new Set(changed.map(row => row.period));
  const batch = snapshots.filter(row => changedPeriods.has(row.period));
  const written = batch.length ? await store.write(batch) : 0;
  return { verified: snapshots.length, written };
}

export async function runTrackedPeriodCapture({ fetchScoreboard, fetchGame, store, now = Date.now() }) {
  const report = { capture: 'tracked-period-snapshots', checkedAt: new Date(now).toISOString(), games: [], errors: [] };
  const games = new Map();
  const dates = [...new Set([snapshotDate(now), snapshotDate(now - 86400000)])];
  await Promise.all(dates.flatMap(date => ['00', '20'].map(async league => {
    try {
      for (const game of await fetchScoreboard(date, league)) {
        if (isTrackedSnapshotGame(game) && [2, 3].includes(Number(game.gameStatus))) games.set(String(game.gameId), game);
      }
    } catch (e) { report.errors.push({ date, league, message: e.message }); }
  })));
  // Only these two teams are eligible, and no more than two games per team/day.
  if (games.size > 8) throw new Error('Unexpected tracked-game discovery count');
  await Promise.all([...games].map(async ([gameId, card]) => {
    try {
      if (Number(card.gameStatus) === 3 && finalSnapshotsCurrent(await store.read(gameId), card, now)) {
        report.games.push({ gameId, cached: true }); return;
      }
      const game = await fetchGame(gameId);
      if (String(game.gameId) !== gameId || !isTrackedSnapshotGame(game)) throw new Error('Tracked game identity mismatch');
      report.games.push({ gameId, ...await captureTrackedPeriodSnapshots(game, store, now) });
    } catch (e) { report.errors.push({ gameId, message: e.message }); }
  }));
  return report;
}
