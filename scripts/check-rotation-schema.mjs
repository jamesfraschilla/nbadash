const base = process.env.SUPABASE_URL;
const project = process.env.SUPABASE_PROJECT_REF;
const token = process.env.SUPABASE_ACCESS_TOKEN;
// Supabase documents this read as the non-disruptive recovery for notification
// queue issues that prevent PostgREST from receiving schema reload signals:
// https://supabase.com/kb/troubleshooting/postgrest-not-recognizing-new-columns-or-functions-bd75f5
const queueResponse = await fetch(`https://api.supabase.com/v1/projects/${project}/database/query`, {
  method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ query: "select pg_notification_queue_usage() as notification_queue_usage;" }),
});
if (!queueResponse.ok) throw new Error(`Notification queue inspection failed (${queueResponse.status})`);
console.log("Notification queue inspection:", JSON.stringify(await queueResponse.json()));
const query = `select to_regclass('public.nba_minutes_archive') is not null as minutes_exists,
  to_regclass('public.rotation_section_preferences') is not null as preferences_exist,
  case when to_regclass('public.nba_minutes_archive') is not null then has_table_privilege('service_role', 'public.nba_minutes_archive', 'SELECT') else false end as archive_service_access,
  pg_has_role('authenticator', 'service_role', 'MEMBER') as api_service_membership,
  current_setting('pgrst.db_schemas', true) as exposed_schemas,
  pg_notify('pgrst', 'reload schema') as reload_requested;`;
const response = await fetch(`https://api.supabase.com/v1/projects/${project}/database/query`, {
  method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ query }),
});
if (!response.ok) throw new Error(`Schema inspection failed (${response.status})`);
console.log("Rotation schema inspection:", JSON.stringify(await response.json()));
console.log("Deployment project matches application URL:", new URL(base).hostname.split(".")[0] === project);
