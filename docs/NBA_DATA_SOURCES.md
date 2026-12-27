# NBA data sources and API migration

For the broader endpoint and parameter catalog, see [NBA API reference](NBA_API_REFERENCE.md).

## Local Trailblaze audit

For a local-only comparison against Trailblaze, start the development server with
`VITE_TRAILBLAZE_LOCAL_AUDIT=1 npm run dev`. This routes the local browser's game
list, game, play-by-play, and minutes requests through the Vite development
server to Trailblaze's undocumented server functions. It does not configure a
production fallback and does not replace the keyed NBA API. Trailblaze's
server-function identifiers and payloads can change without notice; pregame
minutes may be unavailable. The G League audit records raw source responses and
dashboard-calculated totals separately for later reconciliation.

This guide describes the code in this checkout, including changes that may not yet be deployed. Check the deployed revision and secrets before assuming production behaves the same way. The old CloudFront game-feed hostname is no longer referenced by application or job code in this checkout; historical documents and regression tests may still mention it.

## Keyed NBA API

The server-side base URL is `https://api.nba.com/v0/api`. Send the secret in the `X-NBA-Api-Key` request header. Keep `NBA_API_KEY` in the ignored local `.env`, a Supabase Edge Function secret, or a GitHub Actions secret as appropriate. Never use a `VITE_` prefix, put the key in browser code, commit it, or paste it into logs. See [Supabase deployment](../supabase/DEPLOYMENT.md) for production setup.

These are the request types implemented in this checkout. Access depends on the provisioned key; the names of the API products in the NBA portal alone do not prove entitlement or coverage.

| Method and path | Parameters used here | Purpose and implementation |
| --- | --- | --- |
| `GET /scores/scoreboard/date` | `leagueId`, `gameDate` (`YYYY-MM-DD`) | Games for a date, including live games. [`scoreboard.js`](../supabase/functions/_shared/scoreboard.js) requests NBA `00` and G League `20`, plus optional Summer League `13`–`16` during June–August. |
| `GET /scores/scoreboard/games` | `leagueId`, `gameId` | Game status, score, teams, periods, and clock. [`nbaGame.js`](../supabase/functions/_shared/nbaGame.js) derives the league from the first two game-ID digits. |
| `GET /stats/boxscore` | `gameId`, `measureType=Traditional` or `Advanced` | Team and player box scores and, when supplied, officials. Advanced data is optional in the adapter and is requested for final games. |
| `GET /stats/boxscore` | `gameId`, `measureType=Traditional`, `rangeType=1`, `startPeriod`, `endPeriod` | Final-game quarter and half splits. The adapter validates team IDs and period scores. |
| `GET /stats/pbp` | `gameId` | Play-by-play actions for a game. |
| `GET /schedule/full` | `leagueId=00`, `season=YYYY-YY` | Verified fallback for CDN schedule failures. Shared by team schedules, daily fixture supplementation, and the minutes archive job; includes newly assigned NBA Cup-result fixtures. |
| `GET /stats/rosterlineup` | `gameId` | Roster/lineup input for reconstructing minutes. See [`nbaMinutes.js`](../supabase/functions/_shared/nbaMinutes.js). |
| `GET /stats/poc` | `gameId` | Players-on-court input for reconstructing minutes. The adapter retries a pending feed once and checks the resulting stints against other game data. |

The browser uses Supabase Edge Functions such as `scoreboard` and `game-metadata`; it does not send the NBA key itself. [`nbaGame.js`](../supabase/functions/_shared/nbaGame.js) combines scoreboard, box score, and play-by-play responses into the application's game shape. In `game-metadata`, `primaryGameId` and `primaryPlayByPlayGameId` use the keyed API; the existing `liveGameId` and `playByPlayGameId` recovery requests continue to use the NBA CDN. [`nbaLiveRecovery.ts`](../supabase/functions/_shared/nbaLiveRecovery.ts) also falls back to CDN box score and play-by-play when the key or primary feed is unavailable. This fallback has a more limited contract. Game dates use the game's Eastern date, not the by-game response envelope's date.

## Scheduled jobs and other sources

The migration targeted the old CloudFront feed. The other sources below have not been replaced just because the game feed changed. The workflows are in [`.github/workflows`](../.github/workflows/); scripts are in [`scripts`](../scripts/). A workflow passing does not by itself prove all records were imported correctly.

