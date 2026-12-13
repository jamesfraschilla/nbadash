begin;
do $$ begin
  if exists(select 1 from public.period_snapshots where game_id='0099999997') then raise exception 'Reserved snapshot game exists'; end if;
end $$;
set local role service_role;
do $$
declare rows jsonb; n integer; saved_id text;
begin
  if public.authorize_tracked_period_capture() is distinct from true then raise exception 'Service authorization failed'; end if;
  rows := '[{"game_id":"0099999997","period":1,"team_id":"1610612764","totals":{"points":25,"_gameStatus":3}},{"game_id":"0099999997","period":1,"team_id":"1610612766","totals":{"points":24,"_gameStatus":3}}]';
  n := public.upsert_tracked_period_snapshots(rows);
  if n <> 2 then raise exception 'Snapshot insert failed'; end if;
  select id::text into saved_id from public.period_snapshots where game_id='0099999997' and team_id='1610612764';
  rows := replace(rows::text,'"_gameStatus": 3','"_gameStatus": 2')::jsonb;
  n := public.upsert_tracked_period_snapshots(rows);
  if n <> 0 then raise exception 'Stale live request replaced final snapshot'; end if;
  if not exists(select 1 from public.period_snapshots where game_id='0099999997' and team_id='1610612764' and id::text=saved_id and totals->>'_gameStatus'='3') then raise exception 'Final identity was lost'; end if;
end $$;
reset role;
set local role authenticated;
do $$ begin
  begin
    perform public.authorize_tracked_period_capture();
    raise exception 'User capture authorization was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local role anon;
do $$ begin
  begin
    perform public.upsert_tracked_period_snapshots('[]');
    raise exception 'Anonymous snapshot write was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
rollback;
