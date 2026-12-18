# Shot profile definitions

The shared classifier in `supabase/functions/_shared/shotZone.ts` follows Hoopology's documented modern shot-zone logic: a four-foot rim area, plus dunks/alley-oops/tips/putbacks logged within twelve feet, cutting layups rounded to at most six feet, driving/running layups rounded to at most five feet, and other layups rounded to at most four feet. Floaters and hooks outside four feet are not rim shots. Missing distances stay unknown.

The existing three-bucket dashboard folds all non-rim two-pointers, including paint touch shots, into **Mid**. Detailed paint/short-mid/long-mid classification is available separately; a three-bucket Mid count therefore is not equal to Hoopology's narrower Mid-Range count.

## Rates and efficiency

- Additional rim shooting-foul opportunities are shooting fouls awarding two free throws, with a verified rim location. Count once per foul, not once per free throw. And-ones already have an official FGA and do not add another opportunity.
- Rate denominator: Rim FGA + Mid FGA + 3PA + additional rim SF.
- Rim Rate numerator: Rim FGA + additional rim SF.
- Mid Rate numerator: Mid FGA.
- 3P Rate numerator: 3PA.
- C&S 3P Rate numerator: the exact C&S 3PA selected by the Creating section. Full-game NBA tracking takes precedence when available; segments retain the same segment source as Creating.
- The exclusive three rates are rounded together to tenths so their displayed sum is 100.0% for nonempty samples. C&S is an overlapping subset, not a fourth exclusive zone.
- Shot Efficiency continues to divide makes by official FGAs. Shooting-foul opportunities are shown in the detail but are not invented missed FGAs. The fourth efficiency column shows C&S 3PM/C&S 3PA, labeled C&S 3P Rate as requested.

Foul-location supplements must match game, exact NBA action number, period, shooter and attacking team. Missing foul locations are explicitly indicated; they are never inferred from nearby shots or silently treated as zero. The supplemental source is the keyed NBA `/stats/events` feed. `LocationX`/`LocationY` are basket-relative tenths of a foot; the adapter validates the game, event, period, clock, defender, fouled shooter and attacking roster before accepting a location. No Hoopology data is fetched by the product. The modern NBA PBP supplies shooting-foul identity and FT qualifiers but generally leaves shot distance/x/y blank.

## NBA-only Boston validation, 0022600368

The NBA legacy feed matches all 22 shooting fouls to modern PBP identities. Its coordinates identify one additional rim SF per team, with no unlocated two-FT shooting fouls. NBA-only details: WAS **18/34 (1 SF)**, BOS **16/26 (1 SF)**. These foul-event spots differ from the third-party reference spots; identical classification rules do not imply identical source coordinates. Evidence is in `output/audit-repairs/20261218-nba-foul-locations/nba-only-validation.json`.

## Earlier third-party reference, 0022600368

Using NBA PBP with the new rim rules reproduces Hoopology's WAS 18/34 and BOS 16/26. Folding paint into Mid produces WAS 19/39 and BOS 9/16. The following earlier comparison used saved Hoopology locations as an audit reference only. These are not the NBA-only production foul counts:

| Team | Rim detail | Rim Rate | Mid Rate | 3P Rate | C&S 3P Rate |
|---|---|---:|---:|---:|---:|
| WAS | 18/34 (3 SF) | 36.6% | 38.6% | 24.8% | 18.8% |
| BOS | 16/26 (3 SF) | 35.4% | 19.5% | 45.1% | 26.8% |

This comparison is saved in `output/audit-repairs/20261217-hoopology-0368/shot-profile-change-validation.json`; it is retained as reference evidence, not product data. The NBA legacy foul spots differ from the reference locations; the NBA-only calculation must be validated independently.

## TOV% comparison

Hoopology Team Comparison uses turnovers / its lineup-derived possession tally. WAS: 17/102 = 16.7%; BOS: 21/104 = 20.2%. Our full-game Four Factors uses the official NBA turnover percentage: WAS 16.3%, BOS 20.2%, with official possessions 104 each. Hoopology's separate Stats dataset also contains the official 16.3% and 20.2%. The entire two-possession gap is reproducible from same-clock NBA event ordering in Q3. At 5:01, Robinson steal event 514 sorts before Carrington turnover event 513. At 3:49, Harper steal event 540 sorts before Davis turnover event 539. Each prematurely switches the possession flag to Boston, then back to Washington for its matching turnover, splitting a Washington possession in our outcome-group counter. Putting each turnover before its paired steal changes the reconstructed totals from WAS 104/BOS 104 to WAS 102/BOS 104, matching Hoopology. This is verified for the reconstruction; the NBA does not expose the internal calculation behind its separately supplied official 104, so the experiment does not prove that the official total was produced by the same ordering artifact. No official TOV% or possession field was changed.

When the official percentage is unavailable, our existing fallback is TO/(FGA + 0.44 FTA + TO). That estimated denominator is a third definition; it must not be described as the official or Hoopology event-count calculation. This change does not alter TOV% formulas.

Reference methodology: https://hoopologyviz.com/methodology