| Job or feature | Sources in this checkout | Status |
| --- | --- | --- |
| Period snapshot capture | Keyed date scoreboard and game adapter, with CDN game fallback; writes verified snapshots to Supabase | CloudFront calls migrated locally; the workflow passes `NBA_API_KEY`. |
| Live audit and operations checks | Keyed scoreboard/game adapters and other independent NBA/Supabase checks | CloudFront calls migrated locally; relevant jobs pass `NBA_API_KEY`. |
| Nightly officiating ingestion | NBA CDN season schedule; game backfill uses keyed game data when available and CDN box score/play-by-play for enrichment or fallback; sometimes NBA game pages and Stats API | The nightly ingestion step passes `NBA_API_KEY`; the schedule and enrichment remain separate CDN sources. Verify that the GitHub Actions secret is configured. |
| Daily challenge sync and reconciliation | Official NBA challenge review pages/PDFs, NBA gamebook PDFs, and game data via the shared recovery adapter | The workflow currently does **not** pass `NBA_API_KEY`, so shared game recovery uses CDN. Official documents remain distinct sources for review outcomes and whistle evidence. |
| Referee assignments | `https://official.nba.com/referee-assignments/` parsed by [`referee-assignments`](../supabase/functions/referee-assignments/index.ts) | Separate official page; not CloudFront. |
| Officiating insight facts and call enrichment | CDN box scores/play-by-play; stored Supabase records; other official evidence | Separate data sources, not fully rewritten to the keyed API. |
| Rosters and player analytics | NBA Stats API, G League Stats API, ESPN fallback, and cached snapshots | Separate sources; see `nba-rosters`, `gleague-rosters`, and `nba-player-stats` Edge Functions. G League personnel stats use Showcase, Regular Season, or a full-season combination of Showcase, Regular Season, and Playoffs; counting totals are combined before per-game rates are calculated. |
| Schedule refresh | NBA CDN season schedule, with the verified keyed `/schedule/full` fallback | Team and date views share a five-minute browser refresh; the server refreshes the full season every 15 minutes. The bundled fallback was refreshed from the NBA feed on December 10, including all 24 added Cup-result regular-season games and 82 games for each NBA team. |
| Game-window guard | NBA CDN today's scoreboard | See `scripts/lib/game-window-guard.mjs`. |

The nightly and daily workflows also perform production database writes. Do not change their source precedence or enable a different path in production without validating official identities, completeness, challenge outcomes, and preserved annotations. Follow [`ops/runbook.json`](../ops/runbook.json), current operations reports, and the project instructions before investigating or repairing production data. The current source inventory is not a claim that production jobs are healthy.

## Verification and extending the integration

- Adapter tests: `node --test supabase/functions/_shared/{scoreboard,nbaGame,nbaMinutes}.test.js` and `npm test`.
- Edge Function tests: `npm run test:edge`; browser coverage: `npm run test:e2e` with the required local configuration.
- Before using a new endpoint, confirm its actual request parameters, response shape, league coverage, timing, and key entitlement with the provider's documentation and a read-only test. Validate game/team identity and preserve missing or contradictory values instead of inventing data.
- The NBA API product names supplied during migration include `scoreboard`, `stats`, `schedule`, `standings`, and others. The checkout demonstrates scoreboard and stats request paths above; it does not establish which products expose every potential endpoint or whether a key is entitled to them. Ask the API owner for missing documentation or access rather than assuming.

## Completed NBA lineup history

`nba_minutes_archive` retains verified completed NBA game minutes for both teams, independently of browser caches and editable rotation charts. Only the service role writes or reads the table directly; `game-metadata` serves game-scoped results. New archive and preference requests explicitly select the `public` schema, because the application API also exposes a different default schema. Existing chart requests keep their established schema behavior. Existing chart keys, payloads, and shared-state rows are unchanged. Fresh saved games are reused for 15 minutes during the first three days, then up to 24 hours. A failed refresh preserves the last verified snapshot and marks the response `_archive.stale`; failed source requests never replace stored data.

`Archive NBA Minutes` captures missing current-season games nightly, refreshes recent finals daily, and spreads older-game correction checks across the week. A manual backfill refreshes all completed games. Its artifact records attempted, stored, and unavailable game IDs; a successful workflow is not a substitute for reviewing coverage. Browser history requests are limited to four at a time and display successfully loaded selections when others fail.

`rotation_history_and_preferences.sql` adds that archive and independent, owner-scoped preference rows. Preference writes use per-section revisions and idempotent operation IDs. Failed saves remain queued on the device and retry on focus, reconnection, and a 30-second interval. Cross-device conflicts keep the newer server value and show a notice. The deployment workflow applies the additive schema and runs rolled-back isolation/conflict checks before attesting it.

## Challenge coverage recovery

The current-season challenge recovery pass runs before daily maintenance. It
compares completed NBA games after the latest official PDF coverage date against
the existing challenge ledger. Missing events require a known challenging team,
a confirmed PBP outcome, a final game marker, and final scores that reconcile with
the schedule. Recovery appends missing rows; existing PDF evidence, challenge IDs,
manual decisions and context tags remain intact. PBP rows remain distinguishable
from PDF records; missing original-whistle attribution stays in review. Video links
remain reserved for official PDF video; clock clips are separate.

