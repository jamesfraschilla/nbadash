import StatClipValue from "./StatClipValue.jsx";
import { teamLogoUrl } from "../api.js";
import styles from "./TransitionStats.module.css";

const columns = [
  {
    key: "transitionRate",
    label: "%",
    format: (v, stats) => `${(v || 0).toFixed(1)}% (${stats.transitionPossessions || 0})`,
  },
  { key: "transitionPoints", label: "PTS" },
  { key: "transitionPPP", label: "PPP", format: (v) => (v || 0).toFixed(1) },
  { key: "kickaheads", label: "Kickaheads", format: (v) => v ?? "—" },
  { key: "transitionTurnovers", label: "TOV" },
];

export default function TransitionStats({ awayTeam, homeTeam, awayStats, homeStats }) {
  if (!awayStats || !homeStats) return null;

  const awayLogo = awayTeam?.teamId ? teamLogoUrl(awayTeam.teamId) : null;
  const homeLogo = homeTeam?.teamId ? teamLogoUrl(homeTeam.teamId) : null;
  const awayAlt = awayTeam?.teamName || awayTeam?.teamTricode || "Away team";
  const homeAlt = homeTeam?.teamName || homeTeam?.teamTricode || "Home team";

  const buildPPP = (stats) => {
    const points = stats.transitionPoints || 0;
    const possessions = stats.transitionPossessions || 0;
    return possessions ? points / possessions : 0;
  };
  const derivedAway = { ...awayStats, transitionPPP: buildPPP(awayStats) };
  const derivedHome = { ...homeStats, transitionPPP: buildPPP(homeStats) };

  return (
    <section className={styles.container}>
      <h3 className={styles.title} title="Possessions with a shot, scoring free-throw trip, or turnover at 24–16 seconds on the shot clock. Uses play-by-play timing when the shot clock is unavailable.">Transition - First 8 Seconds</h3>
      <div className={styles.table}>
        <div className={styles.corner} />
        <div className={styles.teamHeader}>
          {awayLogo ? (
            <img className={styles.teamLogo} src={awayLogo} alt={`${awayAlt} logo`} />
          ) : (
            awayTeam?.teamTricode || ""
          )}
        </div>
        <div className={styles.teamHeader}>
          {homeLogo ? (
            <img className={styles.teamLogo} src={homeLogo} alt={`${homeAlt} logo`} />
          ) : (
            homeTeam?.teamTricode || ""
          )}
        </div>
        {columns.map((col) => {
          const format = col.format || ((v) => v ?? 0);
          return (
            <div key={col.key} className={styles.row}>
              <div className={styles.statLabel}>{col.label}</div>
              <div className={styles.statValue}><StatClipValue team={awayTeam} stat={col.key} value={derivedAway[col.key]}>{format(derivedAway[col.key], derivedAway)}</StatClipValue></div>
              <div className={styles.statValue}><StatClipValue team={homeTeam} stat={col.key} value={derivedHome[col.key]}>{format(derivedHome[col.key], derivedHome)}</StatClipValue></div>
            </div>
          );
        })}
      </div>
      <p className={styles.note}>24–16 on the shot clock; estimated from play-by-play when needed.</p>
    </section>
  );
}
