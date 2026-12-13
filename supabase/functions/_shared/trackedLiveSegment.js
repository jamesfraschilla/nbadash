import { aggregateSegmentStats } from '../../../src/segmentStats.js';
import { buildCompletedPeriodSnapshots } from '../../../src/periodSnapshotTotals.js';
import { isTrackedSnapshotGame } from './trackedPeriodSnapshots.js';
const segments = { Q1: 'q1', Q2: 'q2', Q3: 'q3', Q4: 'q4', '1H': 'first-half', '2H': 'second-half', 'Q1-Q3': 'q1-q3' };

// Live NBA advanced/period box scores are not promised by the provider. Use
// validated event-derived segments now; the official postgame path is unchanged.
export function trackedLiveSegment(game, requested) {
  if (!isTrackedSnapshotGame(game) || Number(game.gameStatus) !== 2) return game;
  const segment = segments[String(requested).toUpperCase()];
  if (!segment) throw new Error('Unsupported live game segment');
  const verified = buildCompletedPeriodSnapshots(game);
  const players = ['home', 'away'].flatMap(side => (game.boxScore?.[side]?.players || []).map(p => ({ ...p, teamId: game[`${side}Team`].teamId })));
  const derived = aggregateSegmentStats({ gameId: game.gameId, actions: game.playByPlayActions, segment,
    homeTeam: game.homeTeam, awayTeam: game.awayTeam, basePlayers: players, minutesData: null,
    currentPeriod: game.period, currentClock: game.gameClock, isLive: true });
  return { ...game, teamStats: { home: {}, away: {} },
    feedAvailability: { ...game.feedAvailability, officialPossessions: false },
    segmentDataQuality: { source: 'play-by-play', live: true, officialPossessions: false,
      verifiedPeriods: [...new Set(verified.map(row => row.period))] },
    boxScore: Object.fromEntries(['home', 'away'].map(side => [side, { ...game.boxScore[side],
      totals: derived.teamTotals[game[`${side}Team`].teamId],
      players: game.boxScore[side].players.map(p => ({ personId: p.personId, firstName: p.firstName, familyName: p.familyName,
        jerseyNum: p.jerseyNum, position: p.position, ...(derived.playerMap.get(p.personId) || {}) })),
    }])) };
}