Nightly ingestion runs at 12:05 UTC and daily maintenance has an additional
12:35 UTC morning retry so an overnight Wizards game-window refusal does
not leave the next day's summaries stale. Both retain the game-window guard and
serialize database work through the existing maintenance concurrency group.
Challenge summaries refresh before larger foul-category aggregates. A timeout in
one cache is recorded as a failed maintenance pass, while independent summaries
continue refreshing and the next pass retries the incomplete refresh.

## Challenge outcome precedence

The official challenge report's explicit **Challenge Outcome** column takes
precedence over PBP/gamebook `Call Overturned` wording. A call can be reclassified
(e.g. offensive foul to loose-ball foul) while the team's challenge remains
unsuccessful. The import preserves attribution evidence without copying an old
inferred outcome over that explicit result. Gamebook reconciliation uses the
same precedence, even when no gamebook row matches. Manual and verified decisions
remain protected.

Daily maintenance runs `scripts/reconcile-challenge-outcomes.mjs --apply` before
refreshing summaries. The default is dry-run. It compares all current-season raw
rows and their matching PBP siblings against completed, fingerprinted official
imports, writes full backups and an audit report, and applies optimistic,
outcome-only updates. Contradictory official records and protected decisions are
reported without overwriting them. Missing original-call/whistle evidence remains
a separate review issue and does not change a published challenge outcome.

On December 12, fresh official PDFs verified eight incorrect regular-season
outcomes. Those eight authoritative rows and ten PBP siblings were corrected;
the extra two siblings were preseason records whose official rows were already
correct. Washington's game 0022600205 Q4 10:01 challenge remains unsuccessful. The owner
subsequently identified an error in the report for game 0022600337 Q4 2:48:
that challenge is **successful** as a one-off exception. Washington's corrected
competitive season summary is 11 successful out of 20 (55%).
Evidence: `output/audit-repairs/20261212-challenge-outcomes/verification.json`;
one-off correction: `output/audit-repairs/20261212-challenge0337-exception/`.

The exception lives in `source_payload.challengeOutcomeOverride`, with the exact
season, game, challenging team, period, clock, outcome and owner-provided reason.
It overrides only the outcome during imports/reconciliation and is protected
from the daily PDF outcome audit. Referee attribution and its review flags remain
independent. Other challenges continue using normal official-report precedence.

## Transition and half-court efficiency

The Transition - First 8 Seconds card counts possessions with a field-goal attempt,
scoring free-throw trip, or turnover at 24 through 16 seconds remaining on the shot
clock, inclusive. A possession counts once, including misses and turnovers; free
throws inherit the associated shot/foul classification. Technical free throws do
not create transition possessions. Offensive rebounds reset the inferred clock to
14 seconds, so quick putbacks are not automatically transition points.

Published shot-clock values take precedence. When absent, the dashboard estimates
remaining shot-clock time from period starts, possession changes, made baskets,
rebounds, turnovers, and defensive-foul resets. Unknown opening possession timing
is unclassified. Inbound timing and unreported resets cannot be recovered exactly
from game-clock-only play-by-play. The card discloses this limitation. The values
are recomputed for the selected segment instead of reusing legacy fast-break tags
from saved snapshots.

HC PPP remains an estimate of first-shot half-court efficiency:
`(points - transition points - second-chance points) / (possessions - transition possessions)`.
It now uses the first-eight-second transition definition consistently with the
Transition card.

A read-only comparison for 0022601218 on December 10, 2026 captured both sources
at halftime, 54–54. The keyed NBA game response had 314 PBP actions and no shot-clock
field; total possessions were estimated from outcomes (WAS 51, IND 50). Before the
first-eight-second change, the dashboard's fast-break-tag method gave WAS 7 points
on 6 transition possessions and IND 2 on 2. Trailblaze reported WAS 10 points at
21.6% (11 of 51 possessions) and IND 8 at 20% (10 of 50). With second-chance points
of 6 and 2 respectively, the same formula reproduces the dashboard's previous
HC PPP of 0.91/1.04 and Trailblaze's published 0.95/1.10 (WAS/IND). This establishes
a transition-classification difference in the captured sample, not Trailblaze's
unpublished classification algorithm. The new estimated clock method is not a
claim of exact parity with Trailblaze. Source: https://live.trailblaze.rs/g/0022601218.

## Statistic clip lists

