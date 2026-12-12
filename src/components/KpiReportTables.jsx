import { useMemo, useRef, useState } from "react";
import { KPI_REPORT_SECTIONS } from "../kpiReportDefinitions.js";
import { applyOfficialKpiStats, NBA_KPI_FIELDS } from "../kpiOfficialStats.js";
import { applyManualKpiDenominators, manualKpiPlayerKey, manualKpiStorageKey, parseManualKpiCount } from "../kpiManualDenominators.js";
import KpiXmlUploader from "./KpiXmlUploader.jsx";
import BoxScoreClipsDialog from "./BoxScoreClipsDialog.jsx";
import { buildXmlKpiReport } from "../kpiXml.js";
import { buildKpiClipIndex, kpiClipKey } from "../kpiClips.js";
import clipStyles from "./StatClipValue.module.css";
import { useGame } from "../queries.js";
import styles from "./KpiReportTables.module.css";

const EMPTY_REPORT = {};

function cellValue(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : "";
  return typeof value === "string" ? value : "";
}

function ReportTable({ definition, data = {}, seasonGames, clipIndex, select, editManual }) {
  const valueCell = (column, value, row) => {
    if (column.manual) {
      if (!row) return cellValue(value);
      const label = `${row.player}: ${definition.title} · ${column.label}${column.context ? ` (${column.context})` : ""}`;
      return <input className={styles.manualCount} type="number" min="0" step="1" inputMode="numeric" aria-label={label}
        placeholder="Enter" value={value ?? ""} onChange={event => editManual(row, definition.key, column.key, event.target.value)} />;
    }
    const key = kpiClipKey(definition.key, column.key, row?.id);
    const entries = clipIndex.get(key) || [];
    const display = cellValue(value);
    if (!entries.length && display === "") return "";
    return <button type="button" className={clipStyles.value} aria-label={`${row?.player || "Total"}: ${definition.title} · ${column.label} ${display === "" ? "—" : display} — view plays`}
      onClick={() => select({ key, playerName: row?.player || "Total", stat: `kpi:${key}`, label: column.label, value: display === "" ? "—" : display,
        compareCoverage: !column.emphasis, coverageMessage: "Some events have no verified video timing. NBA totals, including SP, may not have individually identifiable plays in the feed." })}>{display === "" ? "—" : display}</button>;
  };
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  const emphasisClass = (column) => column.emphasis === "score" ? styles.score : column.emphasis === "rating" ? styles.rating : "";
  return <section className={styles.card} aria-label={definition.title}>
    <header className={styles.cardHeading}>
      <h3>{definition.title}</h3>
      {definition.subtitle && <span>{definition.subtitle}</span>}
    </header>
    <div className={styles.tableWrap} tabIndex={0} role="region" aria-label={`${definition.title} table scroll area`}>
      <table className={`${styles.table} ${definition.key === "totals" ? styles.totalsTable : ""}`}>
        <caption className={styles.visuallyHidden}>{definition.title}</caption>
        <thead><tr>
          <th scope="col" className={styles.player}>Player</th>
          {definition.columns.map((column) => <th scope="col" key={column.key} className={emphasisClass(column)} title={Object.hasOwn(NBA_KPI_FIELDS[definition.key] || {}, column.key) ? "Official NBA data only; blank until the exact statistic and player match are available." : undefined}>
            <span>{column.label}</span>
            {column.context && <small className={styles.context}>{column.context}</small>}
            {column.weight && <small className={styles.weight}>{column.weight}</small>}
          </th>)}
        </tr></thead>
        <tbody>{rows.length ? rows.map((row, index) => <tr key={row.id || `${row.player}-${index}`}>
          <th scope="row" className={styles.player}>{cellValue(row.player)}</th>
          {definition.columns.map((column) => <td key={column.key} className={emphasisClass(column)}>{valueCell(column, row.values?.[column.key], row)}</td>)}
        </tr>) : <tr><td colSpan={definition.columns.length + 1} className={styles.empty}>No player data loaded.</td></tr>}</tbody>
        <tfoot>
          <tr className={styles.totalRow}><th scope="row" className={styles.player}>Total</th>
            {definition.columns.map((column) => <td key={column.key} className={emphasisClass(column)}>{valueCell(column, data?.totals?.[column.key])}</td>)}
          </tr>
          <tr className={styles.averageRow}><th scope="row" className={styles.player}>Season Avg{Number.isInteger(seasonGames) && seasonGames > 0 ? <small>({seasonGames} games)</small> : null}</th>
            {definition.columns.map((column) => <td key={column.key}>{cellValue(data?.seasonAverage?.[column.key])}</td>)}
          </tr>
        </tfoot>
      </table>
    </div>
  </section>;
}

