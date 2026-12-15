-- Derived event evidence only. No edits to XML, manual KPI inputs or Rotations.
begin;
create table if not exists public.nba_scoring_passes (
  game_id text primary key check (game_id ~ '^00[0-9]{8}$'),
  source_version integer not null check (source_version > 0),
  checked_at timestamptz not null default now(),
  report jsonb not null check (jsonb_typeof(report) = 'object' and report->>'gameId' = game_id),
  source_evidence jsonb not null default '{}'::jsonb,
  check (octet_length(report::text) < 2000000)
);
alter table public.nba_scoring_passes enable row level security;
revoke all on public.nba_scoring_passes from anon, authenticated;
grant select on public.nba_scoring_passes to anon, authenticated;
grant all on public.nba_scoring_passes to service_role;
drop policy if exists nba_scoring_passes_read on public.nba_scoring_passes;
create policy nba_scoring_passes_read on public.nba_scoring_passes for select to anon, authenticated using (true);
notify pgrst, 'reload schema';
commit;
