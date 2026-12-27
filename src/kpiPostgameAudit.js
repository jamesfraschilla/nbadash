const fields = ['reboundsDefensive', 'reboundsOffensive', 'assists', 'turnovers', 'steals', 'blocks'];
// Independent event recount for the six traditional NBA KPI categories. Team
// rebounds/turnovers are excluded because KPI rows represent individual players.
export function auditTraditionalKpiCounts(game) {
  if (Number(game?.gameStatus) !== 3 || game.segmentDataQuality || !Array.isArray(game.playByPlayActions)) return null;
  const players = new Map(['home', 'away'].flatMap(side => (game.boxScore?.[side]?.players || []).map(p =>
    [String(p.personId), { player: p, teamId: String(game[`${side}Team`]?.teamId), counts: Object.fromEntries(fields.map(f => [f, 0])) }])));
  const seen = new Set(), duplicateActions = [];
  for (const action of game.playByPlayActions) {
    if (seen.has(action.actionNumber)) { duplicateActions.push(action.actionNumber); continue; }
    seen.add(action.actionNumber);
    const own = players.get(String(action.personId));
    if (own && own.teamId === String(action.teamId)) {
      const field = action.actionType === 'rebound' ? ({ offensive: 'reboundsOffensive', defensive: 'reboundsDefensive' })[action.subType]
        : ({ turnover: 'turnovers', steal: 'steals', block: 'blocks' })[action.actionType];
      if (field) own.counts[field]++;
    }
    if (['2pt', '3pt'].includes(action.actionType) && action.shotResult === 'Made') {
      const assist = players.get(String(action.assistPersonId));
      if (assist?.teamId === String(action.teamId)) assist.counts.assists++;
    }
  }
  const mismatches = [], rows = [];
  for (const [id, { player, teamId, counts }] of players) {
    const compared = fields.filter(field => Number.isInteger(player[field]));
    for (const field of compared) if (player[field] !== counts[field]) mismatches.push({ personId: id, name: player.name,
      teamId, field, box: player[field], playByPlay: counts[field] });
    rows.push({ personId: id, name: player.name, teamId, box: Object.fromEntries(compared.map(f => [f, player[f]])), playByPlay: counts });
  }
  return { checks: rows.reduce((n, r) => n + Object.keys(r.box).length, 0), mismatches, duplicateActions, rows };
}

// Calendar dates are NBA/Eastern dates, including DST; no rolling 24-hour
// cutoff that could accidentally exclude last night's midnight-dated fixture.
export function previousNbaDate(now = new Date()) {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return new Date(Date.parse(date + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
}
