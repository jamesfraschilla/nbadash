import { supabase } from './supabaseClient.js';
import { parseKpiXml } from './kpiXml.js';

const METADATA = 'game_id,file_id,file_name,config,manual_entries,revision,updated_at';
const client = () => {
  if (!supabase) throw new Error('Shared KPI storage is unavailable.');
  return supabase.schema('public');
};
export async function fetchSharedKpiReport(gameId) {
  const { data, error } = await client().from('game_kpi_reports').select(METADATA).eq('game_id', gameId).maybeSingle();
  if (error) throw error;
  return data;
}
export async function fetchSharedKpiXml(gameId, fileId) {
  const { data, error } = await client().from('game_kpi_reports').select('xml_text').eq('game_id', gameId).eq('file_id', fileId).maybeSingle();
  if (error) throw error;
  if (!data?.xml_text) throw new Error('The shared XML changed while loading. Please retry.');
  return parseKpiXml(data.xml_text);
}
export function uploadFromSharedKpi(metadata, parsed) {
  return metadata?.file_id && parsed ? { fileName: metadata.file_name, documentId: metadata.file_id, parsed,
    playerField: metadata.config?.playerField ?? parsed.playerField, metricField: metadata.config?.metricField ?? parsed.metricField,
    mappings: metadata.config?.mappings || {}, playerMappings: metadata.config?.playerMappings || {} } : null;
}
export async function mutateSharedKpiReport(gameId, action, metadata, extra = {}) {
  const { data, error } = await client().rpc('mutate_game_kpi_report', {
    p_game_id: gameId, p_action: action, p_expected_file_id: metadata?.file_id || null,
    p_operation_id: crypto.randomUUID(), p_expected_revision: action === 'upload' ? metadata?.revision || 0 : null, ...extra,
  });
  if (error) throw error;
  if (!data || typeof data.revision !== 'number') throw new Error('The shared KPI save was not confirmed.');
  return data;
}
