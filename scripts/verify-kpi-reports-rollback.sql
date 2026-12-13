begin;
do $$ begin
  if exists(select 1 from public.game_kpi_reports where game_id in ('0099999998','0099999999')) then raise exception 'Reserved KPI verification games already exist'; end if;
end $$;
set local role anon;
do $$
declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); x jsonb;
begin
  x := public.mutate_game_kpi_report('0099999999','upload',null,a,'first.xml','<file/>','{"playerField":"Player"}');
  if x->>'file_id' <> a::text or x->>'file_name' <> 'first.xml' or (x->>'conflict')::boolean then raise exception 'KPI upload failed'; end if;
  x := public.mutate_game_kpi_report('0099999999','upload',null,a,'first.xml','<file/>','{"playerField":"Player"}');
  if (x->>'revision')::int <> 1 then raise exception 'KPI upload retry was not idempotent'; end if;
  x := public.mutate_game_kpi_report('0099999999','manual',a,gen_random_uuid(),p_player=>'#3 YOUNG',p_column=>'creatingAdvantages.possessions',p_value=>'85');
  if x#>>'{manual_entries,#3 YOUNG,creatingAdvantages.possessions}' <> '85' then raise exception 'Manual KPI save failed'; end if;
  x := public.mutate_game_kpi_report('0099999999','manual',a,gen_random_uuid(),p_player=>'#3 YOUNG',p_column=>'creatingAdvantages.possessions',p_value=>'86');
  if not (x->>'conflict')::boolean then raise exception 'Stale manual KPI edit overwrote another value'; end if;
  x := public.mutate_game_kpi_report('0099999999','manual',a,gen_random_uuid(),p_player=>'#3 YOUNG',p_column=>'finishingPossessions.defShotAttempts',p_value=>'0');
  if x#>>'{manual_entries,#3 YOUNG,finishingPossessions.defShotAttempts}' <> '0' then raise exception 'Independent manual cell or zero was lost'; end if;
  x := public.mutate_game_kpi_report('0099999999','replace',a,b,'second.xml','<file><updated/></file>','{}');
  if x->>'file_id' <> b::text or x#>>'{manual_entries,#3 YOUNG,creatingAdvantages.possessions}' <> '85' then raise exception 'Replacement lost the file or manual entries'; end if;
  x := public.mutate_game_kpi_report('0099999999','delete',a,gen_random_uuid());
  if not (x->>'conflict')::boolean then raise exception 'Stale file delete was not rejected'; end if;
  x := public.mutate_game_kpi_report('0099999999','delete',b,gen_random_uuid());
  if x->>'file_id' is not null or exists(select 1 from public.game_kpi_reports where game_id='0099999999' and xml_text is not null) then raise exception 'XML contents were not deleted'; end if;
  x := public.mutate_game_kpi_report('0099999999','upload',null,gen_random_uuid(),'stale.xml','<file/>','{}',p_expected_revision=>0);
  if not (x->>'conflict')::boolean then raise exception 'Stale empty browser restored a deleted XML'; end if;
  x := public.mutate_game_kpi_report('0099999999','config',b,gen_random_uuid(),p_config=>'{}',p_expected_config=>'{}');
  if not (x->>'conflict')::boolean then raise exception 'Deleted XML was resurrected by a stale edit'; end if;
  if exists(select 1 from public.game_kpi_reports where game_id='0099999998') then raise exception 'KPI operation crossed games'; end if;
end $$;
reset role;
rollback;

-- Advance entries require no file; first upload must retain them. Roll back all
-- reserved-game writes so the check cannot leave any synthetic production data.
begin;
set local role anon;
do $$
declare x jsonb; f uuid := gen_random_uuid();
begin
  if exists(select 1 from public.game_kpi_reports where game_id='0099999998') then raise exception 'Reserved verification game exists'; end if;
  x := public.mutate_game_kpi_report('0099999998','manual',null,gen_random_uuid(),p_player=>'NBA:42',p_column=>'creatingAdvantages.possessions',p_value=>'85');
  if x#>>'{manual_entries,NBA:42,creatingAdvantages.possessions}' <> '85' or x->>'file_id' is not null then raise exception 'Advance entry failed'; end if;
  x := public.mutate_game_kpi_report('0099999998','manual',null,gen_random_uuid(),p_player=>'NBA:42',p_column=>'creatingAdvantages.possessions',p_value=>'90');
  if not (x->>'conflict')::boolean then raise exception 'Stale advance cell overwrote another user'; end if;
  x := public.mutate_game_kpi_report('0099999998','upload',null,f,'first.xml','<file/>','{}',p_expected_revision=>1);
  if (x->>'conflict')::boolean or x#>>'{manual_entries,NBA:42,creatingAdvantages.possessions}' <> '85' then raise exception 'First XML lost advance entry'; end if;
  x := public.mutate_game_kpi_report('0099999998','manual',null,gen_random_uuid(),p_player=>'NBA:42',p_column=>'finishingPossessions.defShotAttempts',p_value=>'10');
  if not (x->>'conflict')::boolean then raise exception 'Upload boundary did not reject stale advance edit'; end if;
end $$;
reset role;
rollback;

-- Removing a player is game scoped and reversible; entries and file survive.
begin;
set local role anon;
do $$
declare x jsonb;
begin
  if exists(select 1 from public.game_kpi_reports where game_id='0099999998') then raise exception 'Reserved verification game exists'; end if;
  x := public.mutate_game_kpi_report('0099999998','manual',null,gen_random_uuid(),p_player=>'NBA:42',p_column=>'creatingAdvantages.possessions',p_value=>'85');
  x := public.mutate_game_kpi_report('0099999998','manual',null,gen_random_uuid(),p_player=>'NBA:42',p_column=>'player.hidden',p_value=>'1');
  if x#>>'{manual_entries,NBA:42,player.hidden}' <> '1' or x#>>'{manual_entries,NBA:42,creatingAdvantages.possessions}' <> '85' then raise exception 'Player removal lost existing entries'; end if;
  x := public.mutate_game_kpi_report('0099999998','manual',null,gen_random_uuid(),p_player=>'NBA:42',p_column=>'player.hidden',p_value=>'0');
  if not (x->>'conflict')::boolean then raise exception 'Stale restore was not rejected'; end if;
  x := public.mutate_game_kpi_report('0099999998','manual',null,gen_random_uuid(),p_player=>'NBA:42',p_column=>'player.hidden',p_value=>'0',p_expected_value=>'1');
  if x#>>'{manual_entries,NBA:42,player.hidden}' <> '0' then raise exception 'Player restore failed'; end if;
  begin
    perform public.mutate_game_kpi_report('0099999998','manual',null,gen_random_uuid(),p_player=>'NBA:42',p_column=>'player.hidden',p_value=>'99');
    raise exception 'Invalid visibility flag was allowed';
  exception when raise_exception then
    if sqlerrm <> 'Invalid player visibility' then raise; end if;
  end;
end $$;
reset role;
rollback;
