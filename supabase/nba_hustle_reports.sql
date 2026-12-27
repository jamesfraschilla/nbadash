-- Independently reconciled official hustle evidence; manual KPI/rotation data
-- and official challenge records are not modified.
begin;
create table if not exists public.nba_hustle_reports (
  game_id text primary key check (game_id ~ '^00[0-9]{8}$'),
  source_version integer not null check (source_version > 0),
  checked_at timestamptz not null default now(),
  report jsonb not null check (jsonb_typeof(report) = 'object' and report->>'gameId' = game_id),
  check (octet_length(report::text) < 2000000)
);
alter table public.nba_hustle_reports enable row level security;
revoke all on public.nba_hustle_reports from anon, authenticated;
grant select on public.nba_hustle_reports to anon, authenticated;
grant all on public.nba_hustle_reports to service_role;
drop policy if exists nba_hustle_reports_read on public.nba_hustle_reports;
create policy nba_hustle_reports_read on public.nba_hustle_reports for select to anon, authenticated using (true);
notify pgrst, 'reload schema';
commit;
