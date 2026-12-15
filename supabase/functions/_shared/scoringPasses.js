// Scoring-pass opportunities are event-derived, not Potential Assists - Assists.
// Made baskets and their hockey passes remain in AST/HA and are excluded here.
export const SCORING_PASS_VERSION = 1;
export const SCORING_PASS_CATEGORIES = ['primaryFg', 'primaryFt', 'secondaryFg', 'secondaryFt'];
const instant = value => /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(String(value || '')) ? Date.parse(value) : NaN;
const identity = value => /^[1-9]\d*$/.test(String(value || '')) ? String(value) : '';
const shot = action => ['2pt', '3pt'].includes(action.actionType);
const boundary = action => shot(action) || ['turnover', 'rebound', 'foul', 'violation', 'timeout', 'period', 'jumpball'].includes(action.actionType);

function deduplicate(rows, key) {
  const unique = new Map();
  for (const row of rows) {
    const id = key(row);
    if (id) unique.set(id, row);
  }
  return [...unique.values()];
}

// Normalize only exact official-event joins. A clock-nearby event must never
// decide eligibility at a 1-second or 2.5-second threshold.
export function normalizeScoringPassFeeds(game, { passes = [], dribbles = [], shots = [], combined = [] } = {}) {
  const roster = new Map();
  for (const side of ['home', 'away']) for (const p of game.boxScore?.[side]?.players || []) {
    roster.set(identity(p.personId), identity(game.boxScore[side].teamId));
  }
  const actions = new Map((game.playByPlayActions || []).map(a => [String(a.actionNumber), a]));
  const precise = new Map();
  for (const message of combined) {
    if (String(message.details?.game?.id?.nbaId) !== String(game.gameId)) continue;
    for (const event of message.events || []) {
      const id = String(event.id?.ngssId || ''), action = actions.get(id);
      const time = instant(message.time?.timeUTC);
      if (!action || Number(message.time?.period) !== Number(action.period) || !Number.isFinite(time)
          || event.ngssInformation?.type !== action.actionType) continue;
      precise.set(id, time);
    }
  }
  const normalizedShots = new Map();
  for (const row of shots) {
    const id = String(row.ngssEventId || ''), action = actions.get(id);
    const time = instant(row.shotUTCTime);
    if (String(row.gameId) !== String(game.gameId) || !action || !shot(action)
        || Number(row.period) !== Number(action.period) || identity(row.shooterId) !== identity(action.personId)
        || identity(row.teamId) !== identity(action.teamId) || !Number.isFinite(time)) continue;
    normalizedShots.set(id, time);
  }
  const outcomes = [], boundaries = [];
  for (const [id, action] of actions) {
    const exactTime = normalizedShots.get(id) ?? precise.get(id);
    const time = exactTime ?? instant(action.timeActual);
    if (Number.isFinite(time) && boundary(action)) boundaries.push({ id, period: Number(action.period), time });
    if (!Number.isFinite(exactTime)) continue;
    const fg = shot(action) && ['Made', 'Missed'].includes(action.shotResult);
    const ft = action.actionType === 'foul' && action.descriptor === 'shooting'
      && (action.qualifiers || []).some(q => ['2freethrow', '3freethrow'].includes(q));
    if (!fg && !ft) continue;
    const playerId = identity(fg ? action.personId : action.foulDrawnPersonId);
    const teamId = roster.get(playerId);
    if (!teamId || (fg && teamId !== identity(action.teamId)) || (ft && teamId === identity(action.teamId))) continue;
    outcomes.push({ id, playerId, teamId, period: Number(action.period), time: exactTime,
      clock: action.clock, type: fg ? 'fg' : 'ft', made: fg && action.shotResult === 'Made' });
  }
  const validPasses = passes.filter(p => String(p.gameId) === String(game.gameId)
    && roster.get(identity(p.passerId)) === identity(p.teamId) && roster.get(identity(p.receiverId)) === identity(p.teamId)
    && identity(p.passerId) !== identity(p.receiverId)
    && Number.isInteger(p.period) && p.period > 0 && Number.isFinite(instant(p.passUTCTime))
    && instant(p.receiveUTCTime) >= instant(p.passUTCTime));
  const completedPasses = deduplicate(validPasses, p => `${p.period}:${p.passerId}:${p.passUTCTime}:${p.receiverId}`)
    .map(p => ({ id: `${p.period}:${p.passerId}:${p.passUTCTime}:${p.receiverId}`, playerId: identity(p.passerId), receiverId: identity(p.receiverId),
      teamId: identity(p.teamId), period: p.period, time: instant(p.passUTCTime), received: instant(p.receiveUTCTime), clock: p.gameClockTime }));
  const validDribbles = dribbles.filter(d => roster.get(identity(d.dribblerId)) === identity(d.teamId)
    && Number.isInteger(d.period) && d.period > 0 && Number.isFinite(instant(d.dribbleUTCTime)));
  const bounces = deduplicate(validDribbles,
  d => `${d.period}:${d.dribblerId}:${d.dribbleUTCTime}`)
    .map(d => ({ playerId: identity(d.dribblerId), period: d.period, time: instant(d.dribbleUTCTime) }));
  return { gameId: String(game.gameId), passes: completedPasses, dribbles: bounces, outcomes, boundaries,
    coverage: { officialFga: [...actions.values()].filter(shot).length, timedFga: outcomes.filter(o => o.type === 'fg').length,
      officialFtOpportunities: [...actions.values()].filter(a => a.actionType === 'foul' && a.descriptor === 'shooting'
        && (a.qualifiers || []).some(q => ['2freethrow', '3freethrow'].includes(q))).length,
      timedFtOpportunities: outcomes.filter(o => o.type === 'ft').length, passes: completedPasses.length, dribbles: bounces.length,
      invalidPassRecords: passes.length - validPasses.length, invalidDribbleRecords: dribbles.length - validDribbles.length } };
}

