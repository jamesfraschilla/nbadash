import { useContext } from "react";
import { BOX_SCORE_CLIP_STATS, TEAM_CLIP_STATS } from "../boxScoreClips.js";
import { StatClipContext } from "./StatClipContext.js";
import styles from "./StatClipValue.module.css";

export default function StatClipValue({ player, team, stat, value, children }) {
  const context = useContext(StatClipContext);
  const key = `${team ? team.teamId : player?.personId}:${stat}`;
  const entries = (team ? context?.teams : context?.players)?.get(key);
  const positive = /\d/.test(String(value)) && String(value).split(/[-/]/).some((v) => Number(v) > 0);
  const supported = team ? TEAM_CLIP_STATS[stat] || BOX_SCORE_CLIP_STATS[stat] : BOX_SCORE_CLIP_STATS[stat];
  if (!positive || !supported || !context) return children;
  if (!entries?.some((entry) => entry.url)) return <span title="No matching clip links are available in this game segment.">{children}</span>;
  const playerName = team ? team.teamTricode || team.teamName
    : [player.firstName, player.familyName].filter(Boolean).join(" ") || player.fullName || player.name || `Player ${player.personId}`;
  const label = team ? TEAM_CLIP_STATS[stat] || BOX_SCORE_CLIP_STATS[stat] : BOX_SCORE_CLIP_STATS[stat];
  const labelValue = typeof children === "string" || typeof children === "number" ? children : value;
  return <button type="button" className={styles.value} aria-label={`${playerName}: ${label} ${labelValue} — view plays`}
    title={`View ${label.toLowerCase()} plays`} onClick={() => context.select({ key, team: Boolean(team), playerName, stat, value })}>{children}</button>;
}
