# Kickahead calibration — December 26, 2026

The Transition Kickaheads row now prefers a versioned calculation from the NBA's
processed pass tracking. One rule applies to every team and game, with no
game-specific count overrides.

Count completed live-ball passes, excluding inbounds and handoffs, when either:

- The NBA marks the pass as a pitch-ahead; or
- The pass leaves within 6 seconds of the tracked possession start, advances at
  least 12 feet toward the attacking basket, starts at least 35 feet from that
  basket, and reaches a receiver in the frontcourt.

A shot, assist or scoring outcome is not required. Each physical pass is counted
once. Direction is normalized for either basket. Failed/unreceived passes do not
count. Clock-stopped passes are excluded even when provider-tagged.

## Calibration sample

| Washington game | Game ID | Coaching target | Calculated | Original NBA tag |
|---|---|---:|---:|---:|
| Dec 18 vs NYK | 0022600386 | 5 | 4 | 1 |
| Dec 20 at BKN | 0022600400 | 10 | 10 | 3 |
| Dec 22 vs TOR | 0022600420 | 6 | 7 | 5 |
| Dec 23 vs CLE | 0022600425 | 10 | 10 | 3 |

The targets were aggregate coaching counts supplied by the user. These four
games were used for calibration; they are not an independent validation set.
Being within one count does not establish that the same individual passes were
identified. Further film comparisons can refine the shared thresholds.

The downloaded NBA streams contained 576, 550, 546 and 556 raw pass records,
respectively, covering both teams in all four quarters. No malformed completed
passes were found. Washington quarter counts reconcile to 1/1/2/0, 3/4/2/1,
2/2/1/2 and 4/2/2/2. Full provider streams remain in the local audit directory,
outside source control.

## Refresh and safeguards

`scripts/archive-kickaheads.mjs` refreshes recent final games after deployment
and at 06:15 and 09:15 America/New_York. It can retrieve archived pass streams
through the NBA's advertised retrieval actions. It stores only derived counts,
qualifying event evidence, rule version and download provenance in the isolated
`nba_kickaheads` table. Missing or invalid coverage preserves existing data.
Final score and roster snapshots invalidate reports when the source game changes.

The dashboard still uses the original NBA pitch-ahead count when verified custom
evidence has not arrived. Quarter and half values come from reconciled events.
Manual KPI inputs, XML uploads, scoring-pass evidence and saved rotations are
unaffected.

Live support uses the NBA's separate `PassEventLive` stream and the same
classifier. A read-only December 26 Wizards/Portland halftime check replayed
285 pass records from offset zero and produced WAS 6 (3/3 by quarter) and
POR 5 (4/1). These are provisional tracking counts, not film-verified coaching
totals. The dashboard refreshes them through its existing live polling. Live
evidence stays in bounded server memory and cannot replace archived final data.

To recalculate a locally downloaded calibration game without writing production:

```sh
node scripts/archive-kickaheads.mjs --game=0022600386 --audit-dir=output/audit-repairs/20261226-kickaheads-calibration/0022600386
```

Explicit `--persist` is required for an offline audit to write its verified report
to the production cache. The normal scheduled worker writes verified reports.
