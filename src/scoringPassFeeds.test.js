import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadScoringPassFeeds } from '../scripts/lib/scoringPassFeeds.mjs';

const gameId = '0022600358';
function fixture({ foreign = false, truncated = false, invalidJson = false, denied = false } = {}) {
  const calls = [];
  const streams = ['PassEventProcessed', 'DribbleEvent', 'ShotDetailsProcessed', null].map((processor_name, i) => ({
    game_id: gameId, stream_id: `stream-${i}`, processor_name, stream_name: i === 3 ? 'post.game.combined.events' : 'processed',
    actions: { subscribe_earliest: { method: 'GET', url: foreign ? 'https://example.com/untrusted' : `/v1/api/trackingfeed/earliest/${gameId}-stream-${i}` } },
  }));
  const fetcher = async (input, options) => {
    const url = new URL(input); calls.push({ url, options });
    assert.equal(url.origin, 'https://api.nba.com');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['X-NBA-Api-Key'], 'test-only-credential');
    if (url.pathname.endsWith('/game_streams')) return Response.json({ game_streams: streams });
    if (denied) return new Response('', { status: 401 });
    const tail = invalidJson ? 'data: invalid\n\n' : truncated ? 'data: {"partial":' : '';
    return new Response(': heartbeat\n\ndata: {"payload":{"period":1}}\n\ndata: {"period":4}\n\n' + tail);
  };
  return { calls, fetcher };
}

test('tracking reader decodes SSE, fingerprints source bytes and starts a unique earliest consumer for every read', async () => {
  const { calls, fetcher } = fixture();
  for (let i = 0; i < 2; i++) {
    const { feeds, downloads } = await downloadScoringPassFeeds(gameId, 'test-only-credential', fetcher);
    for (const name of ['passes', 'dribbles', 'shots', 'combined']) {
      assert.deepEqual(feeds[name], [{ period: 1 }, { period: 4 }]);
      assert.equal(downloads[name].reason, 'eof');
      assert.equal(downloads[name].trailingBytes, 0);
      assert.match(downloads[name].sha256, /^[a-f0-9]{64}$/);
    }
  }
  const consumers = calls.filter(c => c.url.pathname.includes('/earliest/')).map(c => c.url.searchParams.get('cgid'));
  assert.equal(consumers.length, 8); assert.equal(new Set(consumers).size, 8);
});

test('reader never forwards NBA credentials to a discovery URL on another host', async () => {
  const { calls, fetcher } = fixture({ foreign: true });
  await assert.rejects(downloadScoringPassFeeds(gameId, 'test-only-credential', fetcher), /Unexpected tracking URL/);
  assert.equal(calls.length, 1);
});

test('truncated data remains explicitly incomplete; malformed JSON and unauthorized streams fail', async () => {
  const { fetcher } = fixture({ truncated: true });
  const { downloads } = await downloadScoringPassFeeds(gameId, 'test-only-credential', fetcher);
  assert.ok(downloads.passes.trailingBytes > 0);
  await assert.rejects(downloadScoringPassFeeds(gameId, 'test-only-credential', fixture({ invalidJson: true }).fetcher));
  await assert.rejects(downloadScoringPassFeeds(gameId, 'test-only-credential', fixture({ denied: true }).fetcher), /401/);
});
