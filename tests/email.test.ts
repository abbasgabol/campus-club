import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendInstitutionCode } from '../server/email.js';
import type { Config } from '../server/config.js';

const config: Config = {
  SUPABASE_URL: 'https://campus-test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key-1234567890',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key-1234567890', APP_URL: 'https://campus.test',
  OTP_SECRET: 'test-only-random-secret-with-more-than-32-characters', BREVO_API_KEY: 'private-test-api-key',
  EMAIL_FROM: 'Campus Club <hello@example.edu>', GOOGLE_AUTH_ENABLED: 'false', GITHUB_AUTH_ENABLED: 'false',
};

test('institution verification email uses the transactional API and verified sender', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = '';
  let requestInit: RequestInit | undefined;
  globalThis.fetch = async (input, init) => {
    requestUrl = String(input); requestInit = init;
    return new Response(JSON.stringify({ messageId: 'test-message-id' }), { status: 201 });
  };
  try {
    await sendInstitutionCode(config, 'student@maju.edu.pk', '123456', 'nonce-test');
    assert.equal(requestUrl, 'https://api.brevo.com/v3/smtp/email');
    assert.equal((requestInit?.headers as Record<string, string>)['api-key'], config.BREVO_API_KEY);
    const payload = JSON.parse(String(requestInit?.body));
    assert.deepEqual(payload.sender, { name: 'Campus Club', email: 'hello@example.edu' });
    assert.deepEqual(payload.to, [{ email: 'student@maju.edu.pk' }]);
    assert.match(payload.textContent, /123456/);
    assert.equal(requestInit?.signal instanceof AbortSignal, true);
  } finally { globalThis.fetch = originalFetch; }
});

test('Brevo failures expose only safe provider diagnostics, never message contents', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ code: 'unauthorized', message: 'private recipient@example.edu and secret details' }), { status: 401 });
  try {
    await assert.rejects(sendInstitutionCode(config, 'student@maju.edu.pk', '123456', 'nonce-test'), (error: any) => {
      assert.equal(error.providerStatus, 401);
      assert.equal(error.providerCode, 'unauthorized');
      assert.equal(String(error).includes('recipient@example.edu'), false);
      assert.equal(String(error).includes('private-test-api-key'), false);
      return true;
    });
  } finally { globalThis.fetch = originalFetch; }
});
