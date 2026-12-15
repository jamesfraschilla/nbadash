import { createPortal } from "react-dom";
import { sortKpiRows } from "../kpiReportSort.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { KPI_REPORT_SECTIONS } from "../kpiReportDefinitions.js";
import { applyOfficialKpiStats, NBA_KPI_FIELDS } from "../kpiOfficialStats.js";
import { applyManualKpiDenominators, parseManualKpiCount } from "../kpiManualDenominators.js";
import { calculateKpiReport, formatKpiCalculation } from "../kpiCalculations.js";
import { useSharedKpiReport } from "../useSharedKpiReport.js";
import KpiXmlUploader from "./KpiXmlUploader.jsx";
import BoxScoreClipsDialog from "./BoxScoreClipsDialog.jsx";
import { populateKpiPlayers, filterRemovedKpiPlayers, isKpiPlayerHidden } from "../kpiReportPlayers.js";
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

function ReportTable({ definition, data = {}, seasonGames, clipIndex, select, editManual, manualDisabled, hideManual = false, sort, onSort, removePlayer }) {
  const columns = definition.columns.filter(column => !hideManual || !column.manual);
  const toggleSort = key => onSort({ key, direction: sort?.key === key
    ? sort.direction === "ascending" ? "descending" : "ascending"
    : key === "player" ? "ascending" : "descending" });
  const sortDirection = key => sort?.key === key ? sort.direction : "none";
  const sortIndicator = key => sort?.key === key && <span className={styles.sortIndicator} aria-hidden="true">{sort.direction === "ascending" ? "▲" : "▼"}</span>;
  const valueCell = (column, value, row) => {
    if (column.manual) {
      if (!row) return cellValue(value);
      const label = `${row.player}: ${definition.title} · ${column.label}${column.context ? ` (${column.context})` : ""}`;
      return <input className={styles.manualCount} type="number" min="0" step="1" inputMode="numeric" aria-label={label}
        disabled={manualDisabled} placeholder="Enter" value={value ?? ""} onChange={event => editManual(row, definition.key, column.key, event.target.value)} />;
    }
    const key = kpiClipKey(definition.key, column.key, row?.id);
    const entries = clipIndex.get(key) || [];
    const display = column.emphasis && typeof value === "number" ? formatKpiCalculation(definition.key, column.key, value) : cellValue(value);
    const missing = (row ? row.calculationMissing : data.calculationMissing)?.[column.key] || [];
    const calculationNote = missing.length ? `Needs ${missing.join(", ")}.` : "";
    if (!entries.length && display === "") return calculationNote && (data.rows || []).length
      ? <span className={styles.pendingCalculation} title={calculationNote} aria-label={`${column.label}: ${calculationNote}`}>—</span> : "";
    return <button type="button" className={clipStyles.value} aria-label={`${row?.player || "Total"}: ${definition.title} · ${column.label} ${display === "" ? "—" : display} — view plays`}
      title={calculationNote || undefined} onClick={() => select({ key, calculationNote, playerName: row?.player || "Total", stat: `kpi:${key}`, label: column.label, value: display === "" ? "—" : display,
        compareCoverage: !column.emphasis, showCoverageNotice: false })}>{display === "" ? "—" : display}</button>;
  };
  const rows = sortKpiRows(data?.rows, sort);
  const emphasisClass = (column) => column.emphasis === "score" ? styles.score : column.emphasis === "rating" ? styles.rating : "";
  return <section className={styles.card} aria-label={definition.title}>
    <header className={styles.cardHeading}>
      <h3>{definition.title}</h3>
      {definition.subtitle && <span>{definition.subtitle}</span>}
    </header>
    {data.calculationWarning && <p className={styles.manualHint}>{data.calculationWarning}</p>}
    <div className={styles.tableWrap} tabIndex={0} role="region" aria-label={`${definition.title} table scroll area`}>
      <table className={`${styles.table} ${styles[definition.key] || ""} ${definition.key === "totals" ? styles.totalsTable : ""}`}>
        <caption className={styles.visuallyHidden}>{definition.title}</caption>
        <thead><tr>
          <th scope="col" className={styles.player} aria-sort={sortDirection("player")}><button type="button" className={styles.sortHeader} onClick={() => toggleSort("player")} title="Sort by player">Player{sortIndicator("player")}</button></th>
          {columns.map((column) => <th scope="col" key={column.key} className={emphasisClass(column)} aria-sort={sortDirection(column.key)} title={column.key === 'sp' ? column.calculation : Object.hasOwn(NBA_KPI_FIELDS[definition.key] || {}, column.key) ? "Official NBA data only; blank until the exact statistic and player match are available." : column.calculation}>
            <button type="button" className={styles.sortHeader} aria-label={[column.label, column.context, column.weight].filter(Boolean).join(" ")} onClick={() => toggleSort(column.key)} title={`Sort by ${column.label}${column.context ? ` (${column.context})` : ""}`}>
            <span className={column.shortLabel ? styles.hasShortLabel : undefined}>{column.label}</span>
            {column.shortLabel && <span className={styles.shortLabel} aria-hidden="true">{column.shortLabel}</span>}
            {column.context && <small className={styles.context}>{column.context}</small>}
            {column.weight && <small className={styles.weight}>{column.weight}</small>}
            {sortIndicator(column.key)}</button>
          </th>)}
        </tr></thead>
        <tbody>{rows.length ? rows.map((row, index) => <tr key={row.id || `${row.player}-${index}`}>
          <th scope="row" aria-label={cellValue(row.player)} className={`${styles.player} ${styles.removablePlayer}`}><button type="button" className={styles.removePlayer} disabled={manualDisabled} aria-label={`Remove ${row.player} from KPI tables`} title="Remove player from this game's KPI tables" onClick={() => removePlayer(row)} />{cellValue(row.player)}</th>
          {columns.map((column) => <td key={column.key} className={emphasisClass(column)}>{valueCell(column, row.values?.[column.key], row)}</td>)}
        </tr>) : <tr><td colSpan={columns.length + 1} className={styles.empty}>No player data loaded.</td></tr>}</tbody>
        <tfoot>
          <tr className={styles.totalRow}><th scope="row" className={styles.player}>Total</th>
            {columns.map((column) => <td key={column.key} className={emphasisClass(column)}>{valueCell(column, data?.totals?.[column.key])}</td>)}
          </tr>
          <tr className={styles.averageRow}><th scope="row" className={styles.player}>Season Avg{Number.isInteger(seasonGames) && seasonGames > 0 ? <small>({seasonGames} games)</small> : null}</th>
            {columns.map((column) => <td key={column.key}>{cellValue(data?.seasonAverage?.[column.key])}</td>)}
          </tr>
        </tfoot>
      </table>
    </div>
  </section>;
}

