import { useEffect, useRef, useState } from "react";
import { BOX_SCORE_CLIP_STATS, TEAM_CLIP_STATS, SHOT_CLIP_STATS, POINT_CLIP_STATS, openBoxScoreClip } from "../boxScoreClips.js";
import styles from "./BoxScoreClipsDialog.module.css";

export default function BoxScoreClipsDialog({ selection, entries, segmentLabel, onClose }) {
  const dialogRef = useRef(null);
  const navigationRef = useRef(0);
  const [filter, setFilter] = useState("all");
  const [activeId, setActiveId] = useState(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    dialog.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  const { playerName, stat, value } = selection;
  const shooting = SHOT_CLIP_STATS.has(stat);
  const filters = shooting ? [["all", "All"], ["made", "Made"], ["missed", "Missed"]]
    : stat === "REB" ? [["all", "All"], ["offensive", "Offensive"], ["defensive", "Defensive"]] : [];
  const visible = entries.filter((entry) => filter === "all" || entry.category === filter);
  const available = visible.filter((entry) => entry.url);
  const activeIndex = available.findIndex((entry) => entry.id === activeId);
  const open = async (entry) => {
    const revision = ++navigationRef.current;
    const opened = await openBoxScoreClip(entry.url);
    if (revision !== navigationRef.current) return;
    if (opened) { setActiveId(entry.id); setBlocked(false); }
    else setBlocked(true);
  };
  const expected = shooting ? Number(String(value).split(/[-/]/)[1]) : Number(value);
  const represented = POINT_CLIP_STATS.has(stat) ? entries.reduce((sum, entry) => sum + entry.points, 0) : entries.length;
  return (
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="box-score-clips-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={styles.content}>
        <header className={styles.header}>
          <div><p className={styles.eyebrow}>{segmentLabel}</p>
            <h2 id="box-score-clips-title">{playerName} · {BOX_SCORE_CLIP_STATS[stat] || TEAM_CLIP_STATS[stat]}</h2>
            <p className={styles.summary}>Dashboard: <strong>{value}</strong> · {entries.length} matching {entries.length === 1 ? "play" : "plays"} · {entries.filter((e) => e.url).length} clip links</p>
          </div>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close play list">×</button>
        </header>
        {["catchShoot", "driving", "cutting"].includes(stat) && <p className={styles.notice}>These plays are identified from play-by-play descriptions. NBA tracking totals can include plays that cannot be identified individually in this feed.</p>}
        <p className={styles.hint}>Select a play to open NBA Clips. All selections reuse one video tab.</p>
        {(represented !== expected || entries.some((entry) => !entry.url)) && <p className={styles.notice}>Play-by-play coverage may differ from the box score. Plays without clip timing are marked unavailable.</p>}
        <div className={styles.toolbar}>
          <div className={styles.filters}>{filters.map(([key, label]) => <button type="button" key={key}
            aria-pressed={filter === key} onClick={() => setFilter(key)}>{label} ({key === "all" ? entries.length : entries.filter((e) => e.category === key).length})</button>)}</div>
          <div className={styles.navigation}>
            <button type="button" disabled={activeIndex <= 0} onClick={() => open(available[activeIndex - 1])}>Previous</button>
            <button type="button" disabled={!available.length || activeIndex >= available.length - 1}
              onClick={() => open(available[activeIndex + 1])}>{activeIndex < 0 ? "Open first clip" : "Next"}</button>
          </div>
        </div>
        {blocked && <p role="alert" className={styles.notice}>The video tab could not be opened or reused. Allow pop-ups, or close the previous video tab and select a play again.</p>}
        <ol className={styles.list} aria-label="Matching plays">{visible.map((entry) => <li key={entry.id}>
          <button type="button" disabled={!entry.url} aria-current={entry.id === activeId ? "true" : undefined} onClick={() => open(entry)}>
            <span className={styles.clock}>{entry.label}</span><span className={styles.play}><strong>{entry.detail}</strong><span>{entry.description}</span></span>
            <span className={styles.clipLabel}>{entry.url ? entry.id === activeId ? "Selected" : "Open clip ↗" : "Clip unavailable"}</span>
          </button>
        </li>)}</ol>
        {!visible.length && <p className={styles.hint}>No matching plays in this filter.</p>}
        <p className={styles.footer}>NBA Clips access and video availability depend on the NBA service.</p>
      </div>
    </dialog>
  );
}
