import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchCurrentGLeagueRosters, fetchCurrentNbaRosters, fetchTeamSeasonFixtures } from "../api.js";
import { useAuth } from "../auth/useAuth.js";
import { GLEAGUE_TEAMS, NBA_TEAMS, getNbaTeamRoster } from "../data/nbaTeams.js";
import { readLocalStorage, writeLocalStorage } from "../storage.js";
import { formatDateInputInTimeZone } from "../utils.js";
import { downloadCanvas, getPlayerExportLabel } from "./matchupGraphicExport.js";
import {
  BLANK_COVERAGE, COVERAGE_BADGES, getVisibleCoverageColumns, renderCoverages2, ROSTER_LOGO,
} from "./coverages2Export.js";
import styles from "./Coverages2.module.css";

const WASHINGTON = "1610612764";
const CAPITAL_CITY = "1612709928";
const HEADERS = ["P/R", "Off-Ball + DHO", "Post Up", "Coverages"];
const CUSTOM_HEADER = "custom";
const DRAFT_VERSION = 2;
const STORAGE_PREFIX = "nba-dashboard:coverages-2";

function newAssignment() {
  return {
    id: crypto.randomUUID(),
    subject: "players",
    players: [],
    label: "",
    badges: [{ key: "", situation: "" }],
    progression: false,
    showNames: true,
  };
}

function readDraft(storageKey) {
  try {
    const stored = JSON.parse(readLocalStorage(storageKey) || "null");
    if (stored?.version === DRAFT_VERSION) return stored;
    if (stored?.version === 1) {
      const originalDefault = stored.league === "gleague" ? CAPITAL_CITY : WASHINGTON;
      const logo = stored.logo === originalDefault || stored.logo === stored.roster ? ROSTER_LOGO : stored.logo;
      return { ...stored, version: DRAFT_VERSION, logo };
    }
  } catch {
    // A corrupt local draft should not block opening the editor.
  }
  return {
    version: DRAFT_VERSION,
    header: HEADERS[0],
    league: "nba",
    roster: "",
    logo: ROSTER_LOGO,
    layout: "spotlight",
    spotlight: [[newAssignment()]],
    review: [[newAssignment()], []],
  };
}

function getNextWizardsOpponent(games, now) {
  const today = formatDateInputInTimeZone(new Date(now), "America/New_York");
  let next = null;
  for (const game of games) {
    if (Number(game.gameStatus) !== 1 || !game.gameDate || game.gameDate < today) continue;
    const tipoff = Date.parse(game.gameTimeUTC);
    if (Number.isFinite(tipoff) && tipoff <= now) continue;
    const home = String(game.homeTeam?.teamId || "");
    const away = String(game.awayTeam?.teamId || "");
    const opponent = home === WASHINGTON ? away : away === WASHINGTON ? home : "";
    if (!NBA_TEAMS.some(({ teamId }) => teamId === opponent)) continue;
    const tipoffOrder = Number.isFinite(tipoff) ? tipoff : Infinity;
    if (!next || game.gameDate < next.date || (game.gameDate === next.date && tipoffOrder < next.tipoff)) {
      next = { date: game.gameDate, tipoff: tipoffOrder, opponent };
    }
  }
  return next?.opponent;
}

function fillSavedPlayerDetails(player, rosterTeams) {
  if (player.familyName != null && player.jerseyNum != null) return player;
  const matchesPlayer = (candidate) => String(candidate.personId) === String(player.personId);
  const match = rosterTeams?.[player.teamId]?.players?.find(matchesPlayer)
    || getNbaTeamRoster(player.teamId).find(matchesPlayer);
  return match ? {
    ...player,
    familyName: player.familyName ?? match.familyName,
    jerseyNum: player.jerseyNum ?? match.jerseyNum,
  } : player;
}

function AssignmentField({ label, missing, children }) {
  return (
    <label className={styles.assignmentField}>
      <span>{label}</span>
      {missing && <span className={styles.requiredMark} aria-hidden="true">*</span>}
      {children}
    </label>
  );
}

