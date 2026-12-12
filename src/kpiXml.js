import { KPI_REPORT_SECTIONS } from './kpiReportDefinitions.js';

export const normalizeKpiTag = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const aliases = { defensiveRebound: 'dreb', offensiveRebound: 'oreb', assist: 'assists', assistOpportunity: 'sp', potentialAssist: 'sp', secondaryAssist: 'ha', turnover: 'turnovers', steal: 'steals', block: 'blocks', deflection: 'deflectionBallPressure', ballPress: 'deflectionBallPressure', physicality: 'blowUpPhysicality', blowUp: 'blowUpPhysicality', badFoul: 'badFouls', poorSpacing: 'poorSpacingError' };
export const KPI_XML_TARGETS = KPI_REPORT_SECTIONS.filter(s => s.key !== 'totals').flatMap(s => s.columns.filter(c => !c.emphasis).map(c => ({
  value: `${s.key}.${c.key}`, label: `${s.title} · ${c.label}${c.context ? ` (${c.context})` : ''}`, aliases: [c.key, c.label, ...Object.keys(aliases).filter(k => aliases[k] === c.key)],
})));
export function suggestKpiMetric(tag) {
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
    return { id: `xml-${index}`, fields: values, timing };
  });
  const fieldNames = [...fields];
  const pick = options => options.map(option => fieldNames.find(f => normalizeKpiTag(f) === option)).find(Boolean) || '';
  const playerField = pick(['player', 'playername', 'athlete', 'name']);
  const metricField = pick(['stat', 'metric', 'kpi', 'code', 'category']);
  const gameIds = [...new Set([...instances.flatMap(i => Object.entries(i.fields).filter(([k]) => normalizeKpiTag(k) === 'gameid').flatMap(([, v]) => v)),
    ...[...document.getElementsByTagName('*')].flatMap(e => [
      ...(normalizeKpiTag(e.localName) === 'gameid' ? [e.textContent.trim()] : []),
      ...[...e.attributes].filter(a => normalizeKpiTag(a.localName) === 'gameid').map(a => a.value.trim()),
    ]),
  ].filter(Boolean))];
  return { instances, fieldNames, playerField, metricField, gameIds };
}

export function kpiRoster(game, teamId) {
  const side = ['home', 'away'].find(s => String(game?.[`${s}Team`]?.teamId) === String(teamId || '1610612764')
    || (!teamId && game?.[`${s}Team`]?.teamTricode === 'WAS'));
  return (game?.boxScore?.[side]?.players || []).map(p => ({ id: String(p.personId),
    name: [p.firstName, p.familyName].filter(Boolean).join(' ') || p.fullName || p.name || p.nameI || String(p.personId),
    jersey: p.jerseyNum, familyName: p.familyName }));
}
export function matchKpiPlayer(name, roster) {
  const normalized = normalizeKpiTag(name);
  const matches = roster.filter(p => [p.name, p.jersey != null && p.familyName ? `#${p.jersey} ${p.familyName}` : ''].filter(Boolean).some(n => normalizeKpiTag(n) === normalized));
  return matches.length === 1 ? matches[0].id : '';
}

export function buildXmlKpiReport(upload, game) {
  if (!upload) return {};
  const { parsed, playerField, metricField, mappings = {}, playerMappings = {} } = upload;
  const roster = kpiRoster(game);
  const names = [...new Set(parsed.instances.flatMap(i => i.fields[playerField] || []))];
  const report = { xmlEvents: [] };
  for (const section of KPI_REPORT_SECTIONS) report[section.key] = { rows: names.map((player, index) => ({ id: `xml-player-${index}`, player,
    nbaPlayerId: Object.hasOwn(playerMappings, player) ? playerMappings[player] : matchKpiPlayer(player, roster), values: {} })), totals: {} };
  const mappedTargets = new Set();
  for (const instance of parsed.instances) {
    const targets = [...new Set((instance.fields[metricField] || []).map(tag => mappings[tag] ?? suggestKpiMetric(tag)).filter(target => KPI_XML_TARGETS.some(t => t.value === target)))];
    for (const target of targets) {
      mappedTargets.add(target);
      const [section, key] = target.split('.');
      for (const player of instance.fields[playerField] || []) {
        const row = report[section].rows.find(r => r.player === player);
        if (!row) continue;
        row.values[key] = (row.values[key] || 0) + 1;
        report.xmlEvents.push({ ...instance.timing, id: `${instance.id}:${player}:${target}`, instanceId: instance.id, player, target,
          nbaPlayerId: row.nbaPlayerId, validTiming: Boolean(instance.timing), description: (instance.fields[metricField] || []).join(' · ') });
      }
    }
  }
  for (const target of mappedTargets) {
    const [section, key] = target.split('.');
    for (const row of report[section].rows) row.values[key] ??= 0;
    report[section].totals[key] = report[section].rows.reduce((sum, row) => sum + row.values[key], 0);
  }
  return report;
}
