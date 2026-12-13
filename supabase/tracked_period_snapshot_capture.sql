-- Dedicated live capture for Washington and Capital City. Existing charts,
-- snapshot IDs and capture timestamps remain intact.
begin;
create or replace function public.upsert_tracked_period_snapshots(p_rows jsonb)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 40 then raise exception 'Invalid snapshot batch'; end if;
  if (select count(distinct x->>'game_id') from jsonb_array_elements(p_rows) x) <> 1
    or exists(select 1 from jsonb_array_elements(p_rows) x where
      coalesce(x->>'game_id','') !~ '^(00|20)[0-9]{8}$'
      or coalesce(x->>'period','') !~ '^[0-9]+$'
      or (x->>'period')::integer not between 1 and 20
      or coalesce(x->>'team_id','') !~ '^[0-9]+$'
      or jsonb_typeof(x->'totals') is distinct from 'object'
      or coalesce(x#>>'{totals,_gameStatus}','') not in ('2','3'))
    or not exists(select 1 from jsonb_array_elements(p_rows) x where x->>'team_id' in ('1610612764','1612709928')) then
    raise exception 'Invalid tracked snapshot identity';
  end if;
  insert into public.period_snapshots(game_id, period, team_id, totals)
  select x.game_id, x.period, x.team_id, x.totals
  from jsonb_to_recordset(p_rows) as x(game_id text, period integer, team_id text, totals jsonb)
  on conflict (game_id,period,team_id) do update set totals = excluded.totals
  where public.period_snapshots.totals->>'_gameStatus' is distinct from '3'
    or excluded.totals->>'_gameStatus' = '3';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.upsert_tracked_period_snapshots(jsonb) from public, anon, authenticated;
grant execute on function public.upsert_tracked_period_snapshots(jsonb) to service_role;

-- PostgREST verifies the caller's signed JWT and database role. This accepts
-- valid service-role credentials even when their token bytes differ from the
-- Edge runtime's injected credential; ordinary users cannot execute this RPC.
create or replace function public.authorize_tracked_period_capture()
returns boolean language sql stable security invoker set search_path = public, pg_temp as $$ select true $$;
revoke all on function public.authorize_tracked_period_capture() from public, anon, authenticated;
grant execute on function public.authorize_tracked_period_capture() to service_role;

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;
do $$ begin
  if not exists(select 1 from vault.decrypted_secrets where name='nba_dash_project_url' and decrypted_secret <> '')
    or not exists(select 1 from vault.decrypted_secrets where name='nba_dash_service_role_key' and decrypted_secret <> '') then
    raise exception 'Live capture requires existing dashboard Vault credentials';
  end if;
end $$;
select cron.schedule('tracked-period-snapshots-live', '* * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='nba_dash_project_url' limit 1) || '/functions/v1/capture-period-snapshots',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='nba_dash_service_role_key' limit 1)),
    body := '{"source":"tracked-live-period-capture"}'::jsonb,
    timeout_milliseconds := 55000);
$job$);
commit;
select jobname,schedule,active from cron.job where jobname='tracked-period-snapshots-live';
