import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { relayPostgameKpis } from './lib/postgameKpiRelay.mjs';
import { DOMParser } from '@xmldom/xmldom';
import { parseHustleEventXml } from '../supabase/functions/game-metadata/nbaHustleParser.js';
// Scheduled source verification and derived-SP refresh. Does not write XML,
// manual denominators, player visibility, rotation charts or official counts.
import { fetchNbaGame } from '../supabase/functions/_shared/nbaGame.js';
import { fetchOfficialNbaSchedule } from '../supabase/functions/_shared/nbaSchedule.js';
import { fetchNbaHustle, applyNbaHustle } from '../supabase/functions/game-metadata/nbaHustle.js';
import { createHustleReport, validateHustleReport, HUSTLE_REPORT_VERSION } from '../supabase/functions/game-metadata/nbaHustleCache.js';
import { fetchNbaSecondaryAssists, applyNbaSecondaryAssists } from '../supabase/functions/game-metadata/nbaPlayerTracking.js';
async function fetchNbaHustleEvents(game, apiKey) {
  try {
    const r = await fetch(`https://api.nba.com/v0/api/hustlestats/${game.gameId}_HustleStatsGameEvents.xml`, {
      headers: { 'X-NBA-Api-Key': apiKey, Accept: 'application/xml' }, signal: AbortSignal.timeout(8000), redirect: 'error',
    });
    return r.ok ? parseHustleEventXml(await r.text(), game, DOMParser) : null;
  } catch { return null; }
}
import { fetchScoringPassReport, applyScoringPassReport } from '../supabase/functions/_shared/scoringPasses.js';
import { auditTraditionalKpiCounts, previousNbaDate } from '../src/kpiPostgameAudit.js';
const arg = (name) => process.argv.slice(2).find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = arg('game'), date = arg('date') || previousNbaDate();
if (only && !/^00\d{8}$/.test(only)) throw Error('Invalid NBA game ID');
if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) throw Error('Invalid NBA game date');
const apiKey = process.env.NBA_API_KEY || '', root = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '', key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!apiKey || !root || !key) throw Error('Postgame NBA verification requires server credentials');
let ids = only ? [only] : [];
if (!only) {
  const year = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 10 ? 1 : 0);
  const schedule = await fetchOfficialNbaSchedule(`${year}-${String(year + 1).slice(-2)}`, apiKey);
  const nbaDate = `${date.slice(5, 7)}/${date.slice(8)}/${date.slice(0, 4)}`;
  ids = schedule.leagueSchedule.gameDates.filter((d) => String(d.gameDate).startsWith(nbaDate))
    .flatMap((d) => d.games || []).filter((g) => Number(g.gameStatus) === 3 && /^00[1246]\d{7}$/.test(g.gameId)).map((g) => g.gameId);
}
const report = { checkedAt: new Date().toISOString(), nbaDate: date, games: [], failed: [] };
for (const id of ids) {
  try {
    const game = await fetchNbaGame(id, apiKey);
    if (Number(game.gameStatus) !== 3) throw Error('Game is not final');
    const audit = auditTraditionalKpiCounts(game);
    let [hustle, assists, events] = await Promise.all([fetchNbaHustle(game), fetchNbaSecondaryAssists(game), fetchNbaHustleEvents(game, apiKey)]);
    let relayUsed = false;
    if (!createHustleReport(game, hustle, events) || !assists?.home || !assists?.away) {
      const relayed = await relayPostgameKpis(game, root, key);
      if (relayed) {
        hustle = { ...hustle, ...relayed.hustle }; assists = { ...assists, ...relayed.assists }; relayUsed = true;
      }
    }
    let current = applyNbaHustle(applyNbaSecondaryAssists(game, assists), hustle);
    const verifiedHustle = createHustleReport(game, hustle, events);
    let hustleStored = false, hustleStorageError = null;
    if (verifiedHustle && !process.argv.includes('--no-persist-hustle')) {
      try {
        const headers = { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Accept-Profile': 'public', 'Content-Profile': 'public' };
        const table = root.replace(/\/$/, '') + '/rest/v1/nba_hustle_reports';
        const saved = await fetch(table + '?on_conflict=game_id', { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify({ game_id: id, source_version: HUSTLE_REPORT_VERSION, checked_at: verifiedHustle.checkedAt, report: verifiedHustle }), signal: AbortSignal.timeout(10000), redirect: 'error' });
        if (!saved.ok) throw Error(`Hustle cache write HTTP ${saved.status}`);
        const read = await fetch(table + '?game_id=eq.' + id + '&select=report', { headers, signal: AbortSignal.timeout(10000), redirect: 'error' });
        const stored = read.ok ? (await read.json())?.[0]?.report : null;
        if (!validateHustleReport(game, stored) || stored.checkedAt !== verifiedHustle.checkedAt) throw Error('Hustle cache readback did not verify');
        hustleStored = true;
      } catch (error) { hustleStorageError = error.message; }
    }
    let sp = await fetchScoringPassReport(game, root, key);
    if ((!applyScoringPassReport(game, sp).nbaScoringPasses || Date.now() - Date.parse(sp?.checkedAt || '') > 2 * 3600000)
        && !process.argv.slice(2).includes('--no-sp-refresh')) {
      try { await promisify(execFile)('node', ['scripts/archive-scoring-passes.mjs', `--game=${id}`], { timeout: 240000 }); }
      catch (error) { console.warn(`${id}: SP refresh needs retry: ${String(error.stderr || error.message).slice(0, 500)}`); }
      sp = await fetchScoringPassReport(game, root, key);
    }
    current = applyScoringPassReport(current, sp);
    const problems = [];
    if (!verifiedHustle) problems.push('Hustle evidence is incomplete or conflicting; cached data preserved');
    if (hustleStorageError) problems.push(hustleStorageError);
    if (!audit || audit.mismatches.length || audit.duplicateActions.length) problems.push('Traditional box/PBP mismatch');
    if (!current.nbaScoringPasses) problems.push('Custom SP coverage unavailable');
    const teams = {};
    for (const side of ['home', 'away']) {
      const box = current.boxScore[side];
      const deflections = box.totals.deflections;
      if (!Number.isInteger(deflections) || (events || []).filter((e) => String(e.teamId) === String(box.teamId)).length !== deflections)
        problems.push(`${side}: hustle aggregate/event counts do not reconcile`);
      const active = box.players.filter((p) => p.minutes && !/^PT0M0+(?:\.0+)?S$/.test(p.minutes));
      if (active.some((p) => !Number.isInteger(p.secondaryAssists))) problems.push(`${side}: secondary assists unavailable`);
      teams[side] = { teamId: box.teamId, deflections, source: current.nbaHustle?.sources?.[side],
        players: active.map((p) => ({ personId: p.personId, name: p.name, dreb: p.reboundsDefensive, oreb: p.reboundsOffensive,
          assists: p.assists, turnovers: p.turnovers, steals: p.steals, blocks: p.blocks,
          deflections: p.deflections ?? null, ha: p.secondaryAssists ?? null, sp: p.scoringPasses ?? null })),
        omittedHustlePlayers: hustle?.[side]?.missingPlayerIds || [] };
    }
    const row = { gameId: id, hustleStored, relayUsed, traditionalChecks: audit?.checks, traditionalMismatches: audit?.mismatches,
      hustleEvents: events?.length, teams, spCoverage: current.nbaScoringPasses?.coverage, problems };
    report.games.push(row);
    if (problems.length) report.failed.push({ gameId: id, problems });
    console.log(JSON.stringify({ gameId: id, traditionalChecks: audit?.checks, teams: Object.fromEntries(Object.entries(teams).map(([side, t]) => [side, { deflections: t.deflections, source: t.source }])), problems }));
  } catch (error) { report.failed.push({ gameId: id, reason: error instanceof Error ? error.message : String(error) }); }
}
await fs.mkdir('output/postgame-kpis', { recursive: true });
await fs.writeFile('output/postgame-kpis/report.json', JSON.stringify(report, null, 2));
if (report.failed.length) process.exitCode = 1;
