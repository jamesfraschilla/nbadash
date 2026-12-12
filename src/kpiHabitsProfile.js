// Explicit group/tag pairs preserve meaning (notably + BOX OUT vs - BOX OUT).
const groups = {
  'Defensive Rebounding': { '+ BOX OUT': 'finishingPossessions.boxOut', '- BOX OUT': 'finishingPossessions.missedBoxOut', DREB: 'finishingPossessions.dreb', 'OPP OREB': 'finishingPossessions.opponentOreb' },
  'Offensive Rebounding': { OREB: 'finishingPossessions.oreb', 'CRASH IMPACT': 'finishingPossessions.crashImpact', STAY: 'finishingPossessions.stay' },
  Rebounding: { OREB: 'finishingPossessions.oreb' },
  'Create and Keep Advantage': { AST: 'creatingAdvantages.assists', SP: 'creatingAdvantages.sp', HA: 'creatingAdvantages.ha', 'DRIVE + KICK': 'creatingAdvantages.paintAndKick', 'SCR / CUT / RS': 'creatingAdvantages.screenCutReshape', 'NEXT ACTION': 'creatingAdvantages.nextAction', 'BAD SPACING': 'creatingAdvantages.poorSpacingError', 'BAD OFF': 'creatingAdvantages.badOff', TO: 'creatingAdvantages.turnovers' },
  'Pass Result': { AST: 'creatingAdvantages.assists', SP: 'creatingAdvantages.sp', HA: 'creatingAdvantages.ha' },
  Result: { TO: 'creatingAdvantages.turnovers' },
  'Disruptions and Ball Pressure': { BLK: 'defensiveActivity.blocks', 'DEF + BP': 'defensiveActivity.deflectionBallPressure', 'BLOW UP': 'defensiveActivity.blowUpPhysicality', 'BAD FOUL': 'defensiveActivity.badFouls', 'POOR COV': 'defensiveActivity.poorCoverage', SCREENED: 'defensiveActivity.gotScreened' },
};
export const HABITS_FIELD = '@habits';
export const HABITS_TAGS = Object.entries(groups).flatMap(([group, tags]) => Object.entries(tags).map(([tag, target]) => ({ tag: `${group} · ${tag}`, target })));
export const habitsTarget = tag => HABITS_TAGS.find(t => t.tag === tag)?.target || '';
export const instanceCode = instance => Object.entries(instance.fields).find(([key]) => key.toLowerCase() === 'code')?.[1]?.[0] || '';
export const isHabitsPlayerInstance = instance => /^#\d+\s+\S/.test(instanceCode(instance)) && !/\sMINUTES$/i.test(instanceCode(instance));
export function habitsTags(instance) {
  return Object.entries(instance.fields).filter(([key]) => Object.hasOwn(groups, key)).flatMap(([group, tags]) => tags.map(tag => `${group} · ${tag}`))
    .filter(tag => habitsTarget(tag) || tag === 'Disruptions and Ball Pressure · BLOW BY / NO STICK');
}

// Copies of the same rebound/turnover can be separately tagged in two groups.
// Collapse only cross-group, same-clock records with overlapping clip intervals;
// preserve separate same-group events (including stopped-clock events).
export function isHabitsDuplicate(a, b) {
  if (!a.validTiming || !b.validTiming || a.player !== b.player || a.target !== b.target || a.period !== b.period || a.seconds !== b.seconds) return false;
  const aGroups = new Set(a.tags.map(t => t.split(' · ')[0]));
  if (b.tags.some(t => aGroups.has(t.split(' · ')[0]))) return false;
  return [a.start, a.end, b.start, b.end].every(Number.isFinite) && Math.max(a.start, b.start) < Math.min(a.end, b.end);
}
