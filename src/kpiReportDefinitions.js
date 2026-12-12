const col = (key, label, options = {}) => ({ key, label, ...options });

// Layout and published header weights only. XML mapping and calculations are
// intentionally separate; no sample players, game values or formulas are seeded.
export const KPI_REPORT_SECTIONS = [
  {
    key: "finishingPossessions", title: "Finishing Possessions",
    columns: [
      col("defShotAttempts", "Shot Att #", { context: "Defense", manual: true }),
      col("dreb", "DREB", { weight: "+3" }),
      col("boxOut", "Box Out", { weight: "+1" }),
      col("opponentOreb", "Opp OREB", { weight: "−2" }),
      col("missedBoxOut", "Missed Box Out", { weight: "−1" }),
      col("defTotal", "Def Total", { emphasis: "score" }),
      col("defRatingPerAttempt", "Def Rating / Attempt", { emphasis: "rating" }),
      col("offShotAttempts", "Shot Att #", { context: "Offense", manual: true }),
      col("oreb", "OREB", { weight: "+4" }),
      col("crashImpact", "Crash Impact", { weight: "+1" }),
      col("stay", "Stay", { weight: "−1" }),
      col("offTotal", "Off Total", { emphasis: "score" }),
      col("offRatingPerAttempt", "Off Rating / Attempt", { emphasis: "rating" }),
      col("totalRebScore", "Total Reb Score", { emphasis: "score" }),
    ],
  },
  {
    key: "creatingAdvantages", title: "Creating Advantages", subtitle: "Create & Keep Advantage",
    columns: [
      col("possessions", "Poss #", { manual: true }),
      col("assists", "Assist", { weight: "+3" }),
      col("sp", "SP", { weight: "+2" }),
      col("ha", "HA", { weight: "+2" }),
      col("paintAndKick", "Paint & Kick", { weight: "+2" }),
      col("screenCutReshape", "Screen / Cut / Reshape", { weight: "+1" }),
      col("nextAction", "Next Action", { weight: "+1" }),
      col("poorSpacingError", "Poor Spacing Error", { weight: "−1" }),
      col("badOff", "Bad Off", { weight: "−1" }),
      col("turnovers", "TO", { weight: "−4" }),
      col("totalScore", "Total Score", { emphasis: "score" }),
      col("ratingPerPossession", "Rating / Possession", { emphasis: "rating" }),
    ],
  },
  {
    key: "defensiveActivity", title: "Defensive Activity", subtitle: "Make Them Feel Us",
    columns: [
      col("possessions", "Poss #", { manual: true }),
      col("steals", "Steal", { weight: "+4" }),
      col("blocks", "Block", { weight: "+3" }),
      col("deflectionBallPressure", "Deflection / Ball Press", { weight: "+1" }),
      col("blowUpPhysicality", "Blow Up / Physicality", { weight: "+1" }),
      col("badFouls", "Bad Foul", { weight: "−2" }),
      col("poorCoverage", "Poor Coverage", { weight: "−1" }),
      col("gotScreened", "Got Screened", { weight: "−1" }),
      col("nsb", "NSB", { weight: "−1" }),
      col("totalScore", "Total Score", { emphasis: "score" }),
      col("ratingPerPossession", "Rating / Possession", { emphasis: "rating" }),
    ],
  },
  {
    key: "totals", title: "Totals",
    columns: [
      col("finishPossessions", "Finish Possessions", { emphasis: "rating" }),
      col("createAndKeepAdvantage", "Create & Keep Advantage", { emphasis: "rating" }),
      col("makeThemFeelUs", "Make Them Feel Us", { emphasis: "rating" }),
      col("totalRating", "Total Rating", { emphasis: "score" }),
    ],
  },
];
