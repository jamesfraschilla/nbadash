import { DOMParser } from 'npm:@xmldom/xmldom@0.9.12';

import { parseHustleEventXml } from './nbaHustleParser.js';
export const parseNbaHustleEvents = (xml: string, game: any) => parseHustleEventXml(xml, game, DOMParser);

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
  let result = game;
  for (const side of ['home', 'away']) {
    const box = game.boxScore?.[side];
    const candidates = events.filter(e => String(e.teamId) === String(box?.teamId));
    const counts = new Map<string, number>();
    for (const e of candidates) counts.set(String(e.personId), (counts.get(String(e.personId)) || 0) + 1);
    // A separately published NBA event list can expose an incomplete hustle
    // box (including explicit false zeros). Do not keep calling those known
    // conflicting values official. An incomplete event list with fewer events
    // cannot, by itself, disprove a larger published count.
    if ((box?.players || []).some((p: any) => Number.isInteger(p.deflections)
        && (counts.get(String(p.personId)) || 0) > p.deflections)) {
      const cleanBox = { ...box, totals: { ...box.totals }, players: box.players.map((p: any) => {
        const clean = { ...p }; delete clean.deflections; return clean;
      }) };
      delete cleanBox.totals.deflections;
      const stats = { ...result.teamStats?.[side], advancedStats: { ...result.teamStats?.[side]?.advancedStats } };
      delete stats.advancedStats.deflections;
      result = { ...result, boxScore: { ...result.boxScore, [side]: cleanBox }, teamStats: { ...result.teamStats, [side]: stats },
        nbaHustle: { ...result.nbaHustle, conflicts: [...(result.nbaHustle?.conflicts || []), side] } };
      continue;
    }
    // Check individual identities and counts against the separately validated
    // NBA hustle box score before declaring this team's clip list complete.
    if (Number.isInteger(box?.totals?.deflections) && box.totals.deflections === candidates.length
        && (box.players || []).every((p: any) => (counts.get(String(p.personId)) || 0) === (p.deflections ?? 0))) verified.push(...candidates);
  }
  return verified.length ? { ...result, nbaHustleEvents: { gameId: game.gameId, source: 'nba-hustlestats', deflections: verified } } : result;
}
