import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { fetchMinutes } from "../api.js";
import { useTeamSeasonGames } from "../queries.js";
import { aggregateSubPatterns, teamLineupStints } from "../rotationPatterns.js";
import { fetchPatternMinutes } from "../minutesArchive.js";
import { orderActualLineup, actualStintGeometry } from "../actualLineupLayout.js";
import { signed } from "../minutesExplorer.js";
import styles from "./RotationGameLineups.module.css";

const name = player => player.nameI || player.name || String(player.personId);
const shortDateFormatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export function ActualLineups({ data, quarter, periodMinutes = 12, lineups, players, depthChart, roster }) {
  const rows = useMemo(() => {
    let previous = [];
    return teamLineupStints(data?.minutes, data?.teamId).filter(stint => Number(stint.period) === quarter).map(stint => {
      const minuteIndex = Math.min(periodMinutes - 1, Math.floor((periodMinutes * 60 - stint.start) / 60));
      const ordered = orderActualLineup(stint.players, { scriptedRow: lineups?.[quarter]?.[minuteIndex], scriptedPlayers: players,
        depthChart, quarterRows: lineups?.[quarter], roster, previous });
      previous = ordered;
      return { ...stint, players: ordered, ...actualStintGeometry(stint, periodMinutes) };
    });
  }, [data, quarter, periodMinutes, lineups, players, depthChart, roster]);
  return <div className={styles.timeline} role="region" aria-label={`Actual Lineups Q${quarter}`} data-actual-period={quarter}>
    {Array.from({ length: periodMinutes }, (_, index) => <div key={index} className={styles.tick} data-minute={periodMinutes - index} style={{ top: `${index / periodMinutes * 100}%` }} />)}
    {data?.loading && <p role="status">Loading actual lineups…</p>}
    {data?.error && <p role="status">Unable to update actual lineups.</p>}
    {data?.minutes?._archive?.stale && <p role="status">Showing saved lineups; refresh is temporarily unavailable.</p>}
    {!data?.loading && !data?.error && !rows.length && <p>No recorded lineups yet.</p>}
    {rows.map((stint, index) => {
      const label = `Q${quarter} ${stint.startClock}–${stint.endClock}: ${stint.players.map(name).join(", ")}; +/− ${stint.plusMinus == null ? "unavailable" : signed(stint.plusMinus)}`;
      return <div key={index} role="group" aria-label={label} title={label} data-start-seconds={stint.start}
        className={`${styles.stint} ${stint.height < 5 ? styles.shortStint : ""}`} style={{ top: `${stint.top}%`, height: `${stint.height}%` }}>
        <span>{stint.startClock}</span>
        <span className={stint.plusMinus > 0 ? styles.positive : stint.plusMinus < 0 ? styles.negative : ""}>{stint.plusMinus == null ? "—" : signed(stint.plusMinus)}</span>
        {stint.players.map(player => <span data-person-id={player.personId} key={player.personId}>{name(player)}</span>)}
      </div>;
    })}
  </div>;
}

