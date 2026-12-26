import { classifyKickaheads, KICKAHEAD_RULE, KICKAHEAD_VERSION } from '../_shared/kickaheads.js';

// A bounded earliest-position replay, never a latest-only partial game. Live
// evidence stays in memory and cannot overwrite the verified final-game cache.
export function createLiveKickaheadReport(game, passes, evidence) {
  if (![2, 3].includes(Number(game.gameStatus)) || !Number.isInteger(game.period) || game.period < 1
      || !evidence?.fromStart || !evidence.caughtUp || evidence.trailingBytes || evidence.records !== passes.length) return null;
  const result = classifyKickaheads(game, passes);
  if (!result.coverage.completedPasses || result.coverage.invalidPasses) return null;
  const teams = {};
  for (const side of ['home', 'away']) {
    const id = String(game[`${side}Team`]?.teamId), periods = {};
    for (let period = 1; period <= game.period; period++) {
      // The active quarter can start with zero passes. Every completed quarter
      // must have evidence for both teams, including immediately after final.
      if ((period < game.period || Number(game.gameStatus) === 3)
          && !result.passes.some(p => p.teamId === id && p.period === period)) return null;
      periods[period] = result.events.filter(e => String(e.teamId) === id && e.period === period).length;
    }
    teams[id] = { total: Object.values(periods).reduce((sum, n) => sum + n, 0), periods };
  }
  return { gameId: String(game.gameId), version: KICKAHEAD_VERSION, source: 'nba-tracking-kickaheads', provisional: true,
    checkedAt: evidence.checkedAt, rule: KICKAHEAD_RULE, teams, events: result.events, coverage: result.coverage };
}

export async function readLiveKickaheadPasses(gameId, apiKey, fetcher = fetch, { timeoutMs = 10000, idleMs = 2000 } = {}) {
  if (!/^00\d{8}$/.test(String(gameId)) || !apiKey) return null;
  const started = Date.now(), controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let reader;
  try {
    const options = { headers: { 'X-NBA-Api-Key': apiKey, Accept: 'application/json' }, redirect: 'error', signal: controller.signal };
    const response = await fetcher(`https://api.nba.com/v0/api/tracking/game_streams?game_id=${gameId}`, options);
    if (!response.ok) return null;
    const discovery = await response.json();
    const stream = discovery.game_streams?.find(s => String(s.game_id) === String(gameId) && /PassEventLive$/.test(s.processor_name || ''));
    const action = stream?.actions?.subscribe_earliest;
    if (action?.method !== 'GET' || !action.url) return null;
    const url = new URL(action.url, 'https://api.nba.com');
    if (url.origin !== 'https://api.nba.com' || !url.pathname.startsWith('/v1/api/trackingfeed/earliest/')
        || !url.pathname.includes(gameId)) return null;
    url.searchParams.set('cgid', 'dashboard-live-kickaheads-' + crypto.randomUUID());
    const feed = await fetcher(url, { ...options, headers: { ...options.headers, Accept: 'text/event-stream' } });
    if (!feed.ok || !feed.body) return null;
    reader = feed.body.getReader();
    const decoder = new TextDecoder(), passes = [], offsets = new Map();
    let buffer = '', bytes = 0, caughtUp = false;
    while (!caughtUp) {
      let idle;
      // Subscribing can take several seconds before its first record. An empty
      // subscription or initial heartbeat is never interpreted as zero passes.
      const next = passes.length ? await Promise.race([reader.read(), new Promise(resolve => { idle = setTimeout(() => resolve({ idle: true }), idleMs); })]) : await reader.read();
      clearTimeout(idle);
      if (next.idle || next.done) { caughtUp = passes.length > 0; break; }
      bytes += next.value.byteLength;
      if (bytes > 25000000) return null;
      buffer += decoder.decode(next.value, { stream: true });
      let end;
      while ((end = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const delimiter = /^\r\n/.test(buffer.slice(end)) ? 4 : 2;
        const block = buffer.slice(0, end); buffer = buffer.slice(end + delimiter);
        const lines = block.split(/\r?\n/);
        const raw = lines.filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
        if (!raw) continue;
        const field = name => lines.find(l => l.startsWith(`:${name}:`))?.slice(name.length + 2).trim();
        const partition = field('partition'), offset = Number(field('offset'));
        if (partition == null || !/^\d+$/.test(field('offset') || '')) return null;
        // Refuse a retained tail, gaps, duplicate frames or mixed replay order.
        if (offset !== (offsets.has(partition) ? offsets.get(partition) + 1 : 0)) return null;
        offsets.set(partition, offset);
        const envelope = JSON.parse(raw); passes.push(envelope.payload ?? envelope);
        if (Number(field('sourceTimestamp')) >= started) caughtUp = true;
      }
    }
    const trailingBytes = buffer.split(/\r?\n/).some(l => l.startsWith('data:')) ? buffer.length : 0;
    return { passes, evidence: { fromStart: offsets.size > 0, caughtUp, records: passes.length, trailingBytes,
      checkedAt: new Date().toISOString(), streamId: stream.stream_id } };
  } finally {
    clearTimeout(timer); controller.abort();
    try { await reader?.cancel(); } catch { /* Closing an idle subscription is expected. */ }
  }
}

export function createLiveKickaheadLoader({ read = readLiveKickaheadPasses, now = Date.now } = {}) {
  const cache = new Map();
  return async (game, apiKey, fetcher = fetch) => {
    const id = String(game.gameId);
    let entry = cache.get(id);
    if (!entry) {
      if (cache.size >= 16) cache.delete(cache.keys().next().value);
      entry = { at: 0, data: null, pending: null }; cache.set(id, entry);
    }
    if (now() - entry.at >= 10000 && !entry.pending) {
      entry.pending = (async () => {
        try {
          const data = await read(id, apiKey, fetcher);
          if (data && createLiveKickaheadReport(game, data.passes, data.evidence)) entry.data = data;
        } catch { /* Leave the last valid prefix intact during a source outage. */ }
        finally { entry.at = now(); }
      })();
    }
    if (entry.pending) { await entry.pending; entry.pending = null; }
    const data = entry.data;
    if (!data || now() - Date.parse(data.evidence.checkedAt) > 60000) return null;
    return createLiveKickaheadReport(game, data.passes, data.evidence);
  };
}
export const fetchLiveKickaheads = createLiveKickaheadLoader();
