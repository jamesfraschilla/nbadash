import StatClipValue from "./StatClipValue.jsx";
import { teamLogoUrl } from "../api.js";
import styles from "./MiscStats.module.css";

const columns = [
  { key: "halfCourtPPP", label: "HC PPP*", title: "Estimated half-court first-shot points per possession. Points exclude first-eight-second transition and second-chance points. Possessions exclude play-by-play first-eight-second transition possessions.", format: (value) => Number.isFinite(value) ? value.toFixed(2) : "—" },
  { key: "secondChancePoints", label: "2nd Chance" },
  { key: "pointsOffTurnovers", label: "Pts Off TO" },
  { key: "paintPoints", label: "Paint Pts" },
  { key: "threePointORebPercent", label: "3P-OR%", title: "Offensive rebounds after missed threes ÷ missed three-point attempts", format: (v) => `${(v || 0).toFixed(1)}%` },
];

export default function MiscStats({ awayTeam, homeTeam, awayStats, homeStats }) {
  if (!awayStats || !homeStats) return null;

  const awayLogo = awayTeam?.teamId ? teamLogoUrl(awayTeam.teamId) : null;
  const homeLogo = homeTeam?.teamId ? teamLogoUrl(homeTeam.teamId) : null;
  const awayAlt = awayTeam?.teamName || awayTeam?.teamTricode || "Away team";
  const homeAlt = homeTeam?.teamName || homeTeam?.teamTricode || "Home team";

  return (
    <section className={styles.container}>
      <h3 className={styles.title}>Misc</h3>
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
              <div className={styles.statLabel} title={col.title}>{col.label}</div>
              <div className={styles.statValue}><StatClipValue team={awayTeam} stat={col.key} value={awayStats[col.key]}>{format(awayStats[col.key])}</StatClipValue></div>
              <div className={styles.statValue}><StatClipValue team={homeTeam} stat={col.key} value={homeStats[col.key]}>{format(homeStats[col.key])}</StatClipValue></div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
