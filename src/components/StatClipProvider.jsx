import { useMemo, useState } from "react";
import { buildBoxScoreClipIndex, buildTeamStatClipIndex, buildTeamBoxScoreClipIndex } from "../boxScoreClips.js";
import { StatClipContext } from "./StatClipContext.js";
import BoxScoreClipsDialog from "./BoxScoreClipsDialog.jsx";

const segmentLabels = { all: "Full game", q1: "1st Quarter", q2: "2nd Quarter", q3: "3rd Quarter", q4: "4th Quarter", "q1-q3": "Quarters 1–3", "first-half": "1st Half", "second-half": "2nd Half" };
export default function StatClipProvider({ game, segment, children }) {
  const [selection, setSelection] = useState(null);
  const players = useMemo(() => buildBoxScoreClipIndex(game, segment), [game, segment]);
  const teams = useMemo(() => new Map([...buildTeamStatClipIndex(game, segment),
    ...buildTeamBoxScoreClipIndex(game, segment, players)]), [game, segment, players]);
  const context = useMemo(() => ({ players, teams, select: setSelection }), [players, teams]);
  const entries = selection ? (selection.team ? teams : players).get(selection.key) || [] : [];
  return <StatClipContext.Provider value={context}>{children}
    {selection && <BoxScoreClipsDialog key={selection.key} selection={selection} entries={entries}
      segmentLabel={segmentLabels[segment] || segment} onClose={() => setSelection(null)} />}
  </StatClipContext.Provider>;
}
