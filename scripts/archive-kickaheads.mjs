import fs from 'node:fs/promises';
import { fetchNbaGame } from '../supabase/functions/_shared/nbaGame.js';
import { fetchOfficialNbaSchedule } from '../supabase/functions/_shared/nbaSchedule.js';
import { KICKAHEAD_VERSION, createKickaheadReport, validateKickaheadReport } from '../supabase/functions/_shared/kickaheads.js';
import { downloadKickaheadPasses } from './lib/kickaheadPassFeed.mjs';

const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const gameId = arg('game'), auditDir = arg('audit-dir');
if (gameId && !/^00\d{8}$/.test(gameId)) throw new Error('Invalid NBA game ID');
if (auditDir && !gameId) throw new Error('Offline audit requires --game');
const persist = !auditDir || process.argv.includes('--persist');
const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if ((!auditDir && !process.env.NBA_API_KEY) || (persist && (!url || !key))) throw new Error('Missing kickahead archive credentials');
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Accept-Profile': 'public', 'Content-Profile': 'public' };
const readCache = async id => {
  const r = await fetch(`${url}/rest/v1/nba_kickaheads?game_id=eq.${id}&select=source_version,checked_at,report`, { headers, signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!r.ok) throw new Error(`Kickahead cache read failed (${r.status})`);
  return (await r.json())?.[0];
};
let games = gameId ? [{ gameId }] : [];
if (!gameId) {
  const schedule = await fetchOfficialNbaSchedule(process.env.NBA_SEASON || '2026-27', process.env.NBA_API_KEY);
  const cutoff = Date.now() - 3 * 86400000;
  games = schedule.leagueSchedule.gameDates.flatMap(date => (date.games || []).map(g => ({ ...g, scheduleDate: date.gameDate })))
    .filter(g => Number(g.gameStatus) === 3 && /^00[1246]\d{7}$/.test(g.gameId)
      && Date.parse(g.gameDateEst || g.gameDateTimeUTC || g.scheduleDate) >= cutoff);
}
const summary = { checkedAt: new Date().toISOString(), version: KICKAHEAD_VERSION, stored: [], skipped: [], failed: [] };
for (const selected of games) {
  try {
    const game = auditDir ? JSON.parse(await fs.readFile(`${auditDir}/game.json`, 'utf8')) : await fetchNbaGame(selected.gameId, process.env.NBA_API_KEY);
    if (String(game.gameId) !== selected.gameId || Number(game.gameStatus) !== 3) throw new Error('Final game identity unavailable');
    if (persist && !auditDir && !process.argv.includes('--force')) {
      const cached = await readCache(game.gameId);
      if (cached?.source_version === KICKAHEAD_VERSION && validateKickaheadReport(game, cached.report)
          && Date.now() - Date.parse(cached.checked_at) < 6 * 3600000) { summary.skipped.push(game.gameId); continue; }
    }
    let passes, download;
    if (auditDir) {
      passes = (await fs.readFile(`${auditDir}/passes.ndjson`, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
      download = JSON.parse(await fs.readFile(`${auditDir}/passes-download.json`, 'utf8'));
    } else ({ passes, download } = await downloadKickaheadPasses(game.gameId, process.env.NBA_API_KEY));
    const report = createKickaheadReport(game, passes, download);
    if (!report || !validateKickaheadReport(game, report)) throw new Error('NBA pass coverage did not verify; cached data preserved');
    if (persist) {
      const r = await fetch(`${url}/rest/v1/nba_kickaheads?on_conflict=game_id`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ game_id: game.gameId, source_version: KICKAHEAD_VERSION, checked_at: report.checkedAt, report, source_evidence: download }), signal: AbortSignal.timeout(15000), redirect: 'error' });
      if (!r.ok) throw new Error(`Kickahead cache write failed (${r.status})`);
      const saved = await readCache(game.gameId);
      if (saved?.source_version !== KICKAHEAD_VERSION || saved.report?.checkedAt !== report.checkedAt || !validateKickaheadReport(game, saved.report)
          || JSON.stringify(saved.report.events.map(e => e.id).sort()) !== JSON.stringify(report.events.map(e => e.id).sort())) throw new Error('Kickahead cache failed readback verification');
    }
    if (auditDir) await fs.writeFile(`${auditDir}/kickaheads-report.json`, JSON.stringify(report, null, 2));
    const entry = { gameId: game.gameId, teams: report.teams, coverage: report.coverage, persisted: persist };
    summary.stored.push(entry); console.log(JSON.stringify(entry));
  } catch (e) { summary.failed.push({ gameId: selected.gameId, reason: e.message }); console.error(`${selected.gameId}: ${e.message}`); }
}
await fs.mkdir('output/kickaheads', { recursive: true });
await fs.writeFile('output/kickaheads/report.json', JSON.stringify(summary, null, 2));
if (summary.failed.length) process.exitCode = 1;
