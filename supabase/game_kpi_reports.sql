-- Dedicated shared KPI state. Existing rotations and KPI metric rows are untouched.
begin;
create table if not exists public.game_kpi_reports (
  game_id text primary key check (game_id ~ '^00[0-9]{8}$'),
  file_id uuid,
  file_name text,
  xml_text text,
  config jsonb not null default '{}'::jsonb,
  manual_entries jsonb not null default '{}'::jsonb,
  revision bigint not null default 0,
  last_file_operation uuid,
  updated_at timestamptz not null default now(),
  check ((file_id is null and file_name is null and xml_text is null) or
    (file_id is not null and file_name is not null and xml_text is not null)),
  check (xml_text is null or octet_length(xml_text) <= 5000000)
);
alter table public.game_kpi_reports enable row level security;
revoke all on public.game_kpi_reports from anon, authenticated;
grant select on public.game_kpi_reports to anon, authenticated;
grant all on public.game_kpi_reports to service_role;
drop policy if exists shared_game_kpi_read on public.game_kpi_reports;
create policy shared_game_kpi_read on public.game_kpi_reports for select to anon, authenticated using (true);

-- Public dashboard collaboration matches the existing shared-state editing model.
-- Only this bounded RPC can write. Per-file and per-cell preconditions prevent
-- stale browsers from replacing another upload or overwriting another edit.
create or replace function public.mutate_game_kpi_report(
  p_game_id text, p_action text, p_expected_file_id uuid,
  p_operation_id uuid, p_file_name text default null, p_xml_text text default null,
  p_config jsonb default null, p_expected_config jsonb default null,
  p_player text default null, p_column text default null,
  p_value jsonb default null, p_expected_value jsonb default null,
  p_expected_revision bigint default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.game_kpi_reports; current_value jsonb;
begin
  if p_game_id is null or p_game_id !~ '^00[0-9]{8}$' or p_operation_id is null
    or p_action not in ('upload','replace','delete','config','manual') or p_action is null then
    raise exception 'Invalid KPI operation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('game_kpi:' || p_game_id, 0));
  insert into public.game_kpi_reports(game_id) values(p_game_id) on conflict do nothing;
  select * into r from public.game_kpi_reports where game_id = p_game_id for update;
  if p_action in ('upload','replace','delete') and r.last_file_operation = p_operation_id then
    return (to_jsonb(r) - 'xml_text') || '{"conflict":false}'::jsonb;
  end if;
  if (p_action = 'upload' and p_expected_revision is not null and r.revision <> p_expected_revision) or r.file_id is distinct from p_expected_file_id then
    return (to_jsonb(r) - 'xml_text') || '{"conflict":true}'::jsonb;
  end if;
  if p_action in ('upload','replace') then
    if (p_action = 'upload' and r.file_id is not null) or (p_action = 'replace' and r.file_id is null) then
      return (to_jsonb(r) - 'xml_text') || '{"conflict":true}'::jsonb;
    end if;
    if p_file_name is null or length(trim(p_file_name)) not between 1 and 512 or p_xml_text is null
      or octet_length(p_xml_text) not between 1 and 5000000 or p_xml_text ~* '<!(DOCTYPE|ENTITY)'
      or jsonb_typeof(p_config) is distinct from 'object' or octet_length(p_config::text) > 200000 then
      raise exception 'Invalid KPI XML document';
    end if;
    perform xmlparse(document p_xml_text);
    update public.game_kpi_reports set file_id = p_operation_id, file_name = p_file_name,
      xml_text = p_xml_text, config = p_config, last_file_operation = p_operation_id,
      revision = revision + 1, updated_at = clock_timestamp() where game_id = p_game_id returning * into r;
  elsif p_action = 'delete' then
    update public.game_kpi_reports set file_id = null, file_name = null, xml_text = null,
      config = '{}'::jsonb, last_file_operation = p_operation_id, revision = revision + 1,
      updated_at = clock_timestamp() where game_id = p_game_id returning * into r;
  elsif p_action = 'config' then
    if r.file_id is null or jsonb_typeof(p_config) is distinct from 'object' or octet_length(p_config::text) > 200000 then raise exception 'Invalid KPI mapping'; end if;
    if r.config = p_config then return (to_jsonb(r) - 'xml_text') || '{"conflict":false}'::jsonb; end if;
    if r.config is distinct from p_expected_config then return (to_jsonb(r) - 'xml_text') || '{"conflict":true}'::jsonb; end if;
    update public.game_kpi_reports set config = p_config, revision = revision + 1,
      updated_at = clock_timestamp() where game_id = p_game_id returning * into r;
  else
    if p_player is null or length(p_player) not between 1 and 512 or p_column is null or p_column not in (
      'finishingPossessions.defShotAttempts','finishingPossessions.offShotAttempts',
      'creatingAdvantages.possessions','defensiveActivity.possessions','player.hidden') then raise exception 'Invalid manual KPI cell'; end if;
    if coalesce(p_value, 'null'::jsonb) <> 'null'::jsonb and
      (jsonb_typeof(p_value) <> 'number' or p_value::text !~ '^[0-9]+$' or (p_value::text)::numeric > 1000000) then raise exception 'Enter a whole count between 0 and 1000000'; end if;
    if p_column = 'player.hidden' and coalesce(p_value,'null'::jsonb) not in ('0'::jsonb,'1'::jsonb) then raise exception 'Invalid player visibility'; end if;
    current_value = coalesce(r.manual_entries #> array[p_player,p_column], 'null'::jsonb);
    if current_value = coalesce(p_value, 'null'::jsonb) then return (to_jsonb(r) - 'xml_text') || '{"conflict":false}'::jsonb; end if;
    if current_value is distinct from coalesce(p_expected_value, 'null'::jsonb) then return (to_jsonb(r) - 'xml_text') || '{"conflict":true}'::jsonb; end if;
    update public.game_kpi_reports set manual_entries = jsonb_set(manual_entries, array[p_player],
      coalesce(manual_entries -> p_player, '{}'::jsonb) || jsonb_build_object(p_column, coalesce(p_value, 'null'::jsonb))),
      revision = revision + 1, updated_at = clock_timestamp() where game_id = p_game_id returning * into r;
  end if;
  return (to_jsonb(r) - 'xml_text') || '{"conflict":false}'::jsonb;
end;
$$;
revoke all on function public.mutate_game_kpi_report(text,text,uuid,uuid,text,text,jsonb,jsonb,text,text,jsonb,jsonb,bigint) from public;
grant execute on function public.mutate_game_kpi_report(text,text,uuid,uuid,text,text,jsonb,jsonb,text,text,jsonb,jsonb,bigint) to anon, authenticated, service_role;
notify pgrst, 'reload schema';
commit;
