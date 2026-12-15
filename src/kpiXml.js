import { HABITS_FIELD, habitsTarget, habitsTags, isHabitsPlayerInstance, isHabitsDuplicate, instanceCode } from './kpiHabitsProfile.js';
import { KPI_REPORT_SECTIONS } from './kpiReportDefinitions.js';

export const normalizeKpiTag = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const aliases = { defensiveRebound: 'dreb', offensiveRebound: 'oreb', assist: 'assists', assistOpportunity: 'sp', potentialAssist: 'sp', secondaryAssist: 'ha', turnover: 'turnovers', steal: 'steals', block: 'blocks', deflection: 'deflectionBallPressure', deflectionBallPress: 'deflectionBallPressure', ballPress: 'deflectionBallPressure', physicality: 'blowUpPhysicality', blowUp: 'blowUpPhysicality', badFoul: 'badFouls', poorSpacing: 'poorSpacingError' };
export const KPI_XML_TARGETS = KPI_REPORT_SECTIONS.filter(s => s.key !== 'totals').flatMap(s => s.columns.filter(c => !c.emphasis && !c.manual).map(c => ({
  value: `${s.key}.${c.key}`, label: `${s.title} · ${c.label}${c.context ? ` (${c.context})` : ''}`, aliases: [c.key, c.label, ...Object.keys(aliases).filter(k => aliases[k] === c.key)],
})));
export function suggestKpiMetric(tag) {
  if (tag.includes(' · ')) return habitsTarget(tag);
  if (/^[−-]\s*BOX\s*OUT$/i.test(tag.trim())) return 'finishingPossessions.missedBoxOut';
  const matches = KPI_XML_TARGETS.filter(c => c.aliases.some(alias => normalizeKpiTag(alias) === normalizeKpiTag(tag)));
  return matches.length === 1 ? matches[0].value : '';
}

export function xmlGameClock(periodValue, elapsedValue) {
  const period = Number(periodValue);
  const match = /^(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(String(elapsedValue || '').trim());
  if (!Number.isInteger(period) || period < 1 || period > 20 || !match || Number(match[2]) > 59 || Number(match[3]) >= 60) return null;
  const elapsed = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  const length = period <= 4 ? 720 : 300;
  if (elapsed > length) return null;
  const seconds = Math.round((length - elapsed) * 1000) / 1000;
  const [whole, fraction] = String(Number((seconds % 60).toFixed(3))).split('.');
  return { period, seconds, clock: `${Math.floor(seconds / 60)}:${whole.padStart(2, '0')}${fraction ? `.${fraction}` : ''}` };
}

export function decodeKpiXml(buffer) {
  const bytes = new Uint8Array(buffer);
  const encoding = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x3c && bytes[1] === 0) ? 'utf-16le'
    : (bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1] === 0x3c) ? 'utf-16be' : 'utf-8';
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); }
  catch { throw new Error('The XML encoding could not be read. Export UTF-8 or UTF-16 XML.'); }
}
// Habits codes identify the athlete. Unnumbered codes require an exact,
// unique name/surname match in this game's team roster; timeline/team codes
// are never admitted just because they contain KPI labels or a Player field.
function namedHabitsPlayer(instance, roster) {
  const code = normalizeKpiTag(instanceCode(instance));
  if (!code) return undefined;
  const matches = roster.filter(player => [player.name, player.familyName].filter(Boolean).some(name => normalizeKpiTag(name) === code));
  return matches.length === 1 ? matches[0] : undefined;
}
export const kpiImportInstances = (upload, roster = []) => (upload?.metricField === HABITS_FIELD
  ? upload.parsed.instances.filter(instance => isHabitsPlayerInstance(instance) || namedHabitsPlayer(instance, roster)) : upload?.parsed.instances || [])
  .map(instance => {
    const player = upload.metricField === HABITS_FIELD && !isHabitsPlayerInstance(instance) ? namedHabitsPlayer(instance, roster) : undefined;
    const label = player ? player.jersey != null && player.jersey !== '' && player.familyName
      ? `#${player.jersey} ${player.familyName.toUpperCase()}` : player.name : instanceCode(instance);
    return { ...instance, fields: { ...instance.fields, [upload.playerField]: upload.metricField === HABITS_FIELD
      ? [label] : (instance.fields[upload.playerField] || []).filter(name => normalizeKpiTag(name) !== 'charlottehornetsplayer') } };
  })
  .filter(instance => instance.fields[upload.playerField].length);