Supported player and team box-score values (including team shooting percentages)
and selected Creating, Disruption, Transition,
and Misc values open a play list from the selected game segment. Selecting a play
uses the existing NBA Clips time-based link in one named video tab; opening the
list itself does not launch video. Shooting lists include made/missed filters,
and rebound lists include offensive/defensive filters. Missing clip timing is
shown as unavailable, with coverage differences disclosed alongside the reported
total. NBA access and playback availability remain controlled by the NBA service.

Team play lists are emitted from the same event classifications as the displayed
PBP statistics, including the 24–16 transition window and Dynamite 3 definition.
C&S/tracking totals can differ from individually identifiable PBP events; the list
labels this limitation. Player lists match primary and secondary player IDs and
deduplicate shot-attached versus standalone assist, steal and block records.

## Player KPI report layouts

The lower KPI area contains Finishing Possessions, Creating Advantages,
Defensive Activity, and Totals. `src/kpiReportDefinitions.js` owns the reference
columns and header weights; it does not calculate scores. Before XML is uploaded,
`src/kpiReportPlayers.js` seeds all four tables with the existing report team's
players with positive minutes in that game's full box score. Zero/missing-minute
players are excluded, including mapped XML rows for those players. A
wrong-game or segmented payload cannot seed rows. Once XML is present, its player
membership and labels are retained. XML-only metrics and season averages remain
blank until their source data is available. Browser imports, field mapping and
shared ingestion are available. `kpiCalculations.js` derives weighted scores
and ratings from the resolved NBA/XML counts and manual denominators. The top three KPI metrics
retain their existing editing and storage behavior. Legacy Defense/Offense KPI
payloads and storage keys are retained without being overwritten by the new layout.

### NBA priority and per-player KPI fallbacks

`src/kpiOfficialStats.js` prioritizes NBA player values and totals for DREB, OREB,
assists, SP, HA, turnovers, steals, blocks and Deflections. The six traditional counts use the
raw keyed NBA game box score, validated by game/team identity and explicitly
resolved `nbaPlayerId`. Labels and row membership still come from the report.
Report totals sum those matched players, excluding team/dead-ball rebounds; an
incomplete or duplicate player mapping leaves the affected total blank.

December 15 owner-directed fallback policy supersedes the earlier NBA-only
rule: for a verified game/team/player, an available NBA value wins, including
zero. A missing individual statistic uses that player's mapped XML count. If
no XML count exists but the NBA category is available for teammates, the
individual omission counts as zero. Explicit XML counts can also supply an
unavailable category. A wholly unavailable feed with no XML count stays
unavailable; this is distinct from a player-level omission. Wrong game/team,
unresolved player identities and segment/pregame data never trigger this
fallback. `row.statSources` records `nba`, `xml`, `omitted-zero` or `unavailable`;
XML-backed cells link the corresponding XML events. Manual Shot Att # and
Poss # remain manually entered, and zero denominators cannot produce ratings.
This policy applies to all designated NBA KPI fields, including SP and HA,
and to their player/team scores and the PDF. NBA enrichment itself retains
its verified-source rules; fallback counts are not written into official game
box scores, dashboard Disruptions or shared manual entries.
Protected season averages stay blank pending official season scope/ingestion.

SP now means **scoring passes**, using the owner's December 15 criteria and
clarifications. It is derived from NBA tracking events, not Potential Assists
minus Assists, an XML SP tag, or an official aggregate with a similar name:

- Primary FG: completed pass followed by a **missed** FGA within 2.5 seconds of
  the catch, with at most one receiver dribble.
- Primary FT: completed pass followed by a shooting foul on a missed attempt
  within 2.5 seconds of the catch, with at most one receiver dribble. Official
  shooting fouls awarding two/three free throws identify these attempts;
  penalty personal fouls, clear-path fouls and made-basket and-ones are excluded.
- Secondary FG/FT: the preceding completed pass, when its receiver releases the
  qualifying primary pass within one second of catching it. Only one prior
  pass is credited, with no recursive chain.
- Made FG opportunities and their secondary passes are excluded from SP:
  traditional assists remain in AST and official secondary assists remain in
  HA, with their existing separate scoring weights.

`scoringPasses.js` joins processed passes, dribbles, ShotDetailsProcessed and
postgame combined events to exact official NBA event/player/team IDs. It uses
real UTC timestamps, inclusive thresholds, deduplicated source records and
interruption checks. ShotDetails supplies release time; exact combined event
joins recover missing shot timestamps and shooting-foul time. No nearest-clock
estimate determines eligibility at these short thresholds. A completed pass
counts once per category. These custom counts can differ from film grading.

