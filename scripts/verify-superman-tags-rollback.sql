begin;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare r jsonb; op uuid := gen_random_uuid();
begin
 if exists(select 1 from public.game_superman_tags where game_id in ('0099999996','0099999995')) then raise exception 'Reserved Superman test game is occupied'; end if;
 if has_function_privilege('anon','public.set_game_superman_tag(text,text,bigint,integer,bigint,boolean,bigint,uuid)','EXECUTE') then raise exception 'Anonymous tag writes must be denied'; end if;
 if has_table_privilege('anon','public.game_superman_tags','SELECT') then raise exception 'Anonymous strategy reads must be denied'; end if;
 if has_table_privilege('authenticated','public.game_superman_tags','INSERT') then raise exception 'Direct tag writes must be denied'; end if;
 r := public.set_game_superman_tag('0099999996','1610612764',11,1,13,true,0,op);
 if (r->>'conflict')::boolean or (r->'row'->>'revision')::bigint <> 1 then raise exception 'Tag creation failed'; end if;
 r := public.set_game_superman_tag('0099999996','1610612764',11,1,14,true,0,gen_random_uuid());
 if (r->'row'->>'revision')::bigint <> 1 then raise exception 'Duplicate possession was not idempotent'; end if;
 r := public.set_game_superman_tag('0099999996','1610612764',11,1,13,false,1,gen_random_uuid());
 if (r->>'conflict')::boolean or (r->'row'->>'active')::boolean then raise exception 'Tag removal failed'; end if;
 r := public.set_game_superman_tag('0099999996','1610612764',11,1,13,true,1,gen_random_uuid());
 if not (r->>'conflict')::boolean then raise exception 'Stale tag edit was accepted'; end if;
 r := public.set_game_superman_tag('0099999995','1610612764',11,1,13,true,0,gen_random_uuid());
 if (select active from public.game_superman_tags where game_id='0099999996' and anchor_action_number=11) then raise exception 'Cross-game tag isolation failed'; end if;
end; $$;
rollback;