export const kpiInstanceTags = (instance, metricField) => metricField === HABITS_FIELD ? habitsTags(instance) : instance.fields[metricField] || [];
export const kpiImportNames = (upload, roster = []) => [...new Set(kpiImportInstances(upload, roster).flatMap(i => i.fields[upload.playerField] || []))];

// Supports flat/attribute-based instances and Sportscode label group/text fields.
// Parsing is inert: never inject file markup into the page or resolve entities.
export function parseKpiXml(text) {
  if (typeof text !== 'string' || text.length > 5_000_000) throw new Error('Choose an XML file smaller than 5 MB.');
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('XML entity declarations are not supported.');
  const document = new DOMParser().parseFromString(text, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) throw new Error('The XML is malformed. The previous import has been kept.');
  const nodes = [...document.getElementsByTagName('*')].filter(e => normalizeKpiTag(e.localName) === 'instance');
  if (!nodes.length) throw new Error('No Instance records were found. Upload an event/instance XML export.');
  if (nodes.length > 20000) throw new Error('This preview supports up to 20,000 instances.');
  const fields = new Set();
  const canonicalFields = new Map();
  const instances = nodes.map((node, index) => {
    const values = {};
    const add = (key, value) => {
      key = String(key || '').trim(); value = String(value || '').trim();
      if (!key || !value) return;
      const normalizedKey = normalizeKpiTag(key);
      if (!canonicalFields.has(normalizedKey)) canonicalFields.set(normalizedKey, key);
      key = canonicalFields.get(normalizedKey);
      fields.add(key);
      values[key] = [...new Set([...(values[key] || []), value])];
    };
    for (const attr of node.attributes) add(attr.localName, attr.value);
    for (const child of node.getElementsByTagName('*')) {
      if (normalizeKpiTag(child.localName) === 'label') {
        const parts = [...child.children];
        const group = parts.find(e => normalizeKpiTag(e.localName) === 'group')?.textContent;
        const value = parts.find(e => ['text', 'value'].includes(normalizeKpiTag(e.localName)))?.textContent;
        if (group && value) add(group, value);
      } else if (!child.children.length && !['group', 'text'].includes(normalizeKpiTag(child.localName))) add(child.localName, child.textContent);
    }
    const get = key => Object.entries(values).find(([name]) => normalizeKpiTag(name) === key)?.[1]?.[0];
    const timing = xmlGameClock(get('period'), get('gametime'));
    const numeric = key => { const value = get(key); return value != null && Number.isFinite(Number(value)) ? Number(value) : undefined; };
    return { id: `xml-${index}`, fields: values, timing, start: numeric('start'), end: numeric('end') };
  });
  const fieldNames = [...fields];
  const pick = options => options.map(option => fieldNames.find(f => normalizeKpiTag(f) === option)).find(Boolean) || '';
  const playerField = pick(['player', 'playername', 'athlete', 'name']);
  const habits = ['Defensive Rebounding', 'Create and Keep Advantage', 'Disruptions and Ball Pressure'].filter(group => fieldNames.includes(group)).length >= 2 && instances.some(isHabitsPlayerInstance);
  const metricField = habits ? HABITS_FIELD : pick(['stat', 'metric', 'kpi', 'code', 'category']);
  const gameIds = [...new Set([...instances.flatMap(i => Object.entries(i.fields).filter(([k]) => normalizeKpiTag(k) === 'gameid').flatMap(([, v]) => v)),
    ...[...document.getElementsByTagName('*')].flatMap(e => [
      ...(normalizeKpiTag(e.localName) === 'gameid' ? [e.textContent.trim()] : []),
      ...[...e.attributes].filter(a => normalizeKpiTag(a.localName) === 'gameid').map(a => a.value.trim()),
    ]),
  ].filter(Boolean))];
  return { instances, fieldNames, playerField, metricField, gameIds, profile: habits ? 'habits' : undefined };
}

