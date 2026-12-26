// Versioned coaching kickaheads, derived exclusively from NBA pass tracking.
// Thresholds are shared across every game/team; no game-specific corrections.
export const KICKAHEAD_VERSION = 1;
export const KICKAHEAD_RULE = Object.freeze({ maxSeconds: 6, minForwardFeet: 12, minOriginBasketFeet: 35 });
const instant = value => /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(String(value || '')) ? Date.parse(value) : NaN;
const identity = value => /^[1-9]\d*$/.test(String(value || '')) ? String(value) : '';
const location = value => Array.isArray(value) && value.length >= 2 && value.slice(0, 2).every(Number.isFinite)
  && Math.abs(value[0]) <= 660 && Math.abs(value[1]) <= 420;

export function kickaheadSnapshot(game) {
  return JSON.stringify({ gameId: String(game.gameId), status: Number(game.gameStatus), period: Number(game.period),
    teams: ['home', 'away'].map(side => ({ id: String(game[`${side}Team`]?.teamId), points: game.boxScore?.[side]?.totals?.points,
      players: (game.boxScore?.[side]?.players || []).map(p => String(p.personId)).sort() })) });
}

export function classifyKickaheads(game, passes) {
  const roster = new Map(['home', 'away'].flatMap(side => (game.boxScore?.[side]?.players || [])
    .map(p => [identity(p.personId), identity(game[`${side}Team`]?.teamId)])));
  const unique = new Map();
  let invalid = 0, incomplete = 0;
  for (const p of passes || []) {
    if (String(p.gameId) !== String(game.gameId)) { invalid++; continue; }
    if (!identity(p.receiverId) || !p.receiveUTCTime) { incomplete++; continue; }
    const playerId = identity(p.passerId), receiverId = identity(p.receiverId), teamId = identity(p.teamId);
    const time = instant(p.passUTCTime), received = instant(p.receiveUTCTime), start = instant(p.possStartTimeUTC);
    if (!playerId || playerId === receiverId || roster.get(playerId) !== teamId || roster.get(receiverId) !== teamId
        || !Number.isInteger(p.period) || p.period < 1 || p.period > Number(game.period)
        || !Number.isFinite(time) || !Number.isFinite(received) || received < time || !Number.isFinite(start) || start > time
        || !location(p.passLocation) || !location(p.receiveLocation) || typeof p.attackingPositiveX !== 'boolean'
        || !Number.isFinite(p.passDistBasket) || p.passDistBasket < 0 || p.passDistBasket > 120
        || typeof p.gcRunning !== 'boolean' || typeof p.inboundPassFlag !== 'boolean') { invalid++; continue; }
    const id = `${p.period}:${playerId}:${p.passUTCTime}:${receiverId}`;
    unique.set(id, { ...p, id, time, playerId, receiverId, teamId, elapsed: (time - start) / 1000,
      forwardFeet: (p.receiveLocation[0] - p.passLocation[0]) * (p.attackingPositiveX ? 1 : -1) / 12,
      receiveCourtX: p.receiveLocation[0] * (p.attackingPositiveX ? 1 : -1) });
  }
  const events = [];
  for (const p of unique.values()) {
    // Live completed passes only, including the provider-tagged baseline.
    if (!p.gcRunning || p.inboundPassFlag || p.handOffFlag) continue;
    const expanded = p.elapsed <= KICKAHEAD_RULE.maxSeconds && p.forwardFeet >= KICKAHEAD_RULE.minForwardFeet
      && p.passDistBasket >= KICKAHEAD_RULE.minOriginBasketFeet && p.receiveCourtX >= 0;
    if (!p.pitchAheadFlag && !expanded) continue;
    events.push({ id: p.id, personId: Number(p.playerId), receiverId: Number(p.receiverId), teamId: Number(p.teamId),
      period: p.period, clock: p.gameClockTime, timeActual: p.passUTCTime,
      forwardFeet: Number(p.forwardFeet.toFixed(3)), secondsAfterPossessionStart: Number(p.elapsed.toFixed(3)),
      originBasketFeet: p.passDistBasket, reason: p.pitchAheadFlag ? 'nba-pitch-ahead' : 'advance-pass' });
  }
  return { events: events.sort((a,b) => instant(a.timeActual) - instant(b.timeActual)),
    coverage: { rawPasses: passes?.length || 0, completedPasses: unique.size, incompletePasses: incomplete, invalidPasses: invalid },
    passes: [...unique.values()] };
}

export function createKickaheadReport(game, passes, download) {
  const result = classifyKickaheads(game, passes);
  if (Number(game.gameStatus) !== 3 || !Number.isInteger(game.period) || !result.coverage.completedPasses || result.coverage.invalidPasses
      || download?.status !== 200 || !['eof', 'idle'].includes(download.reason) || download.trailingBytes !== 0
      || download.records !== passes.length) return null;
  const teams = {};
  for (const side of ['home', 'away']) {
    const id = String(game[`${side}Team`]?.teamId), periods = {};
    for (let period = 1; period <= game.period; period++) {
      if (!result.passes.some(p => p.teamId === id && p.period === period)) return null;
      periods[period] = result.events.filter(e => String(e.teamId) === id && e.period === period).length;
    }
    teams[id] = { total: Object.values(periods).reduce((sum, n) => sum+n, 0), periods };
  }
  return { gameId: String(game.gameId), version: KICKAHEAD_VERSION, source: 'nba-tracking-kickaheads', rule: KICKAHEAD_RULE,
    checkedAt: new Date().toISOString(), snapshot: kickaheadSnapshot(game), coverage: result.coverage, teams, events: result.events };
}

export function validateKickaheadReport(game, report) {
  if (!report || report.gameId !== String(game.gameId) || report.source !== 'nba-tracking-kickaheads'
      || report.version !== KICKAHEAD_VERSION || report.snapshot !== kickaheadSnapshot(game)
      || Object.keys(report.rule || {}).length !== Object.keys(KICKAHEAD_RULE).length
      || !Object.entries(KICKAHEAD_RULE).every(([key, value]) => report.rule?.[key] === value) || !Array.isArray(report.events)
      || report.coverage?.invalidPasses !== 0 || !(report.coverage?.completedPasses > 0)
      || new Set(report.events.map(e => e.id)).size !== report.events.length) return false;
  const roster = new Map(['home', 'away'].flatMap(side => (game.boxScore?.[side]?.players || [])
    .map(p => [String(p.personId), String(game[`${side}Team`]?.teamId)])));
  if (report.events.some(e => !e.id || !Number.isFinite(instant(e.timeActual)) || !Number.isInteger(e.period)
    || e.period < 1 || e.period > game.period || roster.get(String(e.personId)) !== String(e.teamId)
    || roster.get(String(e.receiverId)) !== String(e.teamId))) return false;
  for (const side of ['home', 'away']) {
    const id = String(game[`${side}Team`]?.teamId), team = report.teams?.[id];
    if (!Number.isInteger(team?.total) || team.total !== report.events.filter(e => String(e.teamId) === id).length) return false;
    for (let period = 1; period <= game.period; period++) if (team.periods?.[period]
      !== report.events.filter(e => String(e.teamId) === id && e.period === period).length) return false;
  }
  return true;
}