`scripts/archive-scoring-passes.mjs` reads bounded, fresh earliest-position
subscriptions server-side and stores compact decisions and source fingerprints
in the isolated `nba_scoring_passes` table. GitHub Actions refreshes completed
NBA games from the last seven days at 06:05 and 09:05 Eastern; a single older game
can be refreshed with the workflow input. Full pass/dribble period coverage,
all official FGA and missed-shot shooting-foul timestamps, and uncapped,
untruncated reads are required. This checks observable feed coverage; it does
not certify the provider captured every physical pass or dribble. Missing or
incomplete tracking stays unavailable, never a fabricated zero. Final box/PBP
corrections invalidate cached decisions until refreshed. The main dashboard
reads only the compact cache (1.2-second optional timeout), never the tracking
streams. It publishes `scoringPasses` plus the same categorized events used by
SP clips, including team totals and score/rating clips. If an individual SP
count uses the XML backup policy above, its clip list uses those XML instances
instead. SP clips start five
seconds before the pass and end fifteen seconds after it (20 seconds total).
Legacy `assistOpportunities` remains an unused compatibility field from Query
Tool; it cannot populate SP. Saved XML/manual KPI and Rotations state are untouched.

December 15 offline verification: all 176 Boston and 170 Charlotte official
FGAs have exact tracking joins, as do their 17 and 12 eligible shooting fouls.
Washington SP under the new criteria: Boston 35 (29 primary FG, 2 primary FT,
4 secondary FG); Charlotte 23 (19 primary FG, 1 primary FT, 3 secondary FG).
These are new-definition calculations, not a claim to reproduce the earlier
film report's SP totals. Reports and source fingerprints are retained locally
under `output/audit-repairs/20261215-boston-chances` and
`output/audit-repairs/20261214-chances-0342`.

HA means secondary/hockey assist. The optional postgame NBA Stats endpoint
`https://stats.nba.com/stats/boxscoreplayertrackv3?GameID=<gameId>` exposes
`boxScorePlayerTrack.*Team.players[].statistics.secondaryAssists`. Our
`game-metadata` API fetches it server-side (four-second timeout, no NBA API key
sent to the public Stats host) in parallel with Query Tool enrichment. It checks
game/team/player identity, team assists against the traditional box,
all participating players, nonzero team passing coverage, and player sums against
team tracking assists/passes/secondary assists. Missing, delayed or inconsistent
tracking remains blank without blocking the box score. Verified for `0022601218`:
Washington HA 6, including Trae Young 3. Valid individual zeros remain zero.
Individual assist attribution can differ between the tracking and traditional
feeds; HA is a separate official tracking statistic and does not replace AST.
Official Deflections are postgame statistics. The game-specific endpoint
`https://stats.nba.com/stats/boxscorehustlev2?GameID=<gameId>` can remain an
internally consistent partial upload after final. December 27 audit of
`0022600438`: it reported WAS 8 and Trae Young 0, while the NBA's date-filtered
`leaguehustlestatsplayer`/`leaguehustlestatsteam` tables and keyed hustle events
independently agreed on WAS 25 and Young 5. The daily tables now take priority
when their exact NBA/Eastern date, season, final duration, participant minutes,
IDs and player/team sums validate. Missing zero-point participants remain
individual omissions for the established XML/zero fallback policy.

`Refresh Postgame NBA KPIs` runs at **05:00 America/New_York** for the previous
NBA calendar day's final games, with 06:05 and 09:05 retries. GitHub schedules
are best-effort; the operations monitor checks the job's success/heartbeat.
The Node worker re-fetches the game hustle box, daily rollups and keyed events,
checks all six traditional KPI counts against PBP, verifies HA, and refreshes
custom SP when needed. It saves an audit artifact with per-player counts.
If the hosted worker cannot reach public Stats directly, it retries through the
existing NBA server adapter with a service-role-only forced upstream recheck.
The adapter's game/score/roster snapshot must match; the worker still independently
reconciles keyed hustle events before retaining results. An ordinary viewer
cannot request a forced refresh. The audit records when this relay was needed.
Only hustle counts independently matching every keyed player/team event count
are written to the isolated `nba_hustle_reports` cache, with verified readback.
The dashboard validates final score/roster snapshots before using that cache;
fresh results avoid public Stats requests, and a failed source refresh preserves
verified data. No XML, manual denominator, player visibility or saved chart is
written. If the NBA event list disproves a smaller game-box count, that
conflicting box count is withdrawn rather than published as an official zero.

The legacy game-box fallback still checks identities, points and player sums,
with positive contested-shot coverage. Its four-second request is optional and
parallel with the daily rollups. The NBA-only
KPI column is labelled Deflections; the stored `deflectionBallPressure` key and
older XML aliases remain compatible for event provenance. Team counts populate
`teamStats.*.advancedStats.deflections`, completing the existing dashboard
Disruptions formula: steals + blocks + offensive fouls drawn + deflections.
The full-game count never populates a period/half filter; unpublished hustle
retains the existing unavailable/lower-bound indication.

