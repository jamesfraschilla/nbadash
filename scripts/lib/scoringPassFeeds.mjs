import crypto from 'node:crypto';

// Consume a new earliest-position subscriber; never reuse a consumer group or
// send the NBA key to a redirect/public Stats host. Keep raw tracking off clients.
export async function downloadScoringPassFeeds(gameId, apiKey, fetcher = fetch) {
  if (!/^00\d{8}$/.test(gameId) || !apiKey) throw new Error('NBA game ID and server credential required');
  const response = await fetcher(`https://api.nba.com/v0/api/tracking/game_streams?game_id=${gameId}`, {
    headers: { 'X-NBA-Api-Key': apiKey, Accept: 'application/json' }, signal: AbortSignal.timeout(15000), redirect: 'error',
  });
  if (!response.ok) throw new Error(`Tracking discovery unavailable (${response.status})`);
  const discovery = await response.json();
  const selections = {
    passes: s => /PassEventProcessed$/.test(s.processor_name || ''),
    dribbles: s => /DribbleEvent$/.test(s.processor_name || ''),
    shots: s => /ShotDetailsProcessed$/.test(s.processor_name || ''),
    combined: s => s.stream_name === 'post.game.combined.events' && !s.processor_name,
  };
  const feeds = {}, downloads = {};
  const reads = await Promise.allSettled(Object.entries(selections).map(async ([name, match]) => {
    const stream = discovery.game_streams?.find(s => String(s.game_id) === gameId && match(s));
    const action = stream?.actions?.subscribe_earliest;
    if (!action?.url || action.method !== 'GET') throw new Error(`Tracking ${name} stream unavailable`);
    const url = new URL(action.url, 'https://api.nba.com');
    if (url.origin !== 'https://api.nba.com' || !url.pathname.includes(gameId)) throw new Error('Unexpected tracking URL');
    url.searchParams.set('cgid', `kpi-scoring-passes-${crypto.randomUUID()}`);
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 60000);
    let reader, buffer = '', bytes = 0, reason = 'eof', status;
    const rows = [], digest = crypto.createHash('sha256');
    try {
      const r = await fetcher(url, { headers: { 'X-NBA-Api-Key': apiKey, Accept: 'text/event-stream' }, signal: controller.signal, redirect: 'error' });
      status = r.status;
      if (!r.ok) throw new Error(`Tracking ${name} unavailable (${status})`);
      reader = r.body.getReader(); const decoder = new TextDecoder();
      while (true) {
        let idleTimer;
        const chunk = await Promise.race([reader.read(), new Promise(resolve => { idleTimer = setTimeout(() => resolve({ idle: true }), 5000); })]);
        clearTimeout(idleTimer);
        if (chunk.idle) { reason = 'idle'; break; }
        if (chunk.done) break;
        bytes += chunk.value.byteLength; digest.update(chunk.value);
        if (bytes > 100000000) throw new Error(`Tracking ${name} exceeds bounded read`);
        buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r\n/g, '\n');
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
          const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
          if (!data) continue;
          const envelope = JSON.parse(data), row = envelope.payload ?? envelope;
          if (row != null) rows.push(row);
        }
      }
      // Heartbeat/comments may remain; an unfinished data record is incomplete.
      const trailingBytes = buffer.split('\n').some(l => l.startsWith('data:')) ? buffer.length : 0;
      feeds[name] = rows;
      downloads[name] = { status, reason, bytes, records: rows.length, trailingBytes, sha256: digest.digest('hex'),
        streamId: stream.stream_id, checkedAt: new Date().toISOString() };
    } finally {
      clearTimeout(timer); controller.abort();
      try { await reader?.cancel(); } catch { /* Aborted reader. */ }
    }
  }));
  const failed = reads.find(read => read.status === 'rejected');
  if (failed) throw failed.reason;
  return { feeds, downloads };
}
