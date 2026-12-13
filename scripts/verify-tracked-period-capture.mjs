const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
const management = process.env.SUPABASE_ACCESS_TOKEN;
if (!url || !service || !management) throw new Error('Capture verification credentials are required');
const project = new URL(url).hostname.split('.')[0];
const response = await fetch(`${url}/functions/v1/capture-period-snapshots`, {
  method: 'POST', headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
  body: '{}', signal: AbortSignal.timeout(55000),
});
if (!response.ok) throw new Error(`Live capture verification HTTP ${response.status}`);
const report = await response.json();
if (report.capture !== 'tracked-period-snapshots' || report.errors?.length || !Array.isArray(report.games)) throw new Error('Live capture response was not verified');
console.log(JSON.stringify({ manualCapture: 'verified', games: report.games }));
const query = `select j.jobname,j.schedule,j.active,
  exists(select 1 from cron.job_run_details d where d.jobid=j.jobid and d.status='succeeded' and d.start_time>now()-interval '5 minutes') as dispatched,
  exists(select 1 from net._http_response r where r.created>now()-interval '5 minutes' and r.status_code=200 and r.content like '%"capture":"tracked-period-snapshots"%') as received
  from cron.job j where j.jobname='tracked-period-snapshots-live'`;
for (let attempt = 0; attempt < 7; attempt++) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${project}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${management}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }), signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Scheduled capture verification HTTP ${r.status}`);
  const [health] = await r.json();
  if (health?.active && health.schedule === '* * * * *' && health.dispatched && health.received) {
    console.log(JSON.stringify({ scheduledCapture: 'verified', ...health })); process.exit(0);
  }
  if (attempt < 6) await new Promise(resolve => setTimeout(resolve, 15000));
}
throw new Error('Independent live capture did not produce a successful scheduled response');
