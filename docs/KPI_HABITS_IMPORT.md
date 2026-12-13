# Habits XML import

The supplied `Habits 2.xml` is a UTF-16 Sportscode export with 2,397 instances.
Only 458 instances have a primary player code such as `#18 GEORGE`; they identify
nine players. The other 1,939 instances are team/game copies, opponent rows,
`MINUTES` timelines, period markers and clock metadata. They are not independent
player habits. A `MINUTES` instance's Player label can name the shooter rather
than the player whose timeline it belongs to; it must not be counted as another
habit for that shooter.

The importer detects this profile and reads all KPI label groups together. It
preserves signed labels, deduplicates repeated Player labels, and only merges
cross-group duplicate statistics when player, target, period and game clock agree
and the source clip intervals overlap. Same-group events remain separate.

| XML group | XML text | KPI cell |
| --- | --- | --- |
| Defensive Rebounding | + BOX OUT | Box Out |
| Defensive Rebounding | - BOX OUT | Missed Box Out |
| Defensive Rebounding | OPP OREB | Opp OREB |
| Offensive Rebounding | CRASH IMPACT | Crash Impact |
| Offensive Rebounding | STAY | Stay |
| Create and Keep Advantage | DRIVE + KICK | Paint & Kick |
| Create and Keep Advantage | SCR / CUT / RS | Screen / Cut / Reshape |
| Create and Keep Advantage | NEXT ACTION | Next Action |
| Create and Keep Advantage | BAD SPACING | Poor Spacing Error |
| Create and Keep Advantage | BAD OFF | Bad Off |
| Disruptions and Ball Pressure | DEF + BP | Deflection / Ball Press |
| Disruptions and Ball Pressure | BLOW UP | Blow Up / Physicality |
| Disruptions and Ball Pressure | BAD FOUL | Bad Foul |
| Disruptions and Ball Pressure | POOR COV | Poor Coverage |
| Disruptions and Ball Pressure | SCREENED | Got Screened |

DREB, OREB, AST, SP, HA, TO, BLK and DEF + BP tags are also recognized for XML event/clip
provenance, but never replace NBA-owned numeric values. OREB can appear in both
Offensive Rebounding and Rebounding; AST/SP/HA can appear in Pass Result and
Create and Keep Advantage. Result TO is distinct from a defender's FORCED TOV.
FORCED TOV is not assumed to be a steal; POT HA is not assumed to be HA.
BLOW BY / NO STICK is explicitly not NSB and is excluded from the KPI mapping.
An actual NSB label maps only to NSB; no other label is treated as equivalent.

Verified raw XML totals: Box Out 24, Missed Box Out 5, Opp OREB 6, Crash Impact
10, Stay 12, Screen/Cut/Reshape 46, Paint & Kick 7, Next Action 6, Poor Spacing 4,
Bad Off 2, Deflection/Ball Press 12, Blow Up 5, Bad Foul 3 and Got Screened 43.
These are source counts, not a claim that all screenshot cells match: for example
the screenshots show Deflection/Ball Press 14 and Got Screened 44. Official NBA
values can also differ from XML counts, by the required source precedence.
All nine jersey/surname labels were resolved uniquely against the live NBA game
`0022601218` box score during verification, without hardcoding player identities.

Poss # (offense and defense) and Shot Att # (offense and defense) are manually
entered in each player row. They never come from XML or NBA estimates. Entries
can be entered before XML using box-score player rows. They are stored per
game/NBA player identity in shared `game_kpi_reports` state; existing name-keyed
cells are retained and remain editable. Counts survive row reordering, different
XML player labels for the same NBA player, XML replacement and XML deletion.
Failed edits keep an unsaved browser draft until explicitly retried. Clearing an individual field
removes that value; zero is a valid entered count. Totals are shown only when all
listed players have an entry. Manual inputs carry no invented clip timestamps.
Weighted scores and ratings are calculated from the displayed weights and the
manual entries; see [KPI calculation rules](NBA_DATA_SOURCES.md#kpi-scores-and-ratings).
Missing NBA HA keeps dependent scores pending. Blank NSB stays blank and adds
no penalty; explicit NSB events subtract one point each.
Season averages also require a defined season sample. XML start/end fields are
video offsets, not elapsed basketball clocks; Period/GameTime continue to drive
NBA clip matching using the owner's elapsed-time convention.

Regression coverage includes UTF-8/UTF-16 LE/BE decoding, primary-vs-copy
filtering, signed Box Out tags and overlapping cross-group rebounds. To run the
full source-file audit locally without committing the private XML:

```sh
KPI_AUDIT_XML='/path/to/Habits 2.xml' VITE_SUPABASE_URL=https://fixture.supabase.co VITE_SUPABASE_ANON_KEY=fixture-key npx playwright test tests/e2e/kpi-xml-clips.spec.js
```
