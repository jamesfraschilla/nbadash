import { fetchScoreboard } from '../_shared/scoreboard.js';
import { fetchRecoverableGame } from '../_shared/nbaLiveRecovery.ts';
import { createPeriodSnapshotStore, runTrackedPeriodCapture } from '../_shared/trackedPeriodSnapshots.js';

const corsHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
export async function authorizeCapture(req: Request, url: string, key: string, fetcher: typeof fetch = fetch) {
  const token = /^Bearer (\S+)$/i.exec(req.headers.get('authorization') || '')?.[1];
  if (!token || !key || !url || token.length > 4096) return false;
  if (token === key) return true;
  try {
    const response = await fetcher(`${url}/rest/v1/rpc/authorize_tracked_period_capture`, {
      method: 'POST', headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(4000),
    });
    return response.ok && await response.json() === true;
  } catch { return false; }
}
export async function handleRequest(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!await authorizeCapture(req, Deno.env.get('SUPABASE_URL') || '', key)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (req.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
  try {
    const apiKey = Deno.env.get('NBA_API_KEY') || '';
    const store = createPeriodSnapshotStore(Deno.env.get('SUPABASE_URL') || '', key);
    const report = await runTrackedPeriodCapture({
      fetchScoreboard: (date, league) => fetchScoreboard(date, apiKey, [league]),
      fetchGame: gameId => fetchRecoverableGame(gameId, fetch, apiKey), store,
    });
    return Response.json(report, { status: report.errors.length ? 503 : 200 });
  } catch (e) {
    console.error('Tracked period capture failed:', e instanceof Error ? e.message : 'Unknown error');
    return Response.json({ error: 'Period capture unavailable' }, { status: 503 });
  }
}
if (import.meta.main) Deno.serve(handleRequest);
