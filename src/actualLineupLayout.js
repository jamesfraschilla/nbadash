const normalized = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const parts = cell => String(cell || "").split("/").map(normalized).filter(Boolean);
function positionRank(position) {
  const text = String(position || "").toUpperCase();
  if (/PG|POINT/.test(text)) return 0;
  if (/SG|SHOOTING/.test(text)) return 1;
  if (/SF|SMALL/.test(text)) return 2;
  if (/PF|POWER/.test(text)) return 3;
  if (text === "C" || /CENTER/.test(text)) return 4;
  if (/G/.test(text) && /F/.test(text)) return 1.8;
  if (/C/.test(text) && /F/.test(text)) return 3.5;
  if (/G|GUARD/.test(text)) return 0.8;
  if (/F|FORWARD/.test(text)) return 2.8;
  return 2;
}
export function orderActualLineup(actual, { scriptedRow = [], scriptedPlayers = [], depthChart = [], quarterRows = [], roster = [], previous = [] } = {}) {
  const preferences = actual.map(player => {
    const metadata = [...scriptedPlayers, ...roster].filter(candidate => String(candidate.personId) === String(player.personId));
    const aliases = new Set([player, ...metadata].flatMap(item => [item.name, item.nameI, item.fullName, item.display, [item.firstName, item.familyName].filter(Boolean).join(" ")]).map(normalized).filter(Boolean));
    const match = cell => parts(cell).some(name => aliases.has(name));
    const exact = scriptedRow.findIndex(match);
    const depth = depthChart.flatMap(row => row.map((cell, index) => match(cell) ? index : -1)).filter(index => index >= 0);
    const scripted = quarterRows.flatMap(row => row.map((cell, index) => match(cell) ? index : -1)).filter(index => index >= 0);
    const typical = depth.length ? depth.reduce((a, b) => a + b, 0) / depth.length : scripted.length ? scripted.reduce((a, b) => a + b, 0) / scripted.length : positionRank(metadata.find(item => item.position)?.position || player.position);
    return { exact, typical, previous: previous.findIndex(item => String(item.personId) === String(player.personId)) };
  });
  let best = actual, bestCost = Infinity;
  const visit = (order, remaining, cost) => {
    if (!remaining.length) { if (cost < bestCost) { bestCost = cost; best = order.map(index => actual[index]); } return; }
    const slot = order.length;
    for (const index of remaining) {
      const pref = preferences[index];
      const nextCost = cost + (pref.exact >= 0 ? Math.abs(slot - pref.exact) * 100 : Math.abs(slot - pref.typical) * 5)
        + (pref.previous >= 0 ? Math.abs(slot - pref.previous) : 0);
      if (nextCost <= bestCost) visit([...order, index], remaining.filter(value => value !== index), nextCost);
    }
  };
  visit([], actual.map((_, index) => index), 0);
  return best;
}
export function actualStintGeometry(stint, periodMinutes) {
  const total = periodMinutes * 60;
  return { top: (total - stint.start) / total * 100, height: (stint.start - stint.end) / total * 100 };
}
