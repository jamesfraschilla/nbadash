import { segmentPeriods } from './segmentStats.js';

const typeOf = a => String(a?.actionType || '').toLowerCase();
const subOf = a => String(a?.subType || '').toLowerCase();
const teamOf = value => String(value ?? '');
const admin = a => ['timeout', 'substitution', 'period', 'game', 'status', 'memo', 'instantreplay'].includes(typeOf(a));
const shot = a => ['2pt', '3pt'].includes(typeOf(a)) && a.isFieldGoal !== 0 && ['made', 'missed'].includes(String(a.shotResult).toLowerCase());
const turnover = a => typeOf(a) === 'turnover' || (typeOf(a) === 'heave' && (a.qualifiers || []).includes('fromturnover'));
const made = a => String(a.shotResult).toLowerCase() === 'made';
const shootingFoul = a => typeOf(a) === 'foul' && /shooting/i.test(a.descriptor || a.description || '');
const technical = a => /technical|defensive.?3.?second/i.test([a.descriptor, a.subType, a.description, ...(a.qualifiers || [])].join(' '));
const deadBall = a => (a.qualifiers || []).some(q => /deadball|non.?live/i.test(q));
export const supermanActionId = a => Number.isSafeInteger(Number(a?.actionNumber)) && a?.actionNumber != null ? String(a.actionNumber) : null;
function clock(a) {
  const text = String(a.clock || '');
  const iso = /^PT(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(text);
  if (iso) return Number(iso[1] || 0) * 60 + Number(iso[2] || 0);
  const parts = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(text);
  return parts ? Number(parts[1] || 0) * 60 + Number(parts[2]) : null;
}
function freeThrowOrder(a) {
  const text = [a.subType, a.description].join(' ');
  const match = /([1-3])\s*(?:of|\/)\s*([1-3])/i.exec(text);
  return match ? { attempt: Number(match[1]), total: Number(match[2]) } : null;
}
const sameClock = (a, b) => Number(a?.period) === Number(b?.period) && clock(a) != null && clock(a) === clock(b);

// Build from the complete feed before any wheel, reverse-order or segment
// filters. A terminal rebound/steal belongs to the possession it ends, even
// when NBA's ownership field already names the new offense.
export function buildSupermanPossessions(game) {
  const teams = [teamOf(game?.homeTeam?.teamId), teamOf(game?.awayTeam?.teamId)];
  const valid = id => id && teams.includes(id);
  const other = id => teams.find(t => t !== id);
  const byAction = new Map(), possessions = [], unique = new Map();
  for (const a of game?.playByPlayActions || []) {
    const id = supermanActionId(a);
    if (id != null) unique.set(id, a);
  }
  const actions = [...unique.values()].sort((a, b) => Number(a.period) - Number(b.period)
    || (clock(a) != null && clock(b) != null ? clock(b) - clock(a) : 0)
    || Number(a.orderNumber ?? a.actionNumber) - Number(b.orderNumber ?? b.actionNumber));
  let current = null;
  const finish = () => {
    if (!current) return;
    const anchor = current.actions.find(a => shot(a) || shootingFoul(a) || turnover(a) || (typeOf(a) === 'freethrow' && !technical(a)))
      || current.actions.find(a => !admin(a));
    if (anchor && current.actions.some(a => shot(a) || shootingFoul(a) || turnover(a) || (typeOf(a) === 'freethrow' && !technical(a)))) {
      const possession = { ...current, anchorActionNumber: Number(anchor.actionNumber),
        key: `${current.defendingTeamId}:${anchor.actionNumber}`, complete: Boolean(current.terminal) };
      possessions.push(possession);
      for (const a of current.actions) if (!admin(a)) byAction.set(supermanActionId(a), possession);
    }
    current = null;
  };
  for (const a of actions) {
    const type = typeOf(a), sub = subOf(a), actor = teamOf(a.teamId), supplied = teamOf(a.possession);
    if (current && Number(a.period) !== current.period) finish();
    if (type === 'period' && sub === 'end') { if (current) { current.terminal ||= 'period'; finish(); } continue; }
    if (admin(a)) { if (current) current.actions.push(a); continue; }
    const isTech = technical(a);
    const rebound = type === 'rebound', defensiveRebound = rebound && sub === 'defensive' && !deadBall(a);
    const steal = type === 'steal';
    let owner = shot(a) || turnover(a) ? actor
      : shootingFoul(a) && valid(actor) ? other(actor)
      : rebound && sub === 'offensive' && valid(actor) ? actor
      : (defensiveRebound || steal || type === 'block') && valid(actor) ? other(actor)
      : valid(supplied) ? supplied : current?.offenseTeamId;
    // Technical FTs do not change ball control or end a possession.
    if (type === 'freethrow' && isTech) owner = current?.offenseTeamId || (valid(supplied) ? supplied : null);
    if (!valid(owner)) continue;
    if (current?.terminal) {
      const previous = current.actions.findLast(p => !admin(p));
      const andOne = current.terminal === 'made' && sameClock(previous, a) && owner === current.offenseTeamId
        && ((shootingFoul(a) && (a.qualifiers || []).includes('1freethrow'))
          || (type === 'freethrow' && freeThrowOrder(a)?.total === 1 && !isTech));
      const stealCompanion = current.terminal === 'turnover' && owner === current.offenseTeamId && sameClock(previous, a)
        && ((steal && typeOf(previous) === 'turnover') || (type === 'turnover' && typeOf(previous) === 'steal'));
      if (andOne) current.terminal = null;
      else if (!stealCompanion && !(type === 'freethrow' && isTech)) finish();
    }
    if (current && owner !== current.offenseTeamId) finish();
    if (!current) current = { gameId: String(game.gameId), period: Number(a.period), offenseTeamId: owner,
      defendingTeamId: other(owner), actions: [], terminal: null };
    current.actions.push(a);
    if (shot(a) && made(a)) current.terminal = 'made';
    if (turnover(a)) current.terminal = 'turnover';
    if (defensiveRebound) current.terminal = 'rebound';
    if (steal) current.terminal = 'turnover';
    if (type === 'freethrow' && !isTech) {
      const order = freeThrowOrder(a);
      if (order && order.attempt === order.total && made(a)) current.terminal = 'free-throw';
    }
  }
  if (current && Number(game?.gameStatus) === 3) current.terminal ||= 'final';
  finish();
  return { gameId: String(game?.gameId || ''), possessions, byAction };
}

export function supermanDefendingTeam(game) {
  const teams = [game?.homeTeam, game?.awayTeam].filter(Boolean);
  return teams.find(t => String(t.teamId) === '1610612764')
    || teams.find(t => t.teamTricode === 'CCG' || /capital city|go-go/i.test(t.teamName || '')) || null;
}

// Tags resolve back through their source action, allowing a corrected feed to
// move a possession boundary without double-counting two old anchors.
export function taggedSupermanPossessions(index, tags, teamId, segment = 'all') {
  const selected = new Map(), include = segmentPeriods(segment);
  for (const tag of tags || []) {
    if (String(tag.game_id) !== index.gameId || tag.active === false || String(tag.defending_team_id) !== String(teamId)) continue;
    const possession = index.byAction.get(String(tag.anchor_action_number));
    if (possession && possession.defendingTeamId === String(teamId) && include(possession.period)) selected.set(possession.key, possession);
  }
  return [...selected.values()];
}

export function summarizeSuperman(possessions) {
  let points = 0, threesMade = 0, threesAttempted = 0, defensiveRebounds = 0, misses = 0, turnovers = 0;
  for (const p of possessions) {
    const actions = p.actions, weightedFts = new Set();
    for (let i = 0; i < actions.length; i++) {
      const foul = actions[i];
      if (!shootingFoul(foul) || teamOf(foul.teamId) !== p.defendingTeamId) continue;
      const previous = actions.slice(0, i).findLast(a => shot(a) && made(a) && sameClock(a, foul)
        && teamOf(a.teamId) === p.offenseTeamId && (!foul.foulDrawnPersonId || String(foul.foulDrawnPersonId) === String(a.personId)));
      const qualifiers = foul.qualifiers || [];
      const value = previous ? 1 : qualifiers.includes('3freethrow') ? 3 : qualifiers.includes('2freethrow') ? 2 : null;
      if (!value) continue;
      points += value === 1 ? 0.75 : value === 3 ? 2.3 : 1.5;
      for (let j = i + 1; j < actions.length; j++) {
        const a = actions[j];
        if (admin(a) || technical(a)) continue;
        if (typeOf(a) !== 'freethrow' || teamOf(a.teamId) !== p.offenseTeamId) break;
        if (foul.foulDrawnPersonId && String(a.personId) !== String(foul.foulDrawnPersonId)) break;
        weightedFts.add(supermanActionId(a));
        const order = freeThrowOrder(a);
        if (order?.attempt === order?.total) break;
      }
    }
    let lastMiss = null;
    for (const a of actions) {
      const type = typeOf(a), actor = teamOf(a.teamId);
      if (shot(a) && actor === p.offenseTeamId) {
        if (type === '3pt') { threesAttempted++; if (made(a)) threesMade++; }
        if (made(a)) { points += type === '3pt' ? 3 : 2; lastMiss = null; }
        else { misses++; lastMiss = 'fg'; }
      }
      if (type === 'freethrow' && actor === p.offenseTeamId) {
        if (made(a) && !weightedFts.has(supermanActionId(a))) points++;
        if (!technical(a)) lastMiss = made(a) ? null : 'ft';
      }
      if (turnover(a) && actor === p.offenseTeamId) turnovers++;
      if (type === 'rebound' && !deadBall(a)) {
        if (subOf(a) === 'defensive' && actor === p.defendingTeamId && lastMiss === 'fg' ) defensiveRebounds++;
        lastMiss = null;
      }
    }
  }
  const count = possessions.length;
  return { possessions: count, points: Number(points.toFixed(4)), ppp: count ? points / count : null,
    threesMade, threesAttempted, defensiveRebounds, missedFieldGoals: misses, drebPercent: misses ? defensiveRebounds / misses * 100 : null,
    turnovers, tovPercent: count ? turnovers / count * 100 : null };
}
