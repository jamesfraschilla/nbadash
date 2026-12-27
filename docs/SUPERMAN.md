# Superman defensive possession tags

The dashboard shows one row with Possessions, PPP, 3P, DREB% and TOV% below
Disruption, within the same column. Long-press an event in the dashboard wheel or play-by-play page and
choose **Superman**. The same action removes an existing tag.
Tags are shared across viewers of the game; edits require sign-in. Personal
notes and other saved game data are independent.

A tag resolves to the full opponent possession, including repeat shots and
offensive rebounds. Selecting another event in that possession shows the same
tag. Corrected feed anchors are resolved and deduplicated when calculating.
The dashboard's quarter/half filter applies to the tagged possessions.

- Possessions: number of distinct tagged possessions.
- PPP: credited points / tagged possessions. Made field goals count normally.
  Missed-shot shooting fouls replace actual FT points with 1.5 for two shots or
  2.3 for three. And-ones credit the made basket plus .75, regardless of the
  actual free throw: 2.75 for a two and 3.75 for a three. Other free throws count
  their actual made points; technical FTs do not change possession ownership.
- 3P: made/attempted threes during the full tagged possessions.
- DREB%: secured player/team defensive rebounds after missed FGs / missed FGs.
  Free-throw rebounds and dead-ball placeholders are excluded.
- TOV%: opponent turnovers / tagged possessions.

Zero tagged possessions displays 0 with undefined rates shown as dashes. Live
possession data updates as the play-by-play feed changes. An active possession
is not prematurely closed at a miss, offensive rebound or non-final free throw.

Storage is isolated in `game_superman_tags`. The scoped RPC uses revisions and
idempotent operations, and keeps inactive rows so stale edits cannot recreate
removed tags. Signed-in game viewers share the tags; anonymous reads and writes are denied. Deployment runs
rolled-back checks for duplicate saves, removal, stale edits and game isolation.

## Last three completed Wizards games

Calculation audit uses game 0022600420 vs TOR (Dec 22), 0022600425 vs CLE (Dec 23)
and 0022600438 vs POR (Dec 26). Test tags are created only in memory. These are
calculation tests, not identification of which real possessions used the zone.
All opponent 3PM/3PA, missed-FG and turnover totals reconcile with the NBA box.
Every shot and turnover resolves to a possession. Tagging every event in a
possession still counts it once; quarter points and counts sum to the full game.
Raw examples and audit receipts are in the local Superman audit directory.
