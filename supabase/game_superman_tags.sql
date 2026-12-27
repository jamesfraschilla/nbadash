-- Shared, game-scoped zone tags. No existing notes/KPI/rotation rows change.
begin;
create table if not exists public.game_superman_tags (
  game_id text not null check (game_id ~ '^[0-9]{10}$'),
  defending_team_id text not null check (defending_team_id ~ '^[1-9][0-9]{0,11}$'),
  anchor_action_number bigint not null check (anchor_action_number >= 0),
  period integer not null check (period between 1 and 20),
  selected_action_number bigint not null check (selected_action_number >= 0),
  active boolean not null default true,
  revision bigint not null default 1,
  operation_id uuid not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (game_id, defending_team_id, anchor_action_number)
);
alter table public.game_superman_tags enable row level security;
revoke all on public.game_superman_tags from anon, authenticated;
grant select on public.game_superman_tags to authenticated;
grant all on public.game_superman_tags to service_role;
drop policy if exists superman_tags_read on public.game_superman_tags;
create policy superman_tags_read on public.game_superman_tags for select to authenticated using (true);
create or replace function public.set_game_superman_tag(
 p_game_id text, p_defending_team_id text, p_anchor bigint, p_period integer,
 p_selected bigint, p_active boolean, p_expected_revision bigint, p_operation_id uuid
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.game_superman_tags;
begin
 if auth.uid() is null and coalesce(auth.role(),'') <> 'service_role' then raise exception 'Sign in to tag Superman possessions'; end if;
 if p_game_id is null or p_game_id !~ '^[0-9]{10}$' or p_defending_team_id is null or p_defending_team_id !~ '^[1-9][0-9]{0,11}$'
   or p_anchor is null or p_anchor < 0 or p_selected is null or p_selected < 0 or p_period is null or p_period not between 1 and 20
   or p_active is null or p_expected_revision is null or p_expected_revision < 0 or p_operation_id is null then raise exception 'Invalid Superman tag'; end if;
 perform pg_advisory_xact_lock(hashtextextended('superman:' || p_game_id || ':' || p_defending_team_id, 0));
 select * into r from public.game_superman_tags where game_id=p_game_id and defending_team_id=p_defending_team_id and anchor_action_number=p_anchor for update;
 if r.game_id is not null and (r.operation_id=p_operation_id or r.active=p_active) then return jsonb_build_object('row',to_jsonb(r),'conflict',false); end if;
 if coalesce(r.revision,0) <> p_expected_revision then return jsonb_build_object('row',to_jsonb(r),'conflict',true); end if;
 insert into public.game_superman_tags(game_id,defending_team_id,anchor_action_number,period,selected_action_number,active,revision,operation_id,updated_by)
 values(p_game_id,p_defending_team_id,p_anchor,p_period,p_selected,p_active,1,p_operation_id,auth.uid())
 on conflict(game_id,defending_team_id,anchor_action_number) do update set active=excluded.active,period=excluded.period,selected_action_number=excluded.selected_action_number,
   revision=game_superman_tags.revision+1,operation_id=excluded.operation_id,updated_by=auth.uid(),updated_at=clock_timestamp()
 returning * into r;
 return jsonb_build_object('row',to_jsonb(r),'conflict',false);
end; $$;
revoke all on function public.set_game_superman_tag(text,text,bigint,integer,bigint,boolean,bigint,uuid) from public, anon;
grant execute on function public.set_game_superman_tag(text,text,bigint,integer,bigint,boolean,bigint,uuid) to authenticated, service_role;
notify pgrst,'reload schema';
commit;
