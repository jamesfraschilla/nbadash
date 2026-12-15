const col = (key, label, options = {}) => ({ key, label, ...options });

// Shared headers and scoring weights. Calculation logic is in kpiCalculations.js;
// no sample players or game values are seeded.
export const KPI_REPORT_SECTIONS = [
  {
    key: "finishingPossessions", title: "Finishing Possessions",
    columns: [
      col("defShotAttempts", "Shot Att #", { context: "Defense", manual: true }),
      col("dreb", "DREB", { weight: "+3" }),
      col("boxOut", "Box Out", { weight: "+1" }),
      col("opponentOreb", "Opp OREB", { weight: "−2" }),
      col("missedBoxOut", "Missed Box Out", { weight: "−1" }),
      col("defTotal", "Def Total", { emphasis: "score", calculation: "3 × DREB + Box Out − 2 × Opp OREB − Missed Box Out." }),
      col("defRatingPerAttempt", "Def Rating / Attempt", { shortLabel: "Def Rating / Att", emphasis: "rating", calculation: "Def Total divided by defensive Shot Att #." }),
      col("offShotAttempts", "Shot Att #", { context: "Offense", manual: true }),
      col("oreb", "OREB", { weight: "+4" }),
      col("crashImpact", "Crash Impact", { weight: "+1" }),
      col("stay", "Stay", { weight: "−1" }),
      col("offTotal", "Off Total", { emphasis: "score", calculation: "4 × OREB + Crash Impact − Stay." }),
      col("offRatingPerAttempt", "Off Rating / Attempt", { shortLabel: "Off Rating / Att", emphasis: "rating", calculation: "Off Total divided by offensive Shot Att #." }),
      col("totalRebScore", "Total Reb Score", { emphasis: "score", calculation: "Average of the defensive and offensive ratings per attempt." }),
    ],
  },
  {
    key: "creatingAdvantages", title: "Creating Advantages", subtitle: "Create & Keep Advantage",
    columns: [
      col("possessions", "Poss #", { manual: true }),
      col("assists", "Assist", { weight: "+3" }),
      col("sp", "SP", { weight: "+2", calculation: "Scoring passes: primary missed-FG and FT opportunities (≤1 dribble, ≤2.5 seconds), plus their secondary passes (≤1 second). Made-FG assists and hockey assists stay in AST and HA." }),
      col("ha", "HA", { weight: "+2" }),
      col("paintAndKick", "Paint & Kick", { weight: "+2" }),
      col("screenCutReshape", "Screen / Cut / Reshape", { shortLabel: "Scr / Cut / RS", weight: "+1" }),
      col("nextAction", "Next Action", { weight: "+1" }),
      col("poorSpacingError", "Poor Spacing Error", { weight: "−1" }),
      col("badOff", "Bad Off", { weight: "−1" }),
      col("turnovers", "TO", { weight: "−4" }),
      col("totalScore", "Total Score", { emphasis: "score", calculation: "Sum of the counts using the displayed column weights." }),
      col("ratingPerPossession", "Rating / Possession", { shortLabel: "Rating / Poss", emphasis: "rating", calculation: "Total Score divided by Poss #." }),
    ],
  },
  {
    key: "defensiveActivity", title: "Defensive Activity", subtitle: "Make Them Feel Us",
    columns: [
      col("possessions", "Poss #", { manual: true }),
      col("steals", "Steal", { weight: "+4" }),
      col("blocks", "Block", { weight: "+3" }),
      col("deflectionBallPressure", "Deflections", { shortLabel: "Defl.", weight: "+1" }),
      col("blowUpPhysicality", "Blow Up / Physicality", { shortLabel: "Blow Up / Phys.", weight: "+1" }),
      col("badFouls", "Bad Foul", { weight: "−2" }),
      col("poorCoverage", "Poor Coverage", { weight: "−1" }),
      col("gotScreened", "Got Screened", { weight: "−1" }),
      col("blowByNoStick", "Blow By / No Stick", { shortLabel: "Blow By / No Stick", weight: "−1" }),
      col("totalScore", "Total Score", { emphasis: "score", calculation: "Sum of the counts using the displayed column weights." }),
      col("ratingPerPossession", "Rating / Possession", { shortLabel: "Rating / Poss", emphasis: "rating", calculation: "Total Score divided by Poss #." }),
    ],
  },
  {
    key: "totals", title: "Totals",
    columns: [
      col("finishPossessions", "Finishing Possessions", { emphasis: "rating" }),
      col("createAndKeepAdvantage", "Creating Advantages", { emphasis: "rating" }),
      col("makeThemFeelUs", "Defensive Physicality", { emphasis: "rating" }),
      col("totalRating", "Total Rating", { emphasis: "score", calculation: "Sum of the three category ratings, using full precision before rounding." }),
    ],
  },
];
