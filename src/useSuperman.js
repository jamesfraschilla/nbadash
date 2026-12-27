import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from './supabaseClient.js';
import { buildSupermanPossessions, supermanDefendingTeam, supermanActionId, taggedSupermanPossessions, summarizeSuperman } from './supermanPossessions.js';

export function useSuperman(game, gameId, segment = 'all') {
  const client = useQueryClient(), [busy, setBusy] = useState(false), [saveError, setSaveError] = useState('');
  const team = supermanDefendingTeam(game), id = team?.teamId;
  const key = ['superman-tags', String(gameId)];
  const query = useQuery({ queryKey: key, enabled: Boolean(gameId && team && supabase),
    queryFn: async () => {
      const { data, error } = await supabase.schema('public').from('game_superman_tags').select('*').eq('game_id', gameId).abortSignal(AbortSignal.timeout(8000));
      if (error) throw error; return data || [];
    }, staleTime: 5000, refetchInterval: 10000, retry: 1 });
  const index = useMemo(() => buildSupermanPossessions(String(game?.gameId) === String(gameId) ? game : null), [game, gameId]);
  const tags = query.data || [];
  const selected = useMemo(() => taggedSupermanPossessions(index, tags, id), [index, tags, id]);
  const keys = new Set(selected.map(p => p.key));
  const unresolved = tags.filter(t => t.active && String(t.defending_team_id) === String(id) && !index.byAction.has(String(t.anchor_action_number))).length;
  const stats = summarizeSuperman(taggedSupermanPossessions(index, tags, id, segment));
  const forAction = action => {
    const p = index.byAction.get(supermanActionId(action));
    return p?.defendingTeamId === String(id) ? p : null;
  };
  const toggle = async action => {
    const p = forAction(action);
    if (!p || busy || !supabase || !query.isSuccess) return;
    setBusy(true); setSaveError('');
    try {
      await client.cancelQueries({ queryKey: key });
      const active = !keys.has(p.key);
      const matching = tags.filter(t => t.active && String(t.defending_team_id) === String(id) && index.byAction.get(String(t.anchor_action_number))?.key === p.key);
      const targets = active ? [tags.find(t => Number(t.anchor_action_number) === p.anchorActionNumber && String(t.defending_team_id) === String(id))
        || { anchor_action_number: p.anchorActionNumber, revision: 0 }] : matching;
      for (const row of targets) {
        const { data, error } = await supabase.schema('public').rpc('set_game_superman_tag', {
          p_game_id: String(gameId), p_defending_team_id: String(id), p_anchor: row.anchor_action_number,
          p_period: p.period, p_selected: Number(action.actionNumber), p_active: active,
          p_expected_revision: row.revision, p_operation_id: crypto.randomUUID(),
        });
        if (error) throw error;
        if (!data?.row || data.conflict) throw Error('This possession changed in another window. Reloaded tags; please try again.');
        client.setQueryData(key, prior => [...(prior || []).filter(t => !(t.anchor_action_number === data.row.anchor_action_number && t.defending_team_id === data.row.defending_team_id)), data.row]);
      }
      return true;
    } catch (e) { setSaveError(e.message || 'Superman tag could not be saved.'); return false; }
    finally { await client.invalidateQueries({ queryKey: key }); setBusy(false); }
  };
  return { team, stats, ready: query.isSuccess && !unresolved, busy, error: saveError || (query.isError ? 'Superman tags could not be loaded.' : unresolved ? `${unresolved} saved Superman tag(s) await matching play-by-play.` : ''),
    toggle, forAction, tagged: action => { const p = forAction(action); return Boolean(p && keys.has(p.key)); } };
}