The source policy is applied after XML parsing; imported values never bypass it.

### KPI XML test uploads and clip lists

The KPI page and expanded dashboard KPI panel read dedicated shared Supabase
`game_kpi_reports` rows. Upload XML, Replace XML and Delete XML apply to that game
for all viewers; these controls and the current filename appear on the KPI page.
The dashboard panel displays only the tables, without manual denominator columns. The complete decoded XML,
field/player mappings and manual entries persist in the database, independently
of browser caches. Source parsing/validation happens before publication. Failed
replacements retain the shared file. File IDs and per-cell preconditions protect
concurrent edits; deletion removes the stored XML text and leaves a tombstone so
old browser previews cannot restore it. Old local previews are never auto-published.

Shot Att # and Poss # can be entered and shared before any XML exists. New
manual cells use `NBA:<playerId>` keys; existing name-keyed cells remain readable
and keep their keys on edits. NBA identity and unambiguous box-score name aliases
carry advance entries into XML player labels. Upload/replacement/deletion never
clears manual entries. The manual RPC accepts file-less entries with the same
per-cell checks and rejects stale edits across an intervening upload.

The bounded `mutate_game_kpi_report` RPC follows the existing public dashboard
collaboration model. Clients cannot directly update the table. Metadata-only
polls every ten seconds (and on focus/reconnection) fetch XML content only when
its file ID changes. Manual saves send a single small cell update, never the
whole XML. Failed manual edits keep an explicitly unsaved device draft for retry.
A browser-backup failure alone stays quiet while shared saves succeed. If a
shared manual save also fails, the unsaved value remains in memory and the
warning persists until retry succeeds; background reads do not clear it.
The additive deployment includes rolled-back upload/replace/delete, independent
cell, zero, stale-write and game-isolation checks; rotations state is untouched.

`kpiXml.js` supports case-insensitive flat instance fields/attributes and
Sportscode-style `<label><group>Player</group><text>...</text></label>` values.
The field mapper selects player/stat fields and maps distinct stat tags to KPI
columns; known unambiguous names are suggested. Each mapped instance counts once
per player/metric; missing metrics remain blank. Names are supplied by the XML;
only exact unique full-name or jersey/surname matches resolve NBA identity
without a manual player selection. Official values are applied after import.
Manual Poss # and Shot Att # fields override XML values and are shared per game.
Scores and ratings use the reference-table formulas described below. Season
averages await a defined season sample and historical report inputs.

Period 1–4 uses a 12-minute elapsed GameTime; period 5+ uses five-minute overtime.
GameTime is `HH:MM:SS[.sss]`: Q3 `00:06:24` becomes Q3 5:36. XML clip windows
start at that event and end **10 wall-clock seconds later**, with no video lead-in.
`kpiClips.js` prefers an exact official live-play anchor, ignoring later
administrative entries at that clock when the live play is unambiguous.
Finishing Possessions can use the nearest shot within ten game-clock seconds,
with shooting-team context and no intervening recorded stoppage; the clip list
labels these as **Nearby shot (approximate)** and shows the shot's clock.
For all XML metrics, in-between clocks can use the nearest endpoint of a
continuous-play bracket of at most 30 game seconds. Wall/game durations must
agree within two seconds. Same-clock shots/rebounds are compared as a cluster
so delayed rebound reporting does not hide a matching shot anchor. An ending foul/violation/timeout/dead-ball turnover or
rebound is permitted, but crossing a stoppage (including untimed entries) is not.
These links are labelled **Running-clock estimate**. Long unexplained wall-time
gaps and ambiguous exact clocks remain unavailable. No quarter/OT boundary is
crossed. All clip windows remain ten real seconds; it never subtracts ten from
the game clock to infer wall time across a whistle.

NBA DREB/OREB/AST/TO/STL/BLK cells use the existing player clip index (DREB filters
defensive rebounds). Deflections use the official keyed NBA hustle-event XML
`/api/hustlestats/{gameId}_HustleStatsGameEvents.xml`: EventType 484, GameClock in
tenths of a remaining second. Game/team/player identity and individual/team
counts reconcile with the separate NBA hustle box score before publication as
`nbaHustleEvents`; this never alters the possession play-by-play array. These
NBA events use the same PBP timing resolver with standard NBA clip lead/lag.
Verified for `0022601218`: 42 events, 21 per team; all have clip links (one needs
an explicitly labelled extended context window). Other cells use mapped XML.