// Box scores seed rows before XML; NBA-owned columns are applied last.
export default function KpiReportTables({ gameId, game, report = EMPTY_REPORT, compact = false, toolbarTarget }) {
  const shared = useSharedKpiReport(gameId);
  const upload = shared.upload;
  const [sorts, setSorts] = useState({});
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [selection, setSelection] = useState(null);
  const [manualError, setManualError] = useState("");
  const editManual = (row, section, column, raw) => {
    const count = parseManualKpiCount(raw);
    if (raw !== "" && (count === undefined || count > 1000000)) { setManualError("Enter a non-negative whole count up to 1000000."); return; }
    setManualError(""); shared.editManual(row, section, column, count ?? "");
  };
  const importedReport = useMemo(() => upload ? buildXmlKpiReport(upload, game) : report, [upload, game, report]);
  const playerReport = useMemo(() => populateKpiPlayers(importedReport, game, gameId, !upload), [importedReport, game, gameId, upload]);
  const visibleReport = useMemo(() => filterRemovedKpiPlayers(playerReport, shared.manualEntries), [playerReport, shared.manualEntries]);
  const removedPlayers = useMemo(() => [...new Map(KPI_REPORT_SECTIONS.flatMap(section => playerReport[section.key]?.rows || [])
    .filter(row => isKpiPlayerHidden(row, shared.manualEntries)).map(row => [row.nbaPlayerId || row.player, row])).values()], [playerReport, shared.manualEntries]);
  const setPlayerRemoved = (row, removed) => shared.editManual(row, 'player', 'hidden', removed ? 1 : 0);
  const nbaReport = useMemo(() => applyOfficialKpiStats(visibleReport, game, gameId), [visibleReport, game, gameId]);
  const countedReport = useMemo(() => applyManualKpiDenominators(nbaReport, shared.manualEntries), [nbaReport, shared.manualEntries]);
  const officialReport = useMemo(() => upload ? calculateKpiReport(countedReport) : countedReport, [upload, countedReport]);
  const clipIndex = useMemo(() => buildKpiClipIndex(officialReport, String(game?.gameId) === String(gameId) ? game : undefined), [officialReport, game, gameId]);
  const exportPdf = async () => {
    setExporting(true); setExportError("");
    try {
      const { downloadKpiReportPdf } = await import("../kpiReportPdf.js");
      await downloadKpiReportPdf(officialReport, game, sorts);
    } catch { setExportError("The KPI PDF could not be exported. Please try again."); }
    finally { setExporting(false); }
  };
  const root = useRef(null);
  useEffect(() => {
    const keyboard = () => { if (root.current) root.current.dataset.inputMode = "keyboard"; };
    window.addEventListener("keydown", keyboard, true);
    return () => window.removeEventListener("keydown", keyboard, true);
  }, []);
  const [error, setError] = useState("");
  const openFullscreen = async () => {
    try { await root.current?.requestFullscreen(); }
    catch { setError("Full Screen is unavailable in this browser."); }
  };
  return <section ref={root} onPointerDownCapture={event => { event.currentTarget.dataset.inputMode = event.pointerType === "touch" ? "touch" : "pointer"; }} className={`${styles.reports} ${compact ? styles.compact : ""}`} aria-label="Game KPI reports" data-game-id={gameId}>
    {compact && toolbarTarget && createPortal(<button type="button" className={styles.exportButton}
      disabled={exporting || !shared.ready || !upload || shared.busy || shared.pending > 0 || String(game?.gameId) !== String(gameId)}
      onClick={exportPdf}>{exporting ? "Exporting…" : "Export"}</button>, toolbarTarget)}
    {exportError && <p role="alert">{exportError}</p>}
    {!compact && <>
    <div className={styles.heading}>
      <div><h2>Game KPI Tables</h2><p>Player rows come from the box score before an XML is uploaded, then use the XML’s player labels. Designated stats use official NBA data; unavailable stats remain blank.</p></div>
      <button type="button" className={styles.fullscreenButton} onClick={openFullscreen}>Full Screen</button>
      <button type="button" className={styles.exitFullscreen} onClick={() => { void document.exitFullscreen(); }}>Exit Full Screen</button>
    </div>
    <KpiXmlUploader gameId={gameId} game={game} upload={upload} onChange={shared.changeConfig} onFile={shared.changeFile} ready={shared.ready} saving={shared.busy} />
    <p className={styles.manualHint}>Enter Poss # and Shot Att # directly in each player row. Manual entries are shared for this game; totals appear when every player has an entry. Scores use the displayed weights, and ratings update when the required counts are available.</p>
    {manualError && <p role="alert">{manualError}</p>}
    <p className={styles.manualHint} role="status">{!shared.ready ? "Loading shared KPI data…" : shared.busy ? "Saving shared KPIs…" : shared.pending ? shared.backupAvailable ? "Unsaved manual entries are kept on this device." : "Unsaved manual entries are only in this tab. Keep it open and retry." : "Shared KPI data is up to date."}</p>
    {shared.error && <p role="alert">{shared.error} <button type="button" onClick={shared.refresh} disabled={shared.busy}>Reload shared KPIs</button></p>}
    {shared.pending > 0 && !shared.busy && <button type="button" onClick={shared.retryEntries} disabled={!shared.ready}>Retry entries</button>}
    {error && <p role="alert">{error}</p>}
    </>}
    {removedPlayers.length > 0 && <details className={styles.removedPlayers}><summary>Removed players ({removedPlayers.length})</summary>
      {removedPlayers.map(row => <button type="button" key={row.nbaPlayerId || row.player} disabled={!shared.ready || shared.busy} onClick={() => setPlayerRemoved(row, false)}>Restore {row.player}</button>)}
    </details>}
    {compact && shared.error && <p role="alert">{shared.error}</p>}
    <div className={styles.stack}>{KPI_REPORT_SECTIONS.map((definition) => <ReportTable key={definition.key}
      definition={definition} data={officialReport?.[definition.key]} seasonGames={officialReport?.seasonGames} clipIndex={clipIndex} select={setSelection} editManual={editManual} removePlayer={row => setPlayerRemoved(row, true)} manualDisabled={!shared.ready || String(game?.gameId) !== String(gameId)} hideManual={compact} sort={sorts[definition.key]} onSort={sort => setSorts(current => ({ ...current, [definition.key]: sort }))} />)}</div>
    {selection && <BoxScoreClipsDialog key={selection.key} selection={selection} entries={clipIndex.get(selection.key) || []} segmentLabel="Full game · KPI" onClose={() => setSelection(null)} />}
  </section>;
}

function FullGameKpiReports({ gameId, fallback, toolbarTarget }) {
  const { data } = useGame(gameId);
  return <KpiReportTables key={gameId} gameId={gameId} game={data || (!fallback?.segmentDataQuality ? fallback : undefined)} compact toolbarTarget={toolbarTarget} />;
}

export function GameKpiTables({ gameId, game }) {
  const [collapsed, setCollapsed] = useState(true);
  const [toolbarTarget, setToolbarTarget] = useState(null);
  return <section className={`${styles.dashboard} ${collapsed ? "" : styles.expanded}`} aria-label="KPIs">
    <div className={styles.tabBar}><button type="button" className={styles.toggle} aria-expanded={!collapsed} onClick={() => setCollapsed((value) => !value)}>
      <span>KPIs</span><span aria-hidden="true">{collapsed ? "+" : "−"}</span>
    </button>{!collapsed && <span ref={setToolbarTarget} className={styles.exportSlot} />}</div>
    {!collapsed && <FullGameKpiReports gameId={gameId} fallback={game} toolbarTarget={toolbarTarget} />}
  </section>;
}
