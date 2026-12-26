import crypto from 'node:crypto';

export async function downloadKickaheadPasses(gameId, apiKey, { fetcher = fetch, wait = ms => new Promise(r => setTimeout(r, ms)), maxArchiveWaitMs = 180000 } = {}) {
  if (!/^00\d{8}$/.test(gameId) || !apiKey) throw new Error('NBA game ID and server credential required');
  const safeUrl = (value, prefix) => {
    const u = new URL(value, 'https://api.nba.com');
    if (u.origin !== 'https://api.nba.com' || !u.pathname.startsWith(prefix)) throw new Error('Unexpected NBA tracking action');
    return u;
  };
  const json = async (url, method = 'GET') => {
    const r = await fetcher(url, { method, headers: { 'X-NBA-Api-Key': apiKey, Accept: 'application/json' }, signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!r.ok) throw new Error(`NBA pass archive unavailable (${r.status})`);
    return r.json();
  };
  const discoveryUrl = new URL('https://api.nba.com/v0/api/tracking/game_streams');
  discoveryUrl.searchParams.set('game_id', gameId);
  const discovery = await json(discoveryUrl);
  const stream = discovery.game_streams?.find(s => String(s.game_id) === gameId && /PassEventProcessed$/.test(s.processor_name || ''));
  if (!stream) throw new Error('Processed NBA pass stream unavailable');
  let action = stream.actions?.subscribe_earliest, retrievalId = null;
  if (!action?.url) {
    const retrieve = stream.actions?.retrieve;
    if (retrieve?.method !== 'POST' || !retrieve.url?.includes(gameId)) throw new Error('NBA pass archive cannot be retrieved');
    const request = await json(safeUrl('https://api.nba.com/v0/api/tracking' + retrieve.url, '/v0/api/tracking/game_streams/'), 'POST');
    retrievalId = request.stream_retrieval?.id;
    if (!request.url || !retrievalId || String(request.stream_retrieval?.game_id) !== gameId) throw new Error('Archive retrieval identity mismatch');
    const statusUrl = safeUrl('https://api.nba.com/v0/api/tracking' + request.url, '/v0/api/tracking/game_streams/');
    for (let elapsed = 0; elapsed <= maxArchiveWaitMs; elapsed += 5000) {
      const state = await json(statusUrl);
      if (String(state.stream_retrieval?.game_id) !== gameId || state.stream_retrieval?.id !== retrievalId) throw new Error('Archive status identity mismatch');
      if (['timed_out', 'expired', 'failed'].includes(state.stream_retrieval?.status)) throw new Error('NBA pass archive retrieval did not complete');
      action = state.game_stream?.actions?.subscribe_earliest;
      if (['processing', 'finished'].includes(state.stream_retrieval?.status) && action?.url) break;
      if (elapsed === maxArchiveWaitMs) throw new Error('NBA pass archive is still pending');
      await wait(5000);
    }
  }
  if (action?.method !== 'GET' || !action.url) throw new Error('NBA pass stream is not ready');
  const url = safeUrl(action.url, '/v1/api/trackingfeed/earliest/');
  url.searchParams.set('cgid', 'dashboard-kickaheads-' + crypto.randomUUID());
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 45000);
  let reader, buffer = '', bytes = 0, reason = 'eof';
  const passes = [], digest = crypto.createHash('sha256');
  try {
    const response = await fetcher(url, { headers: { 'X-NBA-Api-Key': apiKey, Accept: 'text/event-stream' }, signal: controller.signal, redirect: 'error' });
    if (!response.ok) throw new Error(`NBA pass feed unavailable (${response.status})`);
    reader = response.body.getReader(); const decoder = new TextDecoder();
    while (true) {
      let idle;
      const next = await Promise.race([reader.read(), new Promise(resolve => { idle = setTimeout(() => resolve({ idle: true }), 5000); })]);
      clearTimeout(idle);
      if (next.idle) { reason = 'idle'; break; }
      if (next.done) break;
      bytes += next.value.byteLength; digest.update(next.value);
      if (bytes > 25000000) throw new Error('NBA pass feed exceeds bounded read');
      buffer += decoder.decode(next.value, { stream: true }).replace(/\r\n/g, '\n');
      let end;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
        if (!data) continue;
        const envelope = JSON.parse(data); passes.push(envelope.payload ?? envelope);
      }
    }
    return { passes, download: { status: 200, reason, bytes, records: passes.length,
      trailingBytes: buffer.split('\n').some(l => l.startsWith('data:')) ? buffer.length : 0,
      sha256: digest.digest('hex'), streamId: stream.stream_id, retrievalId, checkedAt: new Date().toISOString() } };
  } finally {
    clearTimeout(timer); controller.abort();
    try { await reader?.cancel(); } catch { /* An aborted idle subscriber is expected. */ }
  }
}
