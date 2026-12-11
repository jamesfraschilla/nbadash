// These columns are NBA-owned even when an XML supplies conflicting values.
// null means the exact requested statistic is not exposed by the verified API.
export const NBA_KPI_FIELDS = {
  finishingPossessions: { dreb: 'reboundsDefensive', oreb: 'reboundsOffensive' },
  creatingAdvantages: { assists: 'assists', sp: 'assistOpportunities', ha: null, turnovers: 'turnovers' },
  defensiveActivity: { steals: 'steals', blocks: 'blocks' },
};

const id = value => /^\d+$/.test(String(value ?? '')) ? String(value) : '';
const count = value => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;

// Row membership and labels belong to the report. The XML adapter must resolve
// nbaPlayerId explicitly; an XML row ID or a similar surname is not an NBA ID.
// Totals cover those report players, without adding team/dead-ball rebounds.
export function applyOfficialKpiStats(report = {}, game, gameId) {
  const verified = Boolean(gameId && String(game?.gameId) === String(gameId)
    && game?.feedAvailability?.source === 'nba-api'
    && Number(game?.gameStatus) >= 2 && !game?.segmentDataQuality);
  const teamId = id(report.teamId) || '1610612764';
  const side = verified ? ['home', 'away'].find(side =>
    id(game?.[`${side}Team`]?.teamId) === teamId && id(game?.boxScore?.[side]?.teamId) === teamId) : undefined;
  const players = new Map();
  for (const player of game?.boxScore?.[side]?.players || []) {
    const playerId = id(player.personId);
    if (playerId) players.set(playerId, player);
  }
  const result = { ...report };
  for (const [section, fields] of Object.entries(NBA_KPI_FIELDS)) {
    const data = report[section] || {};
    const rows = (Array.isArray(data.rows) ? data.rows : []).map(row => {
      const values = { ...row.values };
      const player = players.get(id(row.nbaPlayerId));
      for (const [key, field] of Object.entries(fields)) values[key] = field ? count(player?.[field]) : undefined;
      return { ...row, values };
    });
    const totals = { ...data.totals };
    const seasonAverage = { ...data.seasonAverage };
    const uniquePlayers = new Set(rows.map(row => id(row.nbaPlayerId)));
    for (const key of Object.keys(fields)) {
      const complete = rows.length > 0 && uniquePlayers.size === rows.length
        && rows.every(row => row.values[key] !== undefined);
      totals[key] = complete ? rows.reduce((sum, row) => sum + row.values[key], 0) : undefined;
      // Season scope/mapping has not been specified. Never borrow XML averages.
      seasonAverage[key] = undefined;
    }
    result[section] = { ...data, rows, totals, seasonAverage };
  }
  return result;
}
