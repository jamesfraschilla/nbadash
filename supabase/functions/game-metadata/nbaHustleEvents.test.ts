import { assertEquals } from 'jsr:@std/assert';
import { parseNbaHustleEvents, fetchNbaHustleEvents, applyNbaHustleEvents } from './nbaHustleEvents.ts';
const game = { gameId: '0022601218', gameStatus: 3, homeTeam: { teamId: 1 }, awayTeam: { teamId: 2 },
  boxScore: { home: { teamId: 1, totals: { deflections: 1 }, players: [{ personId: 11, deflections: 1 }, { personId: 12, deflections: 0 }] },
    away: { teamId: 2, totals: { deflections: 1 }, players: [{ personId: 21, deflections: 1 }] } } };
const xml = `<HustleStatsEvents GameID="0022601218"><Event EventNumber="2027" EventType="484" Period="1" GameClock="7150" PlayerID="11" TeamID="1" Description="Deflection &amp; recovery" /><Event EventNumber="2028" EventType="484" Period="5" GameClock="2995" PlayerID="21" TeamID="2" Description="Deflection" /><Event EventNumber="9" EventType="483" Period="1" GameClock="6580" PlayerID="11" TeamID="1" /></HustleStatsEvents>`;
Deno.test('official hustle event clocks are tenths of seconds, including overtime; only deflections are exposed', async () => {
  const events = await fetchNbaHustleEvents(game, 'key', (url, init) => {
    assertEquals(String(url), 'https://api.nba.com/v0/api/hustlestats/0022601218_HustleStatsGameEvents.xml');
    assertEquals(new Headers(init?.headers).get('X-NBA-Api-Key'), 'key');
    return Promise.resolve(new Response(xml));
  });
  assertEquals(events?.length, 2); assertEquals(events?.[0].clock, '11:55'); assertEquals(events?.[1].clock, '4:59.5');
  assertEquals(events?.[0].description, 'Deflection & recovery');
  const result = applyNbaHustleEvents(game, events);
  assertEquals(result.nbaHustleEvents.deflections.length, 2);
  assertEquals(Object.hasOwn(game, 'nbaHustleEvents'), false);
});
Deno.test('wrong game/team/player, invalid clocks, duplicate conflicts, malformed XML and entities are rejected', () => {
  for (const input of [xml.replace('0022601218', '0022601219'), xml.replace('PlayerID="11"', 'PlayerID="99"'),
    xml.replace('TeamID="1"', 'TeamID="99"'), xml.replace('GameClock="7150"', 'GameClock="7210"'),
    xml.replace('GameClock="2995"', 'GameClock="3010"'), xml.replace('Period="1"', 'Period="0"'),
    xml.replace('EventNumber="2028"', 'EventNumber="2027"'), xml.slice(0, -6), '<!DOCTYPE x>' + xml]) {
    assertEquals(parseNbaHustleEvents(input, game), null);
  }
});
Deno.test('count discrepancies isolate the unverified team; missing or unauthorized feeds preserve the game', async () => {
  const events = parseNbaHustleEvents(xml, game);
  const changed = structuredClone(game); changed.boxScore.home.players[0].deflections = 2;
  assertEquals(applyNbaHustleEvents(changed, events).nbaHustleEvents.deflections.map((e: any) => e.personId), [21]);
  assertEquals(await fetchNbaHustleEvents(game, 'key', () => Promise.resolve(new Response('', { status: 401 }))), null);
  assertEquals(await fetchNbaHustleEvents({ ...game, gameStatus: 2 }, 'key', () => { throw Error('No live fetch'); }), null);
  assertEquals(applyNbaHustleEvents(game, null), game);
});

Deno.test('more official deflection events invalidate incomplete box zeros without changing independent stats', () => {
  const changed: any = structuredClone(game); changed.boxScore.home.players[0].deflections = 0;
  changed.boxScore.home.totals.deflections = 0; changed.boxScore.home.players[0].steals = 3;
  changed.teamStats = { home: { advancedStats: { deflections: 0 }, offensiveRating: 110 } };
  const result = applyNbaHustleEvents(changed, parseNbaHustleEvents(xml, game));
  assertEquals(result.boxScore.home.players[0].deflections, undefined);
  assertEquals(result.boxScore.home.players[0].steals, 3);
  assertEquals(result.teamStats.home.advancedStats.deflections, undefined);
  assertEquals(result.teamStats.home.offensiveRating, 110);
  assertEquals(result.nbaHustle.conflicts, ['home']);
  assertEquals(result.nbaHustleEvents.deflections.map((e: any) => e.personId), [21]);
  assertEquals(changed.boxScore.home.players[0].deflections, 0);
});
