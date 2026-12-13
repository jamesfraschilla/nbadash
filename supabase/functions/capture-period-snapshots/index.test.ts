import { assertEquals } from 'jsr:@std/assert';
import { handleRequest, authorizeCapture } from './index.ts';
Deno.test('live capture rejects anonymous and regular-user requests before data access', async () => {
  const before = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const beforeUrl = Deno.env.get('SUPABASE_URL'); Deno.env.set('SUPABASE_URL', 'https://fixture.invalid');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-service-secret');
  try {
    for (const authorization of ['']) {
      const result = await handleRequest(new Request('https://fixture.invalid', { method: 'POST', headers: { authorization } }));
      assertEquals(result.status, 401);
    }
    assertEquals((await handleRequest(new Request('https://fixture.invalid', { headers: { authorization: 'Bearer test-service-secret' } }))).status, 405);
  } finally { if (beforeUrl === undefined) Deno.env.delete('SUPABASE_URL'); else Deno.env.set('SUPABASE_URL', beforeUrl); if (before === undefined) Deno.env.delete('SUPABASE_SERVICE_ROLE_KEY'); else Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', before); }
});

Deno.test('capture uses verified database service role for differing valid tokens and denies user roles or unavailable verification', async () => {
  const req = new Request('https://fixture.invalid', { headers: { authorization: 'Bearer alternate-token' } });
  assertEquals(await authorizeCapture(req, 'https://fixture.invalid', 'runtime-key', async (_url, init) => {
    assertEquals(new Headers(init?.headers).get('authorization'), 'Bearer alternate-token');
    return Response.json(true);
  }), true);
  for (const response of [Response.json({ error: 'forbidden' }, { status: 403 }), Response.json(false)]) {
    assertEquals(await authorizeCapture(req, 'https://fixture.invalid', 'runtime-key', async () => response), false);
  }
  assertEquals(await authorizeCapture(req, 'https://fixture.invalid', 'runtime-key', async () => { throw new Error('unavailable'); }), false);
});