export function classifyScoringPasses(input) {
  const passes = [...input.passes].sort((a, b) => a.time - b.time);
  const events = [];
  const interrupted = (pass, end, outcomeId) => input.boundaries.some(b => b.id !== outcomeId
    && b.period === pass.period && b.time > pass.received && b.time < end)
    || passes.some(p => p.id !== pass.id && p.period === pass.period && p.time >= pass.received && p.time < end);
  for (const outcome of input.outcomes) {
    if (outcome.type === 'fg' && outcome.made) continue;
    const candidate = passes.filter(p => p.period === outcome.period && p.teamId === outcome.teamId
      && p.receiverId === outcome.playerId && p.received <= outcome.time).sort((a, b) => b.received - a.received)[0];
    if (!candidate || interrupted(candidate, outcome.time, outcome.id)) continue;
    const elapsed = outcome.time - candidate.received;
    const dribbles = input.dribbles.filter(d => d.period === outcome.period && d.playerId === outcome.playerId
      && d.time > candidate.received && d.time <= outcome.time).length;
    if (elapsed > 2500 || dribbles > 1) continue;
    const record = (pass, category, nextPass) => ({ id: `scoring-pass:${category}:${pass.id}`, category,
      personId: Number(pass.playerId), receiverId: Number(pass.receiverId), teamId: Number(pass.teamId), period: pass.period,
      clock: pass.clock, timeActual: new Date(pass.time).toISOString(), passId: pass.id, outcomeId: outcome.id,
      catchToOutcomeMs: elapsed, receiverDribbles: dribbles,
      ...(nextPass ? { nextPassId: nextPass.id, catchToNextPassMs: nextPass.time - pass.received } : {}) });
    events.push(record(candidate, outcome.type === 'fg' ? 'primaryFg' : 'primaryFt'));
    const prior = passes.filter(p => p.period === candidate.period && p.teamId === candidate.teamId
      && p.receiverId === candidate.playerId && p.received <= candidate.time && candidate.time - p.received <= 1000)
      .sort((a, b) => b.received - a.received)[0];
    if (prior && !interrupted(prior, candidate.time, outcome.id)) {
      events.push(record(prior, outcome.type === 'fg' ? 'secondaryFg' : 'secondaryFt', candidate));
    }
  }
  // One completed pass can yield at most one opportunity of each category.
  return deduplicate(events, e => e.id).sort((a, b) => instant(a.timeActual) - instant(b.timeActual));
}

