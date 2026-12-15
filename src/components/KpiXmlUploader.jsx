import { useRef, useState } from 'react';
import { KPI_XML_TARGETS, parseKpiXml, suggestKpiMetric, kpiRoster, matchKpiPlayer, decodeKpiXml, kpiImportInstances, kpiImportNames, kpiInstanceTags } from '../kpiXml.js';
import styles from './KpiReportTables.module.css';

export default function KpiXmlUploader({ gameId, game, upload, onChange, onFile, ready, saving }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const roster = kpiRoster(game);
  const read = async event => {
    const mode = event.target.dataset.mode || "upload";
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const current = ++revision.current;
    setBusy(true); setError('');
    try {
      if (file.size > 5_000_000) throw new Error('Choose an XML file smaller than 5 MB.');
      const xmlText = decodeKpiXml(await file.arrayBuffer());
      const parsed = parseKpiXml(xmlText);
      if (parsed.gameIds.some(id => id !== String(gameId))) throw new Error('The XML GameID does not match this game. The previous import has been kept.');
      if (current !== revision.current) return;
      await onFile({ fileName: file.name, xmlText, parsed, playerField: parsed.playerField, metricField: parsed.metricField, mappings: {}, playerMappings: {} }, mode);
    } catch (e) { if (current === revision.current) setError(e.message || 'The XML could not be read.'); }
    finally { if (current === revision.current) setBusy(false); }
  };
  const tags = upload ? [...new Set(kpiImportInstances(upload, roster).flatMap(i => kpiInstanceTags(i, upload.metricField)))] : [];
  const names = upload ? kpiImportNames(upload, roster) : [];
  const update = change => { void onChange({ ...upload, ...change }); };
  const disabled = busy || saving || !ready;
  const remove = async () => {
    if (!upload || !window.confirm(`Delete "${upload.fileName}" from this game for everyone?`)) return;
    setError("");
    try { await onFile(null, "delete"); } catch (e) { setError(e.message || "The XML was not deleted."); }
  };
  return <div className={styles.importer}>
    <div className={styles.importActions}>
      <label className={`${styles.uploadButton} ${disabled || upload ? styles.disabled : ""}`}>Upload XML<input type="file" data-mode="upload" accept=".xml,application/xml,text/xml" aria-label="Upload KPI XML" disabled={disabled || Boolean(upload)} onChange={read} /></label>
      <label className={`${styles.uploadButton} ${disabled || !upload ? styles.disabled : ""}`}>Replace XML<input type="file" data-mode="replace" accept=".xml,application/xml,text/xml" aria-label="Replace KPI XML" disabled={disabled || !upload} onChange={read} /></label>
      <button type="button" disabled={disabled || !upload} onClick={remove}>Delete XML</button>
      <span role="status">{upload ? `Current XML: ${upload.fileName}` : ready ? "No XML uploaded" : "Loading XML…"}{busy ? " · Reading XML…" : ""}</span>
    </div>
    {upload?.metricField === '@habits' && <p>Habits export recognized: {kpiImportInstances(upload, roster).length} player instances · {upload.parsed.instances.length - kpiImportInstances(upload, roster).length} team/timeline copies excluded. All KPI label groups are read together. Enter Poss # and Shot Att # manually in the tables.</p>}
    {error && <p role="alert">{error}</p>}
    {upload && kpiImportInstances(upload, roster).some(i => !i.timing) && <p>{kpiImportInstances(upload, roster).filter(i => !i.timing).length} instances have missing or invalid Period/GameTime. They can populate counts, but their clips will be unavailable.</p>}
    {upload && <details open={!upload.playerField || !upload.metricField || tags.some(t => !(upload.mappings[t] ?? suggestKpiMetric(t))) || names.some(n => !(upload.playerMappings[n] ?? matchKpiPlayer(n, roster)))}>
      <summary>XML fields and player matches</summary>
      <fieldset className={styles.mappingGrid} disabled={disabled}>
        <label>Player field<select value={upload.playerField} onChange={e => update({ playerField: e.target.value })}><option value="">Choose a field</option>{upload.parsed.fieldNames.map(f => <option key={f}>{f}</option>)}</select></label>
        <label>Stat field<select value={upload.metricField} onChange={e => update({ metricField: e.target.value, mappings: {} })}><option value="">Choose a field</option>{upload.parsed.profile === "habits" && <option value="@habits">Habits export (all KPI groups)</option>}{upload.parsed.fieldNames.map(f => <option key={f}>{f}</option>)}</select></label>
      </fieldset>
      <p>Each mapped instance counts as one event. NBA-owned values stay official. Scores use the displayed weights; ratings also need your manual possession and shot-attempt entries.</p>
      <fieldset className={styles.mappingGrid} disabled={disabled}>{tags.map(tag => <label key={tag}>{tag}<select aria-label={`Map XML stat ${tag}`} value={upload.mappings[tag] ?? suggestKpiMetric(tag)} onChange={e => update({ mappings: { ...upload.mappings, [tag]: e.target.value } })}>
        <option value="">Not mapped</option>{KPI_XML_TARGETS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
      </select></label>)}</fieldset>
      <fieldset className={styles.mappingGrid} disabled={disabled}>{names.map(name => <label key={name}>{name}<select aria-label={`NBA player for ${name}`} value={upload.playerMappings[name] ?? matchKpiPlayer(name, roster)} onChange={e => update({ playerMappings: { ...upload.playerMappings, [name]: e.target.value } })}>
        <option value="">Choose NBA player</option>{roster.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>)}</fieldset>
    </details>}
  </div>;
}