function AssignmentEditor({ entry, ordinal, roster, rosterTeams, layout, onChange, onRemove, onMove, canMoveUp, canMoveDown }) {
  const [editingPlayerId, setEditingPlayerId] = useState(null);
  const [showSecondPlayerPicker, setShowSecondPlayerPicker] = useState(false);
  const secondBadge = entry.badges.length === 2;
  const selectedIds = new Set(entry.players.map(({ personId }) => String(personId)));
  const playerLimit = layout === "spotlight" ? 2 : 1;
  const needsFirstPlayer = entry.players.length === 0;
  const canAddSecondPlayer = layout === "spotlight" && entry.players.length === 1;
  const coverageRequired = entry.subject !== "blank";

  function selectPlayer(personId, replacedPlayer = null) {
    const player = roster.find((item) => String(item.personId) === personId);
    if (!player || selectedIds.has(personId) || (!replacedPlayer && entry.players.length >= playerLimit)) return;
    const selection = {
      personId,
      fullName: player.fullName,
      familyName: player.familyName ?? "",
      jerseyNum: player.jerseyNum ?? "",
      displayName: "",
      teamId: String(player.teamId),
    };
    if (replacedPlayer?.personId === editingPlayerId) setEditingPlayerId(null);
    if (!replacedPlayer) setShowSecondPlayerPicker(false);
    onChange({
      players: replacedPlayer
        ? entry.players.map((item) => item === replacedPlayer ? selection : item)
        : [...entry.players, selection],
    });
  }

  function updateBadge(index, patch) {
    onChange({ badges: entry.badges.map((badge, i) => i === index ? { ...badge, ...patch } : badge) });
  }

  return (
    <fieldset className={styles.assignment}>
      <legend>{ordinal}</legend>
      <div className={styles.actions}>
        <button type="button" disabled={!canMoveUp} onClick={() => onMove(-1)}>{layout === "spotlight" ? "Move Left" : "Move Up"}</button>
        <button type="button" disabled={!canMoveDown} onClick={() => onMove(1)}>{layout === "spotlight" ? "Move Right" : "Move Down"}</button>
        <button type="button" onClick={onRemove}>Remove</button>
      </div>
      <label>
        Subject
        <select value={entry.subject} onChange={(event) => onChange({ subject: event.target.value })}>
          <option value="players">Player(s)</option>
          <option value="label">Text label</option>
          <option value="blank">Blank</option>
        </select>
      </label>
      {entry.subject === "players" ? (
        <>
          {entry.players.map((player, index) => (
            <div className={styles.player} key={player.personId}>
              <label>
                {index === 0 ? "Player" : "Second player"}
                <select value={player.personId} onChange={(event) => selectPlayer(event.target.value, player)}>
                  {!roster.some((candidate) => String(candidate.personId) === player.personId) && (
                    <option value={player.personId}>{player.fullName}</option>
                  )}
                  {roster.filter((candidate) => String(candidate.personId) === player.personId
                    || !selectedIds.has(String(candidate.personId))).map((candidate) => (
                    <option key={candidate.personId} value={candidate.personId}>{candidate.fullName}</option>
                  ))}
                </select>
              </label>
              <button type="button" aria-label={`${editingPlayerId === player.personId ? "Done editing" : "Edit"} ${player.fullName}`}
                onClick={() => setEditingPlayerId((current) => current === player.personId ? null : player.personId)}>
                {editingPlayerId === player.personId ? "Done" : "Edit"}
              </button>
              <button type="button" aria-label={`Remove ${player.fullName}`}
                onClick={() => {
                  if (editingPlayerId === player.personId) setEditingPlayerId(null);
                  setShowSecondPlayerPicker(false);
                  onChange({ players: entry.players.filter((item) => item !== player) });
                }}>Remove</button>
              {editingPlayerId === player.personId && (
                <label className={styles.playerName}>
                  Display name
                  <input value={player.displayName} placeholder={getPlayerExportLabel(fillSavedPlayerDetails(player, rosterTeams))} maxLength={42}
                    onChange={(event) => onChange({ players: entry.players.map((item) => item === player
                      ? { ...item, displayName: event.target.value } : item) })} />
                </label>
              )}
            </div>
          ))}
          {canAddSecondPlayer && (
            <button type="button" aria-expanded={showSecondPlayerPicker}
              onClick={() => setShowSecondPlayerPicker((visible) => !visible)}>
              Add second player (same column)
            </button>
          )}
          {(needsFirstPlayer || (canAddSecondPlayer && showSecondPlayerPicker)) && (
            <AssignmentField label={needsFirstPlayer ? "Add player" : "Second player"} missing={needsFirstPlayer}>
              <select value="" required={needsFirstPlayer} onChange={(event) => selectPlayer(event.target.value)}>
                <option value="">Choose from roster</option>
                {roster.filter((player) => !selectedIds.has(String(player.personId))).map((player) => (
                  <option key={player.personId} value={player.personId}>{player.fullName}</option>
                ))}
              </select>
            </AssignmentField>
          )}
          {entry.players.length > 0 && (
            <label className={styles.checkbox}>
              <input type="checkbox" checked={entry.showNames} onChange={(event) => onChange({ showNames: event.target.checked })} />
              Show player names
            </label>
          )}
        </>
      ) : entry.subject === "label" ? (
        <AssignmentField label="Assignment label" missing={!entry.label.trim()}>
          <input value={entry.label} required maxLength={42} placeholder="2–4"
            onChange={(event) => onChange({ label: event.target.value })} />
        </AssignmentField>
      ) : null}
      {entry.badges.map((badge, index) => (
        <div className={styles.coverageFields} key={index}>
          <AssignmentField label={index ? "Second coverage" : "Coverage"} missing={coverageRequired && index === 0 && !badge.key}>
            <select value={badge.key} required={coverageRequired && index === 0}
              onChange={(event) => updateBadge(index, { key: event.target.value })}>
              <option value="">Choose coverage</option>
              <option value={BLANK_COVERAGE}>Blank</option>
              {COVERAGE_BADGES.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
            </select>
          </AssignmentField>
          <label>
            Text Above (Optional)
            <input value={badge.situation} disabled={badge.key === BLANK_COVERAGE} maxLength={30} placeholder={index ? "DHO" : "Off-Ball"}
              onChange={(event) => updateBadge(index, { situation: event.target.value })} />
          </label>
        </div>
      ))}
      {secondBadge ? (
        <div className={styles.actions}>
          <label className={styles.checkbox}>
            <input type="checkbox" checked={entry.progression} disabled={entry.badges.some(({ key }) => !key || key === BLANK_COVERAGE)}
              onChange={(event) => onChange({ progression: event.target.checked })} />
            Connect with arrow
          </label>
          <button type="button" onClick={() => onChange({ badges: entry.badges.slice(0, 1), progression: false })}>Remove second coverage</button>
        </div>
      ) : (
        <button type="button" onClick={() => onChange({ badges: [...entry.badges, { key: "", situation: "" }] })}>Add second coverage</button>
      )}
    </fieldset>
  );
}

function Coverages2Editor({ storageKey }) {
  const [draft, setDraft] = useState(() => readDraft(storageKey));
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState("");
  const canvasRef = useRef(null);
  const editorRef = useRef(null);
  const [openedAt] = useState(Date.now);
  const { layout, league } = draft;
  const headerPreset = draft.headerPreset ?? (HEADERS.includes(draft.header) ? draft.header : CUSTOM_HEADER);
  const useDefaultRoster = league === "nba" && !draft.roster;
  const scheduleQuery = useQuery({
    queryKey: ["coverage-2-wizards-fixtures"],
    queryFn: () => fetchTeamSeasonFixtures(WASHINGTON),
    enabled: useDefaultRoster,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const awaitingDefaultRoster = useDefaultRoster && scheduleQuery.isPending;
  const rosterId = draft.roster || getNextWizardsOpponent(scheduleQuery.data || [], openedAt) || WASHINGTON;
  const teams = league === "nba" ? NBA_TEAMS : GLEAGUE_TEAMS;
  const rosterQuery = useQuery({
    queryKey: ["coverage-2-roster", league, league === "nba" ? rosterId : "all"],
    queryFn: ({ signal }) => league === "nba"
      ? fetchCurrentNbaRosters({ teamIds: [rosterId], signal })
      : fetchCurrentGLeagueRosters({ signal }),
    enabled: !awaitingDefaultRoster,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  const rosterTeams = rosterQuery.data?.teams;
  const remoteRoster = rosterTeams?.[rosterId]?.players;
  const roster = remoteRoster?.length
    ? remoteRoster.filter((player) => player.personId && player.fullName).map((player) => ({
      ...player, teamId: player.teamId || rosterId,
    }))
    : league === "nba" && !awaitingDefaultRoster ? getNbaTeamRoster(rosterId) : [];

  useEffect(() => {
    const editor = editorRef.current;
    const header = document.querySelector("header");
    if (!editor || !header) return undefined;
    const updateHeight = () => editor.style.setProperty("--coverage-header-height", `${header.getBoundingClientRect().height}px`);
    const observer = new ResizeObserver(updateHeight);
    updateHeight();
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    const columns = draft[layout].map((column) => column.map((entry) => ({
      ...entry, players: entry.players.map((player) => fillSavedPlayerDetails(player, rosterTeams)),
    })));
    renderCoverages2({ ...draft, roster: rosterId, [layout]: columns }).then((result) => {
      if (!active || !canvasRef.current) return;
      const canvas = canvasRef.current;
      canvas.getContext("2d").drawImage(result.canvas, 0, 0);
      setPreview({ draft, rosterId, missingPortraits: result.missingPortraits, missingLogo: result.missingLogo });
    }).catch(() => {
      if (active) setPreview({ draft, rosterId, error: true });
    });
    return () => { active = false; };
  }, [draft, layout, rosterId, rosterTeams]);

  function patchDraft(patch) {
    setMessage("");
    setDraft((current) => ({ ...current, ...patch }));
  }

  function editColumns(update) {
    setMessage("");
    setDraft((current) => ({ ...current, [layout]: update(current[layout]) }));
  }

  function editEntry(columnIndex, entryIndex, update) {
    editColumns((columns) => columns.map((column, i) => i === columnIndex ? update(column, entryIndex) : column));
  }

  function moveEntry(columnIndex, entryIndex, offset) {
    const move = (list, index) => {
      const next = [...list];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      return next;
    };
    if (layout === "spotlight") editColumns((columns) => move(columns, columnIndex));
    else editEntry(columnIndex, entryIndex, move);
  }

  function removeEntry(columnIndex, entryIndex) {
    if (layout === "spotlight") {
      editColumns((columns) => columns.length === 1 ? [[newAssignment()]] : columns.filter((_, index) => index !== columnIndex));
    } else {
      editEntry(columnIndex, entryIndex, (column, index) => column.filter((_, i) => i !== index));
    }
  }

  const hasContent = getVisibleCoverageColumns(draft).length > 0;
  const previewCurrent = preview?.draft === draft && preview.rosterId === rosterId;
  const previewReady = previewCurrent && !preview.error && !awaitingDefaultRoster;

  function exportGraphic() {
    try {
      const fileName = draft.header.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      downloadCanvas(canvasRef.current, `${fileName || "coverages"}-2.png`);
    } catch {
      setMessage("The PNG could not be exported. Try replacing the missing artwork.");
    }
  }

  return (
    <div className={styles.editor} ref={editorRef}>
      <div className={styles.workspace}>
        <div className={styles.setup}>
          <label>
            Graphic Header
            <select value={headerPreset} onChange={(event) => {
              const next = event.target.value;
              patchDraft({
                headerPreset: next,
                header: next === CUSTOM_HEADER ? draft.customHeader ?? "" : next,
                customHeader: headerPreset === CUSTOM_HEADER ? draft.header : draft.customHeader,
              });
            }}>
              {HEADERS.map((header) => <option key={header}>{header}</option>)}
              <option value={CUSTOM_HEADER}>Custom</option>
            </select>
          </label>
          <label>
            Layout
            <select value={layout} onChange={(event) => patchDraft({ layout: event.target.value })}>
              <option value="spotlight">Spotlight</option>
              <option value="review">Coverage Review</option>
            </select>
          </label>
          <label>
            League
            <select value={league} onChange={(event) => {
              const next = event.target.value;
              const home = next === "nba" ? "" : CAPITAL_CITY;
              patchDraft({ league: next, roster: home, logo: ROSTER_LOGO });
            }}>
              <option value="nba">NBA</option>
              <option value="gleague">G League</option>
            </select>
          </label>
          <label>
            Player roster
            <select value={awaitingDefaultRoster ? "" : rosterId} onChange={(event) => patchDraft({ roster: event.target.value })}>
              {awaitingDefaultRoster && <option value="" disabled>Checking Wizards schedule…</option>}
              {teams.map((team) => <option value={team.teamId} key={team.teamId}>{team.fullName}</option>)}
            </select>
          </label>
          <label>
            Slide logo
            <select value={draft.logo} onChange={(event) => patchDraft({ logo: event.target.value })}>
              <option value={ROSTER_LOGO}>Match player roster ({teams.find(({ teamId }) => teamId === rosterId)?.fullName || "selected team"})</option>
              <option value="">No logo</option>
              {teams.map((team) => <option value={team.teamId} key={team.teamId}>{team.fullName}</option>)}
            </select>
          </label>
          {headerPreset === CUSTOM_HEADER && (
            <label className={styles.customHeader}>
              Custom header
              <input value={draft.header} onChange={(event) => patchDraft({ header: event.target.value })} maxLength={60} />
            </label>
          )}
        </div>

        <div className={styles.controls}>
          {!roster.length && <p role="status">{rosterQuery.isPending ? "Loading roster…" : "Roster unavailable for this team."}</p>}
          {draft[layout].map((column, columnIndex) => (
            <section key={layout === "spotlight" ? column[0].id : columnIndex} className={styles.column}>
              {layout === "review" && <h3>{columnIndex ? "Right column" : "Left column"}</h3>}
              {column.map((entry, entryIndex) => (
                <AssignmentEditor key={entry.id} entry={entry} roster={roster} rosterTeams={rosterTeams} layout={layout}
                  ordinal={layout === "spotlight" ? `Column ${columnIndex + 1}` : `Assignment ${entryIndex + 1}`}
                  onChange={(patch) => editEntry(columnIndex, entryIndex, (list, index) => list.map((item, i) => i === index ? { ...item, ...patch } : item))}
                  onMove={(offset) => moveEntry(columnIndex, entryIndex, offset)}
                  onRemove={() => removeEntry(columnIndex, entryIndex)}
                  canMoveUp={layout === "spotlight" ? columnIndex > 0 : entryIndex > 0}
                  canMoveDown={layout === "spotlight" ? columnIndex + 1 < draft.spotlight.length : entryIndex + 1 < column.length} />
              ))}
              {layout === "review" && column.length < 4 && (
                <button type="button" onClick={() => editColumns((columns) => columns.map((items, index) => (
                  index === columnIndex ? [...items, newAssignment()] : items
                )))}>Add assignment</button>
              )}
            </section>
          ))}
          {layout === "spotlight" && draft.spotlight.length < 3 && (
            <button type="button" onClick={() => editColumns((columns) => [...columns, [newAssignment()]])}>Add column</button>
          )}
        </div>
        <aside className={styles.preview}>
          <canvas ref={canvasRef} width={1920} height={1080} role="img" aria-label="Coverage graphic preview" />
          <div className={styles.actions}>
            <button type="button" disabled={awaitingDefaultRoster} onClick={() => {
              setMessage(writeLocalStorage(storageKey, JSON.stringify({ ...draft, roster: rosterId })) ? "Draft saved in this browser." : "Draft could not be saved.");
            }}>Save draft</button>
            <button type="button" className={styles.primary} disabled={!hasContent || !previewReady} onClick={exportGraphic}>Export PNG</button>
          </div>
          <div className={styles.status} role="status">
            {message || (!previewCurrent ? "Updating preview…" : preview.error ? "Preview could not be rendered." :
              !hasContent ? "Choose a player or enter a label, then select a coverage or Blank." :
                preview.missingPortraits.length ? `Portrait unavailable for ${preview.missingPortraits.join(", ")}. Names will be shown instead.` :
                  preview.missingLogo ? "The selected logo could not load." : "")}
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function Coverages2() {
  const { user } = useAuth();
  const storageKey = `${STORAGE_PREFIX}:${user?.id || "guest"}`;
  return <Coverages2Editor key={storageKey} storageKey={storageKey} />;
}
