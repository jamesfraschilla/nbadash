import { assertEquals } from 'jsr:@std/assert';
import { handleRequest } from './index.ts';
Deno.test('live capture rejects anonymous and regular-user requests before data access', async () => {
  const before = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-service-secret');
  try {
    for (const authorization of ['', 'Bearer regular-user']) {
      const result = await handleRequest(new Request('https://fixture.invalid', { method: 'POST', headers: { authorization } }));
      assertEquals(result.status, 401);
    }
    assertEquals((await handleRequest(new Request('https://fixture.invalid', { headers: { authorization: 'Bearer test-service-secret' } }))).status, 405);
  } finally { if (before === undefined) Deno.env.delete('SUPABASE_SERVICE_ROLE_KEY'); else Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', before); }
});
