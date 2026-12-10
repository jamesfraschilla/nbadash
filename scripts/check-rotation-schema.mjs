const base = process.env.SUPABASE_URL;
const project = process.env.SUPABASE_PROJECT_REF;
const token = process.env.SUPABASE_ACCESS_TOKEN;
const query = `select to_regclass('public.nba_minutes_archive') is not null as minutes_exists,
  to_regclass('public.rotation_section_preferences') is not null as preferences_exist,
  case when to_regclass('public.nba_minutes_archive') is not null then has_table_privilege('service_role', 'public.nba_minutes_archive', 'SELECT') else false end as archive_service_access,
  pg_has_role('authenticator', 'service_role', 'MEMBER') as api_service_membership;`;
const response = await fetch(`https://api.supabase.com/v1/projects/${project}/database/query`, {
  method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ query }),
});
if (!response.ok) throw new Error(`Schema inspection failed (${response.status})`);
const rows = await response.json();
console.log("Rotation schema inspection:", JSON.stringify(rows));
if (!rows[0]?.minutes_exists || !rows[0]?.preferences_exist || !rows[0]?.archive_service_access) throw new Error("Rotation storage schema is incomplete.");
console.log("Deployment project matches application URL:", new URL(base).hostname.split(".")[0] === project);
