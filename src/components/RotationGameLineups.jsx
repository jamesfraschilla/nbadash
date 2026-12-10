import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { fetchMinutes } from "../api.js";
import { useMinutes, useTeamSeasonGames } from "../queries.js";
import { aggregateSubPatterns, teamLineupStints } from "../rotationPatterns.js";
import { readArchivedMinutes } from "../minutesArchive.js";
import { signed } from "../minutesExplorer.js";
import styles from "./RotationGameLineups.module.css";

const name = player => player.nameI || player.name || String(player.personId);
export function ActualLineups({ game, teamId }) {
  const { data, isPending, isError, refetch } = useMinutes(game.gameId, {
    refetchInterval: Number(game.gameStatus) === 2 ? 15_000 : false,
  });
  const stints = useMemo(() => teamLineupStints(data, teamId), [data, teamId]);
  return <aside className={styles.actual} aria-label="Actual Lineups">
    <h2>Actual Lineups</h2>
    {isPending && <p role="status">Loading actual lineups…</p>}
    {isError && <p role="alert">Unable to update actual lineups. <button onClick={() => refetch()}>Retry</button></p>}
    {!isPending && !isError && !stints.length && <p>Actual lineups are not available yet.</p>}
    {!!stints.length && <table className={styles.lineups}><thead><tr><th>Time</th><th>+/−</th><th colSpan={5}>Players</th></tr></thead>
      <tbody>{stints.map((stint, index) => <tr key={index} style={{ height: `${Math.max(28, (stint.start - stint.end) * 29 / 60)}px` }}>
        <th>Q{stint.period} {stint.startClock}</th>
        <td className={stint.plusMinus > 0 ? styles.positive : stint.plusMinus < 0 ? styles.negative : ""}>{stint.plusMinus == null ? "—" : signed(stint.plusMinus)}</td>
        {stint.players.map(player => <td key={player.personId}>{name(player)}</td>)}
      </tr>)}</tbody></table>}
  </aside>;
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
    queryFn: async () => await readArchivedMinutes(gameId) || fetchMinutes(gameId),
    staleTime: Infinity, retry: 1,
  })) });
  const loading = queries.some(query => query.isPending);
  const failed = queries.filter(query => query.isError).length;
  const datasets = queries.flatMap(query => query.data ? [query.data] : []);
  const chart = aggregateSubPatterns(datasets, team.teamId, regulationMinutes);
  const city = team.teamCity || team.teamName;
  return <div className={styles.overlay} onClick={onClose}>
    <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="sub-pattern-title" onClick={event => event.stopPropagation()}
      onKeyDown={event => {
        if (event.key !== "Tab") return;
        const nodes = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
        const first = nodes[0], last = nodes.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
      <header><div><h2 id="sub-pattern-title">{city} Sub Patterns</h2><p>{selected.length} of {games.length} games selected</p></div>
        <button ref={closeRef} onClick={onClose}>Close</button></header>
      <div className={styles.content}>
        <div className={styles.gameList}>
          {schedule.isPending && <p role="status">Loading games…</p>}
          {schedule.isError && <p role="alert">Unable to load games. <button onClick={() => schedule.refetch()}>Retry</button></p>}
          {!schedule.isPending && !schedule.isError && !games.length && <p>No previous completed games available this season.</p>}
          {games.map(row => {
            const away = String(row.awayTeam.teamId) === String(team.teamId);
            const own = away ? row.awayTeam : row.homeTeam, opponent = away ? row.homeTeam : row.awayTeam;
            const score = Number.isFinite(Number(own.score)) && Number.isFinite(Number(opponent.score)) && own.score != null && opponent.score != null
              ? `${Number(own.score) > Number(opponent.score) ? "W" : "L"} ${own.score}–${opponent.score}` : "";
            return <label key={row.gameId}><input type="checkbox" checked={selected.includes(String(row.gameId))} onChange={event => {
              setSelection(event.target.checked ? [...selected, String(row.gameId)] : selected.filter(id => id !== String(row.gameId)));
            }} /><span>{String(row.gameDate).slice(0, 10)} {away ? "@" : "vs"} {opponent.teamTricode || opponent.teamName}</span><span>{score}</span></label>;
          })}
        </div>
        <div className={styles.chart}>
          <p>Color shows the share of each minute played across selected games. +/− is the cumulative on-court total from recorded stints.</p>
          {loading && <p role="status">Loading selected games…</p>}
          {failed > 0 && <p role="alert">{failed} selected game(s) could not load. <button onClick={() => queries.filter(query => query.isError).forEach(query => query.refetch())}>Retry</button></p>}
          {!selected.length && <p>Select one or more games.</p>}
          {!loading && !failed && selected.length > chart.games && <p role="status">Some selected games have no available lineup intervals.</p>}
          {!loading && !failed && chart.games > 0 && <table className={styles.heatmap} aria-label="Cumulative substitution patterns">
            <thead><tr><th>Time</th>{chart.players.map(player => <th key={player.personId}><span>{name(player)}</span></th>)}</tr>
              <tr><th>Total +/−</th>{chart.players.map(player => <td key={player.personId}>{player.plusMinus == null ? "—" : signed(player.plusMinus)}</td>)}</tr></thead>
            <tbody>{chart.rows.map(row => <tr key={`${row.period}:${row.minute}`} className={row.minute === (row.period <= 4 ? regulationMinutes : 5) ? styles.period : ""}>
              <th>{row.minute === (row.period <= 4 ? regulationMinutes : 5) ? (row.period <= 4 ? `Q${row.period}` : `OT${row.period - 4}`) : `${row.minute}:00`}</th>
              {chart.players.map(player => {
                const seconds = row.cells.get(String(player.personId)) || 0;
                const fraction = row.games ? seconds / (60 * row.games) : 0;
                return <td key={player.personId} style={{ background: fraction ? `rgba(249, 128, 32, ${0.12 + fraction * 0.88})` : "#f1f5f9" }}
                  title={`${name(player)} · Q${row.period} ${row.minute}:00 · ${Math.round(fraction * 100)}% played · ${seconds.toFixed(0)} seconds across ${row.games} games`}><span className={styles.srOnly}>{Math.round(fraction * 100)}%</span></td>;
              })}
            </tr>)}</tbody></table>}
        </div>
      </div>
    </div>
  </div>;
}
