import { DOMParser } from 'npm:@xmldom/xmldom@0.9.12';

export function parseNbaHustleEvents(xml: string, game: any) {
  if (typeof xml !== 'string' || xml.length > 2_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  try {
    const doc = new DOMParser({ onError: () => { throw new Error('Invalid hustle XML'); } }).parseFromString(xml, 'application/xml');
    const root = doc.documentElement;
    if (root?.tagName !== 'HustleStatsEvents' || root.getAttribute('GameID') !== game.gameId) return null;
    const teams = new Map(['home', 'away'].map(side => [String(game[`${side}Team`]?.teamId), new Set((game.boxScore?.[side]?.players || []).map((p: any) => String(p.personId)))]));
    const unique = new Map<string, any>();
    for (const node of Array.from(root.getElementsByTagName('Event'))) {
      // Provider EventType 484 is a deflection; the published description and
      // aggregate hustle counts independently confirm the type for this feed.
      if (node.getAttribute('EventType') !== '484') continue;
      const id = node.getAttribute('EventNumber'), personId = node.getAttribute('PlayerID'), teamId = node.getAttribute('TeamID');
      const rawPeriod = node.getAttribute('Period'), rawClock = node.getAttribute('GameClock');
      if (!/^\d+$/.test(id || '') || !/^[1-9]\d*$/.test(personId || '') || !teams.get(teamId)?.has(personId)
          || !/^\d+$/.test(rawPeriod || '') || !/^\d+$/.test(rawClock || '')) return null;
      const period = Number(rawPeriod), seconds = Number(rawClock) / 10;
      if (period < 1 || period > 20 || seconds > (period > 4 ? 300 : 720)) return null;
      const remaining = String(Number((seconds % 60).toFixed(1))).split('.');
      const clock = `${Math.floor(seconds / 60)}:${remaining[0].padStart(2, '0')}${remaining[1] ? `.${remaining[1]}` : ''}`;
      const event = { id: `nba-hustle:${id}`, personId: Number(personId), teamId: Number(teamId), period, seconds, clock,
        actionType: 'deflection', description: node.getAttribute('Description') || 'Deflection', validTiming: true };
      if (unique.has(id) && JSON.stringify(unique.get(id)) !== JSON.stringify(event)) return null;
      unique.set(id, event);
    }
    return [...unique.values()];
  } catch { return null; }
}

export async function fetchNbaHustleEvents(game: any, apiKey: string, fetcher = fetch) {
  if (!apiKey || !/^00\d{8}$/.test(game?.gameId || '') || Number(game.gameStatus) !== 3 || game.segmentDataQuality) return null;
  try {
    const response = await fetcher(`https://api.nba.com/v0/api/hustlestats/${game.gameId}_HustleStatsGameEvents.xml`, {
      headers: { Accept: 'application/xml', 'X-NBA-Api-Key': apiKey }, signal: AbortSignal.timeout(4000),
    });
    return response.ok ? parseNbaHustleEvents(await response.text(), game) : null;
  } catch { return null; }
}

export function applyNbaHustleEvents(game: any, events: any[] | null) {
  if (!events) return game;
  const verified = [];
  for (const side of ['home', 'away']) {
    const box = game.boxScore?.[side];
    const candidates = events.filter(e => String(e.teamId) === String(box?.teamId));
    const counts = new Map<string, number>();
    for (const e of candidates) counts.set(String(e.personId), (counts.get(String(e.personId)) || 0) + 1);
    // Check individual identities and counts against the separately validated
    // NBA hustle box score before declaring this team's clip list complete.
    if (Number.isInteger(box?.totals?.deflections) && box.totals.deflections === candidates.length
        && (box.players || []).every((p: any) => (counts.get(String(p.personId)) || 0) === (p.deflections ?? 0))) verified.push(...candidates);
  }
  return verified.length ? { ...game, nbaHustleEvents: { gameId: game.gameId, source: 'nba-hustlestats', deflections: verified } } : game;
}
