# Portland KPI audit — game 0022600438

Audited December 27, 2026. Washington won 123–113 on December 26.

The NBA game-specific hustle box was an incomplete upload: WAS 8 deflections, Trae Young 0, and only 116 player points versus the final 123. Its existing partial-player checks accepted valid identities and matching sums, but those checks could not establish complete hustle-category coverage. The NBA daily player/team hustle tables and separate keyed deflection events agree on WAS 25, including Young 5.

A separate SP cache was missing, so the KPI used its permitted XML backup. Fresh NBA tracking now supplies 27 Washington custom scoring passes, versus 26 XML SP tags. All 191 official FGAs and 20 eligible shooting-foul opportunities have exact tracking timing coverage. These custom SP rules intentionally differ from standard NBA potential assists.

## Resolved player counts

| Player | DREB | OREB | AST | SP | HA | TO | STL | BLK | Deflections |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| #3 YOUNG | 5 | 0 | 10 | 6 | 2 | 4 | 4 | 0 | 5 |
| #20 SARR | 7 | 3 | 0 | 3 | 1 | 1 | 4 | 4 | 4 |
| #4 DYBANTSA | 3 | 0 | 5 | 5 | 1 | 4 | 2 | 2 | 1 |
| #27 RILEY | 8 | 1 | 2 | 3 | 3 | 4 | 2 | 2 | 2 |
| #0 COULIBALY | 1 | 0 | 4 | 2 | 0 | 2 | 1 | 1 | 2 |
| #7 CARRINGTON | 2 | 0 | 5 | 2 | 0 | 0 | 1 | 0 | 4 |
| #8 AYTON | 4 | 1 | 2 | 0 | 0 | 1 | 0 | 1 | 1 |
| #12 JOHNSON | 1 | 1 | 2 | 5 | 0 | 1 | 0 | 0 | 3 |
| #14 UKOMADU | 3 | 3 | 1 | 1 | 0 | 1 | 1 | 2 | 3 |
| #34 OKPARA | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

Okpara is omitted from the daily hustle player rows and has no keyed deflection events; his displayed zero follows the existing XML fallback policy. It is not a fabricated official player row. All ten XML players resolve to the correct NBA IDs.

## Other checks

- DREB, OREB, AST, TO, STL and BLK match an independent NBA traditional box feed (156 compared cells) and a PBP recount (216 compared cells, including DNP zeros). No discrepancies.
- HA totals 7 and matches official NBA player tracking.
- An independent XML parse checked all 150 film-only player/stat cells; no differences. No XML mappings or counts were changed.
- Creating Advantages score: 131 → 133. Defensive score: 53 → 70. Finishing defensive/offensive scores remain 67 and 45.
- Shared manual denominator entries were empty at audit time. Ratings require Shot Att # / Poss #; no values were inferred or changed.
- Uploaded XML and shared state remain at the same file/revision.

## Ongoing correction

The morning job is scheduled for 05:00 Eastern after each NBA game date, with retries at 06:05 and 09:05. It re-fetches postgame hustle sources, independently reconciles the keyed event counts, retains verified hustle evidence, audits traditional counts and HA, and refreshes custom SP. It cannot change manual KPI inputs or XMLs. Failed or incomplete refreshes preserve verified source data and produce an audit failure for review.