HA retains the official NBA aggregate. SP now uses the categorized NBA tracking
events described above; individual XML backups use the XML timing resolver.
Other known XML clocks can use an eligible
NBA event within fifteen seconds on the same continuous side of a recorded
stoppage. Unexplained long pauses still prevent a point estimate; a short
bracket (at most 30 game seconds and 60 real seconds) can instead provide its
full context plus ten real seconds, labelled **extended clip**, without
inventing an exact event timestamp. Late-period made baskets and goaltending
are treated as clock stoppages per NBA timing rules. Verified: George's Q1 6:21
Screen/Cut/Reshape projects nine seconds backward from the 6:12 turnover, after
the 6:22 timeout. Other XML categories retain their mapped event clips independently of SP.

The December 11 Tracking subscription 401 limitation was superseded by the
December 13 access expansion. The new scoring-pass ingestion uses those
accessible processed and combined streams; aggregate Query Tool measures do
not substitute for individual opportunity identification.

Report totals and
rating/score cells collect the contributing events with duplicate instances
removed. Every populated cell opens the same reusable clip dialog; values without
individual timing disclose missing coverage. Opening a list launches no video;
selections reuse the dashboard's single named NBA video tab. Standard dashboard
clips retain their existing ten-second lead-in and lag.

The actual Habits export uses UTF-16, primary player codes, multiple simultaneous
label groups and repeated team/timeline copies. The automatic Habits profile
handles those explicitly; see [Habits XML mapping](KPI_HABITS_IMPORT.md) for the
verified tag-to-column map, exclusions, source-count differences and manual denominator entry.
BLOW BY / NO STICK is excluded and never mapped to NSB. Existing generic XML previews remain supported.

### KPI scores and ratings

The calculation layer runs after official NBA values and shared manual entries
are resolved. It uses the displayed scoring weights. Defensive rebounding score
is `3×DREB + Box Out − 2×Opp OREB − Missed Box Out`; offensive rebounding score is
`4×OREB + Crash Impact − Stay`. Each side is divided by its own manually entered
shot attempts. Total Reb Score is the mean of those two rates. Creating
Advantages and Defensive Activity use their weighted sums divided by their
respective manual Poss #. The Totals table adds the three category ratings.

Footer rates use summed numerators and denominators, not the mean of player
rates. Calculations retain full precision; only displayed ratings are rounded to
two decimals. Small negative values that round to zero display as `0.00`.
Regression fixtures transcribed from the screenshots reproduce all nine player
overall ratings and the `0.42` team overall rating. These are mathematical
fixtures, not an override of production source precedence.

A missing required count keeps the dependent score/rating pending. Missing or
zero denominators keep rates pending without suppressing available weighted
scores. Hovering the pending cell (or opening its play list) identifies the
missing inputs. Unavailable NBA HA remains pending. Untagged NSB cells stay blank but contribute no
penalty to the calculation, as explicitly requested; tagged NSB counts subtract
one point each. BLOW BY / NO STICK remains excluded. Duplicate NBA player
mappings suppress calculated team totals until the matches are corrected. Existing clip lists continue to use the
underlying events for weighted and combined ratings. Current-game formulas do
not create season averages or write derived values into the shared XML record.

The expanded KPI tab bar offers Export after shared data loads. It downloads
four vector PDF pages, one per report, with white backgrounds, gray headers,
pink score columns and blue rating columns. Printed pages include the manual
Shot Att #/Poss # denominators, current per-table sort order, game/date, totals
and season averages when available. The PDF is generated from report values,
independent of screen width, horizontal scroll or theme. Dashboard tables use
narrower minimum widths/header padding on iPads; phones retain horizontal scroll.

KPI cell values use 15px text in both views. Touch input suppresses the scroll
region's focus outline and sticky header hover underline; keyboard input restores
the focus indicator. Table widths and header sizes retain the compact iPad layout.

All KPI linked clips receive five additional real seconds before their previous
start and five additional real seconds after their previous end, applied once
after composing individual and aggregate clip lists, including extended-context
windows. Ordinary XML clips now run for 20 seconds: five seconds before their
resolved event through fifteen seconds after it. Standard NBA KPI clips preserve
their existing longer lead-in and now end fifteen seconds after their timestamp.
Midnight wrapping is preserved.
KPI clip dialogs suppress the coverage warning banner; clip availability remains
visible on each event. Other dashboard clip dialogs keep their existing behavior.

### Live Washington / Capital City period capture

A dedicated Supabase minute schedule (`tracked-period-snapshots-live`) invokes
`capture-period-snapshots` for Wizards and Go-Go games only, independently of
GitHub's best-effort scheduler. Active `game-metadata` requests also attempt
capture after a completed period, and the GitHub job remains a reconciliation
fallback. Both teams' cumulative period rows are reconstructed from historical
play-by-play and checked against period-ending scores before storage. A late
live request cannot replace a reconciled final snapshot. Existing snapshot IDs
and recorded timestamps remain intact. The browser polls live snapshots every
15 seconds.