export function SubPatternsModal({ team, game, onClose, regulationMinutes = 12 }) {
  const closeRef = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus();
    const escape = event => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", escape);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", escape); document.body.style.overflow = overflow; previous?.focus(); };
  }, [onClose]);
  const gameDate = String(game.gameDate || "").slice(0, 10);
  const year = Number(gameDate.slice(0, 4));
  const startYear = Number(gameDate.slice(5, 7)) >= 7 ? year : year - 1;
  const season = year ? `${startYear}-${String(startYear + 1).slice(-2)}` : "";
  const schedule = useTeamSeasonGames(team.teamId, "", season);
  const games = useMemo(() => (schedule.data || []).filter(row => Number(row.gameStatus) === 3
    && String(row.gameId) !== String(game.gameId) && (!gameDate || String(row.gameDate).slice(0, 10) <= gameDate))
    .sort((a, b) => String(b.gameDate).localeCompare(String(a.gameDate)) || String(b.gameId).localeCompare(String(a.gameId))), [schedule.data, game.gameId, gameDate]);
  const [selection, setSelection] = useState(null);
  const selected = selection ?? (games.length ? [String(games[0].gameId)] : []);
  const queries = useQueries({ queries: selected.map(gameId => ({
    queryKey: ["rotation-pattern-minutes", gameId],
    queryFn: () => fetchPatternMinutes(gameId, fetchMinutes),
    staleTime: 5 * 60_000, refetchInterval: 5 * 60_000, retry: 1,
  })) });
  const loading = queries.some(query => query.isPending);
  const failed = queries.filter(query => query.isError).length;
  const datasets = queries.flatMap(query => query.data ? [query.data] : []);
  const chart = aggregateSubPatterns(datasets, team.teamId, regulationMinutes);
  const city = team.teamCity || team.teamName;
  const gameDateLabel = value => {
    const date = new Date(`${String(value).slice(0, 10)}T12:00:00Z`);
    return Number.isNaN(date.getTime()) ? "Date unavailable" : shortDateFormatter.format(date);
  };
  return <div className={styles.overlay} onClick={onClose}>
    <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="sub-pattern-title" onClick={event => event.stopPropagation()}
      onKeyDown={event => {
        if (event.key !== "Tab") return;
        const nodes = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
        const first = nodes[0], last = nodes.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
      <header className={styles.modalHeader}>
        <div className={styles.teamIdentity}>
          <span className={styles.teamMark} aria-hidden="true">{team.teamTricode || city?.slice(0, 3).toUpperCase()}</span>
          <div><span className={styles.eyebrow}>Opponent scouting</span><h2 id="sub-pattern-title">{city} Sub Patterns</h2>
            <p>{season} <span aria-hidden="true">/</span> Minute-by-minute rotations</p></div>
        </div>
        <button ref={closeRef} className={styles.closeButton} onClick={onClose}>Close <span aria-hidden="true">×</span></button>
      </header>
      <div className={styles.content}>
        <div className={styles.samplePanel}>
          <div className={styles.sampleHeader}>
            <div><h3>Game sample</h3><span>{selected.length} of {games.length} games selected</span></div>
            <div className={styles.sampleActions}>
              <button disabled={!games.length} onClick={() => setSelection(null)}>Most recent</button>
              <button disabled={!selected.length} onClick={() => setSelection([])}>Clear</button>
            </div>
          </div>
          <div className={styles.gameList}>
          {schedule.isPending && <p role="status">Loading games…</p>}
          {schedule.isError && <p role="alert">Unable to load games. <button onClick={() => schedule.refetch()}>Retry</button></p>}
          {!schedule.isPending && !schedule.isError && !games.length && <p>No previous completed games available this season.</p>}
          {games.map(row => {
            const away = String(row.awayTeam.teamId) === String(team.teamId);
            const own = away ? row.awayTeam : row.homeTeam, opponent = away ? row.homeTeam : row.awayTeam;
            const score = Number.isFinite(Number(own.score)) && Number.isFinite(Number(opponent.score)) && own.score != null && opponent.score != null
              ? `${Number(own.score) > Number(opponent.score) ? "W" : "L"} ${own.score}–${opponent.score}` : "";
            const matchup = `${away ? "@" : "vs"} ${opponent.teamTricode || opponent.teamName}`;
            return <label key={row.gameId} className={selected.includes(String(row.gameId)) ? styles.gameSelected : ""}>
              <input type="checkbox" aria-label={`${String(row.gameDate).slice(0, 10)} ${matchup} ${score}`} checked={selected.includes(String(row.gameId))} onChange={event => {
                setSelection(event.target.checked ? [...selected, String(row.gameId)] : selected.filter(id => id !== String(row.gameId)));
              }} />
              <span className={styles.gameMatchup}><strong>{matchup}</strong><span>{gameDateLabel(row.gameDate)}</span></span>
              <span className={styles.gameResult}><span className={Number(own.score) > Number(opponent.score) ? styles.positive : styles.negative}>{score.slice(0, 1)}</span><span>{score.slice(2)}</span></span>
            </label>;
          })}
          </div>
          <p className={styles.sampleHint}>Select multiple games to compare their combined rotation pattern.</p>
        </div>
        <div className={styles.chartPanel}>
          <div className={styles.chartToolbar}>
            <div><h3>Rotation profile</h3><p>{chart.games === 1 ? "1 game" : `${chart.games} games`} in view</p></div>
            <div className={styles.usageLegend} aria-label="Court time intensity from 0 to 100 percent">
              <span>Court time</span><span>0%</span><i aria-hidden="true" /><span>100%</span>
            </div>
          </div>
          <div className={styles.chart}>
          {loading && <p role="status">Loading selected games… Showing {chart.games} of {selected.length} selected games.</p>}
          {failed > 0 && <p role="alert">{failed} selected game(s) could not load. Showing {chart.games} of {selected.length} selected games. <button onClick={() => queries.filter(query => query.isError).forEach(query => query.refetch())}>Retry</button></p>}
          {!selected.length && <p>Select one or more games.</p>}
          {datasets.some(data => data._archive?.stale) && <p role="status">Some games use saved lineups while the source is unavailable. Their last verified data is included.</p>}
          {!loading && !failed && selected.length > chart.games && <p role="status">Some selected games have no available lineup intervals.</p>}
          {chart.games > 0 && <table className={styles.heatmap} aria-label="Cumulative substitution patterns">
            <caption className={styles.srOnly}>Share of each minute played and total on-court plus/minus across the selected games.</caption>
            <thead><tr><th scope="col">Time</th>{chart.players.map(player => <th scope="col" key={player.personId}><span title={name(player)}>{name(player)}</span></th>)}</tr>
              <tr><th scope="row">Total +/−</th>{chart.players.map(player => <td className={player.plusMinus > 0 ? styles.positive : player.plusMinus < 0 ? styles.negative : ""} key={player.personId}>{player.plusMinus == null ? "—" : signed(player.plusMinus)}</td>)}</tr></thead>
            <tbody>{chart.rows.map(row => <tr key={`${row.period}:${row.minute}`} className={row.minute === (row.period <= 4 ? regulationMinutes : 5) ? styles.period : ""}>
              <th>{row.minute === (row.period <= 4 ? regulationMinutes : 5) ? (row.period <= 4 ? `Q${row.period}` : `OT${row.period - 4}`) : `${row.minute}:00`}</th>
              {chart.players.map(player => {
                const seconds = row.cells.get(String(player.personId)) || 0;
                const fraction = row.games ? seconds / (60 * row.games) : 0;
                return <td className={styles.usageCell} key={player.personId} style={{ "--usage": `${Math.min(100, Math.max(0, fraction * 100))}%` }}
                  title={`${name(player)} · Q${row.period} ${row.minute}:00 · ${Math.round(fraction * 100)}% played · ${seconds.toFixed(0)} seconds across ${row.games} games`}><span className={styles.srOnly}>{Math.round(fraction * 100)}%</span></td>;
              })}
            </tr>)}</tbody></table>}
          </div>
          <div className={styles.chartFooter}><span>Each row represents one minute. Hover a cell for court-time usage.</span><span>+/− totals reflect the games in view.</span></div>
        </div>
      </div>
    </div>
  </div>;
}
