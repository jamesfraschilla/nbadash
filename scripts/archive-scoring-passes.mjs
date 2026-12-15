import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { fetchNbaGame } from '../supabase/functions/_shared/nbaGame.js';
import { fetchOfficialNbaSchedule } from '../supabase/functions/_shared/nbaSchedule.js';
import { SCORING_PASS_VERSION, normalizeScoringPassFeeds, createScoringPassReport } from '../supabase/functions/_shared/scoringPasses.js';
import { downloadScoringPassFeeds } from './lib/scoringPassFeeds.mjs';

const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const gameId = arg('game'), auditDir = arg('audit-dir');
if (gameId && !/^00\d{8}$/.test(gameId)) throw new Error('Invalid game ID');
if (auditDir && !gameId) throw new Error('Offline audit requires --game');
const persist = !auditDir || process.argv.includes('--persist');
const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if ((!auditDir && !process.env.NBA_API_KEY) || (persist && (!url || !key))) throw new Error('Missing archive credentials');
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Accept-Profile': 'public', 'Content-Profile': 'public' };
let games = gameId ? [{ gameId }] : [];
if (!gameId) {
  const schedule = await fetchOfficialNbaSchedule(process.env.NBA_SEASON || '2026-27', process.env.NBA_API_KEY);
  const cutoff = Date.now() - 7 * 86400000;
  games = schedule.leagueSchedule.gameDates.flatMap(date => (date.games || []).map(g => ({ ...g, scheduleDate: date.gameDate })))
    .filter(g => Number(g.gameStatus) === 3 && /^00[1246]\d{7}$/.test(g.gameId)
      && Date.parse(g.gameDateEst || g.gameDateTimeUTC || g.scheduleDate) >= cutoff);
}
const summary = { checkedAt: new Date().toISOString(), version: SCORING_PASS_VERSION, stored: [], failed: [] };
for (const selected of games) {
  try {
    const game = auditDir ? JSON.parse(await fs.readFile(`${auditDir}/game.json`, 'utf8')) : await fetchNbaGame(selected.gameId, process.env.NBA_API_KEY);
    if (String(game.gameId) !== selected.gameId || Number(game.gameStatus) !== 3) throw new Error('Final game identity unavailable');
    let feeds, downloads;
    if (auditDir) {
      feeds = {}; downloads = {};
      for (const name of ['passes', 'dribbles', 'shots', 'combined']) {
        const raw = await fs.readFile(`${auditDir}/${name}.ndjson`, 'utf8');
        feeds[name] = raw.trim().split('\n').filter(Boolean).map(JSON.parse);
        downloads[name] = { ...JSON.parse(await fs.readFile(`${auditDir}/${name}-download.json`, 'utf8')),
          sha256: crypto.createHash('sha256').update(raw).digest('hex'), fingerprintFormat: 'decoded-ndjson' };
      }
    } else ({ feeds, downloads } = await downloadScoringPassFeeds(selected.gameId, process.env.NBA_API_KEY));
    const normalized = normalizeScoringPassFeeds(game, feeds);
    const report = createScoringPassReport(game, normalized, downloads);
    if (!report) throw new Error(`Tracking coverage not verified: ${JSON.stringify(normalized.coverage)}`);
    if (persist) {
      const r = await fetch(`${url}/rest/v1/nba_scoring_passes?on_conflict=game_id`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ game_id: game.gameId, source_version: SCORING_PASS_VERSION, checked_at: report.checkedAt, report, source_evidence: downloads }), signal: AbortSignal.timeout(15000), redirect: 'error' });
      if (!r.ok) throw new Error(`Scoring-pass cache write failed (${r.status})`);
      const check = await fetch(`${url}/rest/v1/nba_scoring_passes?game_id=eq.${game.gameId}&select=source_version,report`, {
        headers, signal: AbortSignal.timeout(15000), redirect: 'error',
      });
      if (!check.ok) throw new Error(`Scoring-pass cache readback failed (${check.status})`);
      const saved = (await check.json())?.[0];
      if (saved?.source_version !== SCORING_PASS_VERSION || saved.report?.snapshot !== report.snapshot
          || saved.report?.checkedAt !== report.checkedAt
          || JSON.stringify(saved.report?.events?.map(e => e.id).sort()) !== JSON.stringify(report.events.map(e => e.id).sort())) {
        throw new Error('Scoring-pass cache did not verify after write');
      }
    }
    if (auditDir) await fs.writeFile(`${auditDir}/scoring-passes-report.json`, JSON.stringify(report, null, 2));
    const entry = { gameId: game.gameId, events: report.events.length, coverage: report.coverage, persisted: persist };
    summary.stored.push(entry); console.log(JSON.stringify(entry));
  } catch (error) { summary.failed.push({ gameId: selected.gameId, reason: error.message }); console.error(`${selected.gameId}: ${error.message}`); }
}
await fs.mkdir('output/scoring-passes', { recursive: true });
await fs.writeFile('output/scoring-passes/report.json', JSON.stringify(summary, null, 2));
if (summary.failed.length) process.exitCode = 1;