export function kpiRoster(game, teamId) {
  const side = ['home', 'away'].find(s => String(game?.[`${s}Team`]?.teamId) === String(teamId || '1610612764')
    || (!teamId && game?.[`${s}Team`]?.teamTricode === 'WAS'));
  return (game?.boxScore?.[side]?.players || []).map(p => ({ id: String(p.personId),
    name: [p.firstName, p.familyName].filter(Boolean).join(' ') || p.fullName || p.name || p.nameI || String(p.personId),
    jersey: p.jerseyNum, familyName: p.familyName, minutes: p.minutes }));
}
export function matchKpiPlayer(name, roster) {
  const normalized = normalizeKpiTag(name);
  const matches = roster.filter(p => [p.name, p.jersey != null && p.familyName ? `#${p.jersey} ${p.familyName}` : ''].filter(Boolean).some(n => normalizeKpiTag(n) === normalized));
  return matches.length === 1 ? matches[0].id : '';
}

export function buildXmlKpiReport(upload, game) {
  if (!upload) return {};
  const { playerField, metricField, mappings = {}, playerMappings = {} } = upload;
  const roster = kpiRoster(game);
  const instances = kpiImportInstances(upload, roster);
  const names = kpiImportNames(upload, roster);
  const report = { xmlEvents: [] };
  for (const section of KPI_REPORT_SECTIONS) report[section.key] = { rows: names.map((player, index) => ({ id: `xml-player-${index}`, player,
    nbaPlayerId: Object.hasOwn(playerMappings, player) ? playerMappings[player] : matchKpiPlayer(player, roster), values: {} })), totals: {} };
  const mappedTargets = new Set();
  if (metricField === HABITS_FIELD) {
    // A recognized full-game Habits export is a complete count source for these
    // tags: absence means zero, unlike an arbitrary partial XML preview.
    for (const tag of instances.flatMap(i => kpiInstanceTags(i, metricField))) {
      const target = mappings[tag] ?? suggestKpiMetric(tag);
      if (target) mappedTargets.add(target);
    }
    for (const target of ['finishingPossessions.boxOut', 'finishingPossessions.missedBoxOut', 'finishingPossessions.opponentOreb', 'finishingPossessions.crashImpact', 'finishingPossessions.stay', 'creatingAdvantages.paintAndKick', 'creatingAdvantages.screenCutReshape', 'creatingAdvantages.nextAction', 'creatingAdvantages.poorSpacingError', 'creatingAdvantages.badOff', 'defensiveActivity.deflectionBallPressure', 'defensiveActivity.blowUpPhysicality', 'defensiveActivity.badFouls', 'defensiveActivity.poorCoverage', 'defensiveActivity.gotScreened', 'defensiveActivity.blowByNoStick']) mappedTargets.add(target);
  }
  for (const instance of instances) {
    const tags = kpiInstanceTags(instance, metricField);
    const targets = [...new Set(tags.map(tag => mappings[tag] ?? suggestKpiMetric(tag)).filter(target => KPI_XML_TARGETS.some(t => t.value === target)))];
    for (const target of targets) {
      mappedTargets.add(target);
      const [section, key] = target.split('.');
      for (const player of instance.fields[playerField] || []) {
        const row = report[section].rows.find(r => r.player === player);
        if (!row) continue;
        const event = { ...instance.timing, start: instance.start, end: instance.end, tags: tags.filter(tag => (mappings[tag] ?? suggestKpiMetric(tag)) === target), id: `${instance.id}:${player}:${target}`, instanceId: instance.id, player, target,
          nbaPlayerId: row.nbaPlayerId, validTiming: Boolean(instance.timing), description: tags.join(' · ') };
        const duplicate = metricField === HABITS_FIELD && report.xmlEvents.find(prior => isHabitsDuplicate(prior, event));
        if (duplicate) { duplicate.tags.push(...event.tags); continue; }
        row.values[key] = (row.values[key] || 0) + 1;
        report.xmlEvents.push(event);
      }
    }
  }
  for (const target of mappedTargets) {
    const [section, key] = target.split('.');
    for (const row of report[section].rows) row.values[key] ??= 0;
    const explicit = report[section].rows.filter(row => row.values[key] !== undefined);
    report[section].totals[key] = explicit.length ? explicit.reduce((sum, row) => sum + row.values[key], 0) : undefined;
  }
  return report;
}
