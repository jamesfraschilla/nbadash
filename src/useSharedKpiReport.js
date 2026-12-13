import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchSharedKpiReport, fetchSharedKpiXml, mutateSharedKpiReport, uploadFromSharedKpi } from './sharedKpiReports.js';
import { manualKpiEntryKey } from './kpiManualDenominators.js';

const configOf = upload => ({ playerField: upload.playerField, metricField: upload.metricField, mappings: upload.mappings || {}, playerMappings: upload.playerMappings || {} });
export function useSharedKpiReport(gameId) {
  const [metadata, setMetadata] = useState(null), [document, setDocument] = useState(null);
  const remote = useRef(null), documentRef = useRef(null), queue = useRef(Promise.resolve()), count = useRef(0), tail = useRef(new Map());
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const draftKey = `kpi-report-pending:v1:${gameId}`;
  const [drafts, setDrafts] = useState(() => {
    try {
      const value = JSON.parse(localStorage.getItem(draftKey));
      return value && typeof value === 'object' && !Array.isArray(value)
        && Object.values(value).every(d => d && typeof d.player === 'string' && typeof d.column === 'string' && typeof d.token === 'string'
          && (d.value === null || (Number.isSafeInteger(d.value) && d.value >= 0 && d.value <= 1000000))) ? value : {};
    } catch { return {}; }
  });
  const backupAvailable = useRef(true);
  const manualSaveFailed = useRef(false);
  const draftRef = useRef(drafts);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const updateDrafts = useCallback(value => {
    draftRef.current = value; setDrafts(value);
    if (!Object.keys(value).length) {
      backupAvailable.current = true;
      try { localStorage.removeItem(draftKey); } catch { /* No unsaved entry needs a backup. */ }
      return;
    }
    try { localStorage.setItem(draftKey, JSON.stringify(value)); backupAvailable.current = true; }
    catch { backupAvailable.current = false; }
  }, [draftKey]);
  const apply = useCallback(async (row, parsed) => {
    if (!alive.current || (!row && remote.current) || (row && remote.current && row.revision < remote.current.revision)) return;
    let nextDocument = documentRef.current;
    if (!row?.file_id) nextDocument = null;
    else if (nextDocument?.id !== row.file_id) nextDocument = { id: row.file_id, parsed: parsed || await fetchSharedKpiXml(gameId, row.file_id) };
    if (!alive.current || (!row && remote.current) || (row && remote.current && row.revision < remote.current.revision)) return;
    documentRef.current = nextDocument; remote.current = row;
    setDocument(nextDocument); setMetadata(row); setReady(true);
  }, [gameId]);
  const refresh = useCallback(async () => {
    if (count.current) return;
    try {
      const row = await fetchSharedKpiReport(gameId);
      if (!count.current) { await apply(row); if (!manualSaveFailed.current || !Object.keys(draftRef.current).length) setError(''); }
    } catch (e) { if (alive.current) { setError(`Shared KPIs could not be loaded. ${e.message || ''}`); setReady(false); } }
  }, [gameId, apply]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => { if (documentThisVisible()) void refresh(); }, 10000);
    const listener = () => { void refresh(); };
    window.addEventListener('focus', listener); window.addEventListener('online', listener);
    return () => { clearInterval(timer); window.removeEventListener('focus', listener); window.removeEventListener('online', listener); };
  }, [refresh]);
  const enqueue = useCallback(task => {
    count.current++; setBusy(true);
    const next = queue.current.catch(() => {}).then(task);
    queue.current = next;
    return next.finally(() => { count.current--; if (!count.current) tail.current.clear(); if (alive.current) setBusy(count.current > 0); });
  }, []);
  const changeFile = async (upload, action) => {
    const base = remote.current;
    await enqueue(async () => {
      try {
        const row = await mutateSharedKpiReport(gameId, action, base, upload ? { p_file_name: upload.fileName, p_xml_text: upload.xmlText, p_config: configOf(upload) } : {});
        await apply(row, row.conflict ? undefined : upload?.parsed);
        if (row.conflict) throw new Error('This game’s XML changed before your save. The saved file was kept; review it before trying again.');
        setError('');
      } catch (e) { setError(e.message || 'The XML was not saved.'); throw e; }
    });
  };
  const changeConfig = async upload => {
    const base = remote.current;
    await enqueue(async () => {
      try {
        const row = await mutateSharedKpiReport(gameId, 'config', base, { p_config: configOf(upload), p_expected_config: base?.config || {} });
        await apply(row);
        if (row.conflict) throw new Error('Another user changed the XML mappings. Their changes were kept; select your mapping again to retry.');
        setError('');
      } catch (e) { setError(e.message || 'The mapping was not saved.'); }
    });
  };
  const saveManual = (draft, rebase = false) => {
    const path = `${draft.player}\n${draft.column}`;
    const base = remote.current;
    const expected = rebase ? base?.manual_entries?.[draft.player]?.[draft.column] ?? null
      : tail.current.has(path) ? tail.current.get(path) : base?.manual_entries?.[draft.player]?.[draft.column] ?? null;
    tail.current.set(path, draft.value);
    void enqueue(async () => {
      try {
        const row = await mutateSharedKpiReport(gameId, 'manual', base, { p_player: draft.player, p_column: draft.column, p_value: draft.value, p_expected_value: expected });
        await apply(row);
        if (row.conflict) throw new Error('Another user changed this cell or XML. Your unsaved entry is kept below; review it and use Retry entries to publish it.');
        if (draftRef.current[path]?.token === draft.token) { const next = { ...draftRef.current }; delete next[path]; updateDrafts(next); }
        if (!Object.keys(draftRef.current).length) { manualSaveFailed.current = false; setError(''); }
      } catch (e) {
        manualSaveFailed.current = true;
        if (alive.current) setError(`Entry not shared. ${e.message || 'Please retry.'}${backupAvailable.current ? '' : ' Browser backup is also unavailable. Keep this page open and retry.'}`);
      }
    });
  };
  const editManual = (row, section, column, value) => {
    const draft = { player: manualKpiEntryKey(row, manualEntries, `${section}.${column}`), column: `${section}.${column}`, value: value === '' ? null : value, token: crypto.randomUUID() };
    const path = `${draft.player}\n${draft.column}`;
    updateDrafts({ ...draftRef.current, [path]: draft }); saveManual(draft);
  };
  const manualEntries = useMemo(() => {
    const result = structuredClone(metadata?.manual_entries || {});
    for (const draft of Object.values(drafts)) result[draft.player] = { ...result[draft.player], [draft.column]: draft.value };
    return result;
  }, [metadata, drafts]);
  return { upload: uploadFromSharedKpi(metadata, document?.parsed), manualEntries, ready, busy, error, backupAvailable: backupAvailable.current,
    pending: Object.keys(drafts).length, refresh, changeFile, changeConfig, editManual,
    retryEntries: () => Object.values(draftRef.current).forEach(draft => saveManual(draft, true)) };
}
function documentThisVisible() { return typeof document === 'undefined' || document.visibilityState !== 'hidden'; }