// Bind cached decisions to the final box and event ledger. Source corrections
// invalidate the cache rather than mixing yesterday's decisions with new data.
export function scoringPassSnapshot(game) {
  return JSON.stringify({ gameId: String(game.gameId), status: Number(game.gameStatus),
    teams: ['home', 'away'].map(side => ({ teamId: String(game.boxScore?.[side]?.teamId),
      points: game.boxScore?.[side]?.totals?.points,
      players: (game.boxScore?.[side]?.players || []).map(p => [p.personId, p.minutes, p.assists, p.points]).sort((a, b) => a[0] - b[0]) })),
    actions: (game.playByPlayActions || []).filter(boundary).map(a => [a.actionNumber, a.actionType, a.period, a.clock, a.timeActual,
      a.personId, a.teamId, a.shotResult, a.descriptor, a.foulDrawnPersonId, a.qualifiers]).sort((a, b) => a[0] - b[0]) });
}

export function createScoringPassReport(game, normalized, downloads) {
  const c = normalized.coverage;
  const periods = [...new Set((game.playByPlayActions || []).filter(shot).map(a => Number(a.period)))];
  // All official FGAs and missed-shot shooting fouls need exact tracking joins.
  // A capped/truncated read or a feed missing an entire period is not a zero.
  if (Number(game.gameStatus) !== 3 || game.segmentDataQuality || normalized.gameId !== String(game.gameId)
      || c.officialFga === 0 || c.officialFga !== c.timedFga || c.officialFtOpportunities !== c.timedFtOpportunities
      || c.invalidPassRecords !== 0 || c.invalidDribbleRecords !== 0
      || !['passes', 'dribbles', 'shots', 'combined'].every(name => downloads?.[name]?.status === 200
        && ['eof', 'idle'].includes(downloads[name].reason) && downloads[name].trailingBytes === 0)
      || !periods.every(period => normalized.passes.some(p => p.period === period) && normalized.dribbles.some(d => d.period === period))) return null;
  return { gameId: String(game.gameId), version: SCORING_PASS_VERSION, source: 'nba-tracking-scoring-passes',
    checkedAt: new Date().toISOString(), snapshot: scoringPassSnapshot(game), coverage: c,
    events: classifyScoringPasses(normalized) };
}

export function applyScoringPassReport(game, report) {
  if (!report || report.version !== SCORING_PASS_VERSION || report.source !== 'nba-tracking-scoring-passes'
      || report.gameId !== String(game.gameId) || Number(game.gameStatus) !== 3 || game.segmentDataQuality
      || report.snapshot !== scoringPassSnapshot(game) || !Array.isArray(report.events)) return game;
  const roster = new Map(['home', 'away'].flatMap(side => (game.boxScore?.[side]?.players || [])
    .map(p => [String(p.personId), String(game.boxScore[side].teamId)])));
  if (new Set(report.events.map(e => e.id)).size !== report.events.length || report.events.some(e =>
    !SCORING_PASS_CATEGORIES.includes(e.category) || roster.get(String(e.personId)) !== String(e.teamId)
    || !Number.isFinite(instant(e.timeActual)))) return game;
  const boxScore = { ...game.boxScore };
  for (const side of ['home', 'away']) {
    const box = boxScore[side]; if (!box) continue;
    boxScore[side] = { ...box, players: box.players.map(p => ({ ...p,
      scoringPasses: report.events.filter(e => String(e.personId) === String(p.personId)).length })) };
  }
  return { ...game, boxScore, nbaScoringPasses: { gameId: report.gameId, version: report.version,
    source: report.source, coverage: report.coverage, checkedAt: report.checkedAt, events: report.events } };
}

export async function fetchScoringPassReport(game, url, key, fetcher = fetch) {
  if (!url || !key || Number(game.gameStatus) !== 3 || game.segmentDataQuality) return null;
  try {
    const response = await fetcher(`${url.replace(/\/$/, '')}/rest/v1/nba_scoring_passes?game_id=eq.${encodeURIComponent(game.gameId)}&source_version=eq.${SCORING_PASS_VERSION}&select=report&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Accept-Profile': 'public' }, signal: AbortSignal.timeout(1200), redirect: 'error',
    });
    return response.ok ? (await response.json())?.[0]?.report || null : null;
  } catch { return null; }
}
