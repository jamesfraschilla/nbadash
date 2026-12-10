-- Additive storage only. Editable rotations_shared_state charts are untouched.
begin;
create table if not exists public.nba_minutes_archive (
  game_id text primary key check (game_id ~ '^00[1246][0-9]{7}$'),
  season text not null,
  game_date date not null,
  home_team_id text not null,
  away_team_id text not null,
  payload jsonb not null,
  source_version integer not null default 1,
  checked_at timestamptz not null default now(),
  check (home_team_id <> away_team_id)
);
create index if not exists nba_minutes_archive_home on public.nba_minutes_archive(season, home_team_id, game_date);
create index if not exists nba_minutes_archive_away on public.nba_minutes_archive(season, away_team_id, game_date);
alter table public.nba_minutes_archive enable row level security;
revoke all on public.nba_minutes_archive from anon, authenticated;
grant all on public.nba_minutes_archive to service_role;

create table if not exists public.rotation_section_preferences (
  user_id uuid not null references auth.users(id) on delete cascade,
  section text not null check (section in ('restrictions', 'depth')),
  collapsed boolean not null default false,
  revision bigint not null default 1,
  last_operation_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, section)
);
alter table public.rotation_section_preferences enable row level security;
revoke all on public.rotation_section_preferences from anon, authenticated;
grant select on public.rotation_section_preferences to authenticated;
grant all on public.rotation_section_preferences to service_role;
drop policy if exists own_rotation_preferences on public.rotation_section_preferences;
create policy own_rotation_preferences on public.rotation_section_preferences for select to authenticated using (auth.uid() = user_id);

create or replace function public.save_rotation_section_preference(
  p_user_id uuid, p_section text, p_collapsed boolean, p_base_revision bigint, p_operation_id uuid
) returns jsonb language plpgsql security definer set search_path = public as $$
declare current_row public.rotation_section_preferences;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_section not in ('restrictions', 'depth') or p_collapsed is null or p_base_revision < 0 or p_base_revision is null or p_operation_id is null then raise exception 'Invalid preference'; end if;
  -- Serialize only this user's preference writes, including creation of a row.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  select * into current_row from public.rotation_section_preferences where user_id = p_user_id and section = p_section for update;
  if found then
    if current_row.last_operation_id = p_operation_id then return to_jsonb(current_row) || '{"conflict":false}'::jsonb; end if;
    if current_row.revision <> p_base_revision then return to_jsonb(current_row) || '{"conflict":true}'::jsonb; end if;
    update public.rotation_section_preferences set collapsed = p_collapsed, revision = revision + 1, last_operation_id = p_operation_id, updated_at = clock_timestamp()
      where user_id = p_user_id and section = p_section returning * into current_row;
  else
    if p_base_revision <> 0 then raise exception 'Preference revision missing'; end if;
    insert into public.rotation_section_preferences(user_id, section, collapsed, last_operation_id)
      values (p_user_id, p_section, p_collapsed, p_operation_id) returning * into current_row;
  end if;
  return to_jsonb(current_row) || '{"conflict":false}'::jsonb;
end;
$$;
revoke all on function public.save_rotation_section_preference(uuid, text, boolean, bigint, uuid) from public;
grant execute on function public.save_rotation_section_preference(uuid, text, boolean, bigint, uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
