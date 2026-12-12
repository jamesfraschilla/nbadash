export async function mockSharedKpiReports(surface, backend = { store: new Map(), failWrites: false, requests: [] }) {
  await surface.route('**/rest/v1/game_kpi_reports**', route => {
    const url = new URL(route.request().url());
    const gameId = url.searchParams.get('game_id')?.replace(/^eq\./, '');
    const row = backend.store.get(gameId);
    backend.requests.push({ type: 'read', gameId, select: url.searchParams.get('select') });
    const fileId = url.searchParams.get('file_id')?.replace(/^eq\./, '');
    const data = !row || (fileId && fileId !== row.file_id) ? []
      : url.searchParams.get('select') === 'xml_text' ? [{ xml_text: row.xml_text }]
      : [{ ...row, xml_text: undefined }];
    return route.fulfill({ json: data });
  });
  await surface.route('**/rest/v1/rpc/mutate_game_kpi_report', async route => {
    if (backend.failWrites) return route.fulfill({ status: 503, json: { message: 'Storage temporarily unavailable' } });
    const p = route.request().postDataJSON();
    if (p.p_action === 'manual' && backend.delayManualMs) await new Promise(resolve => setTimeout(resolve, backend.delayManualMs));
    backend.beforeWrite?.(p);
    backend.requests.push({ type: 'write', gameId: p.p_game_id, action: p.p_action });
    const row = structuredClone(backend.store.get(p.p_game_id) || { game_id: p.p_game_id, file_id: null, file_name: null, xml_text: null, config: {}, manual_entries: {}, revision: 0 });
    const equal = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    let conflict = row.file_id !== p.p_expected_file_id || (p.p_action === 'upload' && p.p_expected_revision != null && row.revision !== p.p_expected_revision);
    if (!conflict) {
      if (['upload', 'replace'].includes(p.p_action)) {
        conflict = p.p_action === 'upload' ? Boolean(row.file_id) : !row.file_id;
        if (!conflict) Object.assign(row, { file_id: p.p_operation_id, file_name: p.p_file_name, xml_text: p.p_xml_text, config: p.p_config });
      } else if (p.p_action === 'delete') Object.assign(row, { file_id: null, file_name: null, xml_text: null, config: {} });
      else if (p.p_action === 'config') {
        conflict = !equal(row.config, p.p_expected_config) && !equal(row.config, p.p_config);
        if (!conflict) row.config = p.p_config;
      } else if (p.p_action === 'manual') {
        const current = row.manual_entries[p.p_player]?.[p.p_column];
        conflict = !equal(current, p.p_expected_value) && !equal(current, p.p_value);
        if (!conflict) row.manual_entries[p.p_player] = { ...row.manual_entries[p.p_player], [p.p_column]: p.p_value };
      }
    }
    if (!conflict) { row.revision++; row.updated_at = new Date().toISOString(); backend.store.set(p.p_game_id, row); }
    return route.fulfill({ json: { ...row, xml_text: undefined, conflict } });
  });
  return backend;
}
