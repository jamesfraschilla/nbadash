// Transcribed from the user's reference tables; mathematical fixtures only.
// Production still requires the specified NBA source for HA and other NBA counts.
const samples = [
  ['YOUNG', [71,4,3,0,0,63,0,0,3], [85,13,9,1,4,1,0,0,0,0], [92,0,0,1,0,0,2,3,0], ['0.08','0.80','-0.04','0.84']],
  ['DAVIS', [71,10,7,1,1,59,2,3,0], [89,4,2,0,1,19,1,0,1,3], [91,0,4,5,0,0,0,5,0], ['0.33','0.28','0.13','0.75']],
  ['SARR', [64,4,4,1,1,51,1,3,2], [67,1,1,0,0,10,4,1,0,1], [83,0,7,0,1,0,0,0,0], ['0.15','0.21','0.27','0.62']],
  ['GEORGE', [75,5,5,0,1,66,2,1,0], [89,4,9,1,1,5,0,0,0,5], [98,0,5,2,2,1,0,6,0], ['0.19','0.21','0.11','0.52']],
  ['DYBANTSA', [74,9,1,1,1,64,1,2,3], [93,2,8,0,1,2,0,1,1,1], [95,0,1,2,0,1,3,9,0], ['0.19','0.22','-0.09','0.31']],
  ['MIDDLETON', [31,3,2,0,0,31,0,0,0], [39,1,1,0,0,3,0,0,0,2], [47,0,0,0,0,1,0,1,0], ['0.18','0.00','-0.06','0.11']],
  ['JOHNSON', [37,0,0,1,0,35,1,1,1], [51,0,2,0,0,1,1,1,0,1], [55,0,0,1,1,1,0,3,0], ['0.03','0.02','-0.05','0.00']],
  ['COULIBALY', [52,1,1,2,1,38,0,0,1], [53,1,0,0,0,4,0,1,0,0], [72,0,1,2,1,0,0,13,0], ['-0.02','0.11','-0.10','-0.01']],
  ['RILEY', [30,1,1,1,0,28,0,0,2], [44,1,1,0,0,1,0,0,0,1], [42,0,0,1,0,1,1,4,0], ['0.00','0.05','-0.14','-0.10']],
];
const keys = {
  finishingPossessions: ['defShotAttempts','dreb','boxOut','opponentOreb','missedBoxOut','offShotAttempts','oreb','crashImpact','stay'],
  creatingAdvantages: ['possessions','assists','sp','ha','paintAndKick','screenCutReshape','nextAction','poorSpacingError','badOff','turnovers'],
  defensiveActivity: ['possessions','steals','blocks','deflectionBallPressure','blowUpPhysicality','badFouls','poorCoverage','gotScreened','blowByNoStick'],
};
export function kpiReferenceReport() {
  const report = { totals: { rows: samples.map(([player]) => ({ id: player, player, values: {} })) } };
  for (const [index, [section, fields]] of Object.entries(keys).entries()) report[section] = { rows: samples.map(sample => ({ id: sample[0], player: sample[0], values: Object.fromEntries(fields.map((key, i) => [key, sample[index + 1][i]])) })) };
  return { report, expected: Object.fromEntries(samples.map(sample => [sample[0], sample[4]])) };
}
