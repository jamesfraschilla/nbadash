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