// XML supplies row membership and event counts; NBA-owned columns are applied last.
export default function KpiReportTables({ gameId, game, report = EMPTY_REPORT, compact = false }) {
  const storageKey = `kpi-xml-preview:v1:${gameId}`;
  const [upload, setUpload] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      return saved?.parsed?.instances?.length && Array.isArray(saved.parsed.fieldNames) ? saved : null;
    } catch { return null; }
  });
  const [storageError, setStorageError] = useState("");
  const [selection, setSelection] = useState(null);
  const [manualEntries, setManualEntries] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(manualKpiStorageKey(gameId)));
      return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
    } catch { return {}; }
  });
  const [manualError, setManualError] = useState("");
  const editManual = (row, section, column, raw) => {
    const count = parseManualKpiCount(raw);
    if (raw !== "" && count === undefined) { setManualError("Enter a non-negative whole number for possessions and shot attempts."); return; }
    const key = manualKpiPlayerKey(row.player);
    const next = { ...manualEntries, [key]: { ...manualEntries[key], [`${section}.${column}`]: count ?? "" } };
    setManualEntries(next); setManualError("");
    try { localStorage.setItem(manualKpiStorageKey(gameId), JSON.stringify(next)); }
    catch { setManualError("The entry is available in this view but could not be saved. Keep this page open."); }
  };
  const updateUpload = value => {
    setUpload(value); setSelection(null); setStorageError("");
    try { if (value) localStorage.setItem(storageKey, JSON.stringify(value)); else localStorage.removeItem(storageKey); }
    catch { setStorageError("The import is available in this view, but browser storage is full or unavailable. Keep this page open."); }
  };
  const importedReport = useMemo(() => upload ? buildXmlKpiReport(upload, game) : report, [upload, game, report]);
  const nbaReport = useMemo(() => applyOfficialKpiStats(importedReport, game, gameId), [importedReport, game, gameId]);
  const officialReport = useMemo(() => applyManualKpiDenominators(nbaReport, manualEntries), [nbaReport, manualEntries]);
  const clipIndex = useMemo(() => buildKpiClipIndex(officialReport, String(game?.gameId) === String(gameId) ? game : undefined), [officialReport, game, gameId]);
  const root = useRef(null);
  const [error, setError] = useState("");
  const openFullscreen = async () => {
    try { await root.current?.requestFullscreen(); }
    catch { setError("Full Screen is unavailable in this browser."); }
  };
  return <section ref={root} className={`${styles.reports} ${compact ? styles.compact : ""}`} aria-label="Game KPI reports" data-game-id={gameId}>
    <div className={styles.heading}>
      <div><h2>Game KPI Tables</h2><p>Player rows come from XML. Designated stats use official NBA data; unavailable stats remain blank.</p></div>
      <button type="button" className={styles.fullscreenButton} onClick={openFullscreen}>Full Screen</button>
      <button type="button" className={styles.exitFullscreen} onClick={() => { void document.exitFullscreen(); }}>Exit Full Screen</button>
    </div>
    <KpiXmlUploader gameId={gameId} game={game} upload={upload} onChange={updateUpload} />
    <p className={styles.manualHint}>Enter Poss # and Shot Att # directly in each player row. Manual entries are saved for this game on this browser; totals appear when every player has an entry.</p>
    {manualError && <p role="alert">{manualError}</p>}
    {storageError && <p role="alert">{storageError}</p>}
    {error && <p role="alert">{error}</p>}
    <div className={styles.stack}>{KPI_REPORT_SECTIONS.map((definition) => <ReportTable key={definition.key}
      definition={definition} data={officialReport?.[definition.key]} seasonGames={officialReport?.seasonGames} clipIndex={clipIndex} select={setSelection} editManual={editManual} />)}</div>
    {selection && <BoxScoreClipsDialog key={selection.key} selection={selection} entries={clipIndex.get(selection.key) || []} segmentLabel="Full game · KPI" onClose={() => setSelection(null)} />}
  </section>;
}

function FullGameKpiReports({ gameId, fallback }) {
  const { data } = useGame(gameId);
  return <KpiReportTables key={gameId} gameId={gameId} game={data || (!fallback?.segmentDataQuality ? fallback : undefined)} compact />;
}

export function GameKpiTables({ gameId, game }) {
  const [collapsed, setCollapsed] = useState(true);
  return <section className={`${styles.dashboard} ${collapsed ? "" : styles.expanded}`} aria-label="KPIs">
    <button type="button" className={styles.toggle} aria-expanded={!collapsed} onClick={() => setCollapsed((value) => !value)}>
      <span>KPIs</span><span aria-hidden="true">{collapsed ? "+" : "−"}</span>
    </button>
    {!collapsed && <FullGameKpiReports gameId={gameId} fallback={game} />}
  </section>;
}
