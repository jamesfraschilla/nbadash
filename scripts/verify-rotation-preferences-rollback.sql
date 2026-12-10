-- Test preference isolation, idempotence, and conflicts in a rolled-back transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
do $$
declare owner uuid; first_revision bigint; saved jsonb; result jsonb; operation uuid := gen_random_uuid(); denied boolean := false;
begin
  select id into owner from public.profiles where status = 'active' order by id limit 1;
  if owner is null then raise exception 'No active account for preference verification'; end if;
  select coalesce(max(revision), 0) into first_revision from public.rotation_section_preferences where user_id = owner and section = 'depth';
  perform set_config('request.jwt.claim.sub', owner::text, true);
  saved := public.save_rotation_section_preference(owner, 'depth', true, first_revision, operation);
  if (saved->>'revision')::bigint <> first_revision + 1 or (saved->>'conflict')::boolean then raise exception 'Preference save failed'; end if;
  result := public.save_rotation_section_preference(owner, 'depth', true, first_revision, operation);
  if result <> saved then raise exception 'Preference retry was not idempotent'; end if;
  result := public.save_rotation_section_preference(owner, 'depth', false, first_revision, gen_random_uuid());
  if not (result->>'conflict')::boolean or not (result->>'collapsed')::boolean then raise exception 'Stale preference was not rejected'; end if;
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  begin
    perform public.save_rotation_section_preference(owner, 'depth', false, first_revision + 1, gen_random_uuid());
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'Cross-account preference write was accepted'; end if;
  if has_table_privilege('authenticated', 'public.nba_minutes_archive', 'insert') or has_table_privilege('anon', 'public.nba_minutes_archive', 'select') then raise exception 'Archive privileges are too broad'; end if;
end;
$$;
rollback;