Live segmented responses for these teams use play-by-play calculations and
explicitly identify their source and unofficial possessions; official NBA
advanced/range box scores retain the postgame path. This improves capture
reliability without promising that the provider publishes all advanced metrics
live. One league's source failure does not prevent the other team's capture.

For 0022600342 on December 12, 2026, Q1 ended at 7:39:56 PM Eastern,
but its snapshot was first recorded at 8:39:27 PM. GitHub capture runs were
widely separated despite a five-minute schedule. Q3/Q4 were recorded at
9:37:40 PM. This delivery gap is separate from official NBA advanced-box
availability.

KPI row removal uses the existing shared per-game manual-entry store, with a
bounded `player.hidden` 0/1 flag keyed by NBA identity (or the existing XML name
when unmatched). It filters all four tables before totals, ratings, clips, and
PDF export are built. XML content and denominator entries are retained. The
Removed players menu restores rows, including their saved entries; this does
not remove a player from the game's box score or other dashboard sections.

### December 13 KPI definition and attribution correction

NSB is removed from table definitions, XML mapping, and scoring. The reference's
separate Blow By / No Stick column is now imported from its matching Habits tag
and scores -1 per event. Earlier NSB guidance above is superseded.
For recognized Habits player-row exports, the `code` (e.g. `#22 MIDDLETON`)
identifies the athlete. Copied `Player` labels can disagree or include an
opponent; they no longer misattribute those instances. Generic XML retains the
user-selected player field. This fixes Middleton's Q4 box out in 0022600342
(instance 1664, whose copied Player label says #5 WATKINS) and retains valid
player instances that also carry an opponent placeholder.

### December 15: unnumbered Habits rows and partial hustle coverage

Unnumbered Habits codes can identify a player through one exact name/surname
match in that game's Washington roster. The importer uses the roster's jersey,
name and NBA ID consistently in tables and uploader mappings; ambiguous names
remain excluded. This recognizes `UKOMADU` with empty Player labels in the Boston
XML as #14 John Ukomadu (1642578), who has 3:11 in the official final box score.
Numbered player rows and generic XML matching retain their established behavior.

A hustle feed may omit a newly added participant while publishing valid counts
for everyone else. For 0022600358, the source omits Ukomadu and reports 102 player
points against the final 103; his one point explains the entire gap. Verified
individual deflections are retained when all source identities, individual
points, and published count/point/contested-shot sums reconcile, and the omitted
players explain the score difference exactly. The missing player's count and
complete team total remain unavailable. Missing players are never assigned zero.

## Superman zone possessions

The independently tagged **Superman** section is documented in
[Superman possession tags](SUPERMAN.md). It uses the complete keyed play-by-play
to group manually tagged opponent possessions; it does not infer zone defense
from NBA counts. Shared tags live in their own authenticated table and do not
write personal notes, manual KPI inputs or rotation charts.

## Transition Kickaheads

The row labeled Kickaheads prefers the versioned coaching calculation from
NBA processed pass tracking. A completed live-ball pass, excluding inbounds and
handoffs, counts when it is NBA-tagged as a pitch-ahead **or** it advances at
least 12 feet upcourt, is released within six seconds of team possession start,
starts at least 35 feet from the basket, and reaches the attacking half.
No FGA, assist or scoring result is required. Each physical pass counts once.

`scripts/archive-kickaheads.mjs` verifies full-game pass coverage, handles the
NBA archive retrieval lifecycle, and stores counts, quarter splits and event
evidence in the isolated `nba_kickaheads` cache. The scheduled workflow refreshes
recent finals at 06:15 and 09:15 Eastern; an explicit game ID supports backfill.
The dashboard validates the version and final-game snapshot before using it.

During play, `game-metadata/liveKickaheads.js` reads the separate NBA
`PassEventLive` stream with the same rule. Each bounded replay starts at offset
zero, checks continuous offsets and complete frames, and catches up to the
available feed before returning provisional counts. It uses a ten-second
in-memory refresh window and combines concurrent requests. It runs through the
existing dashboard polling (normally 15 seconds during Wizards play, slower at
breaks), with additional provider processing delay. Empty or incomplete feeds
do not become zero totals. Brief failures retain a verified prefix for at most
one minute. Live reports never write to the final-game cache. A recent final
can continue using the live stream until verified archived evidence arrives.

When custom evidence is unavailable, the existing `TWH_PASS_PITCH_AHEAD` Query
Tool count remains the fallback. Its quarter/half counts require an event list
that reconciles with the total. Missing or incomplete coverage stays unavailable,
not zero. This feature does not change XMLs, manual KPI values, saved charts or
scoring-pass records.
