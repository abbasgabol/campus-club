import { test } from 'node:test';
import assert from 'node:assert/strict';
import { institutionalDomain, profileSchema, avatarType, signTicket, verifyTicket, digest } from '../server/security';
import { matchPeople } from '../server/matching';
import { createApp } from '../server/app';
import { readConfig } from '../server/config';

test('institution parsing rejects consumer mail and domain lookalikes', () => {
  assert.equal(institutionalDomain('Student@NUST.EDU.PK'), 'nust.edu.pk');
  assert.equal(institutionalDomain('Student@department.nust.edu.pk'), 'department.nust.edu.pk');
  assert.equal(institutionalDomain('Student@mit.edu'), 'mit.edu');
  assert.equal(institutionalDomain('Student@jinnah.edu'), 'jinnah.edu');
  assert.equal(institutionalDomain('Student@department.university.edu.au'), 'department.university.edu.au');
  assert.equal(institutionalDomain('Student@maju.edu.pk'), 'maju.edu.pk');
  assert.equal(institutionalDomain('Student@ssuet.edu.pk'), 'ssuet.edu.pk');
  for (const email of ['name@gmail.com', 'x@nust.edu.pk.evil.com', 'x@evil-edu.pk', 'x@edu.pk', 'x@nust.edu.pk@evil.com', 'x@.edu.pk', 'x@evil..edu.pk', 'x@mit.edu.evil.com']) assert.equal(institutionalDomain(email), null);
  // Any syntactically valid .edu domain is eligible without a separate allowlist.
  assert.equal(institutionalDomain('x@unapproved.edu.pk'), 'unapproved.edu.pk');
});
test('recovery ticket is short-lived, tamper resistant and account/session-bound', () => {
  const secret = 'a-long-test-secret-not-a-real-credential-123456';
  const ticket = signTicket(secret, 'alice', 'session-a', 1000);
  assert.equal(verifyTicket(secret, ticket, 'alice', 'session-a', 2000), true);
  assert.equal(verifyTicket(secret, ticket, 'bob', 'session-a', 2000), false);
  assert.equal(verifyTicket(secret, ticket, 'alice', 'session-b', 2000), false);
  assert.equal(verifyTicket(secret, ticket, 'alice', 'session-a', 601001), false);
  assert.equal(verifyTicket(secret, ticket + '0', 'alice', 'session-a', 2000), false);
  assert.equal(verifyTicket(secret, 'bad', 'alice', 'session-a', 2000), false);
});
test('OTP digests bind user, destination and challenge', () => {
  const key = 'unit-test-only';
  const first = digest(key, 'institution', 'alice', 'a@nust.edu.pk', 'nonce1', '123456');
  assert.notEqual(first, digest(key, 'institution', 'bob', 'a@nust.edu.pk', 'nonce1', '123456'));
  assert.notEqual(first, digest(key, 'institution', 'alice', 'a@nust.edu.pk', 'nonce2', '123456'));
  assert.equal(first.length, 64);
  assert.ok(!first.includes('123456'));
});
test('profile schema rejects privilege fields and oversized content', () => {
  const valid = { name: 'Test Member', username: 'test_member', role: 'developer', headline: '', bio: '', skills: ['TypeScript','typescript'], interests: ['AI'], lookingFor: ['design'], availability: 5, discoverable: true, university: 'Campus', degree: 'BSCS', graduationYear: 2028, city: 'Karachi', socialLinks: { github: '', linkedin: '', website: '' } };
  assert.deepEqual(profileSchema.parse(valid).skills, ['typescript']);
  assert.equal(profileSchema.safeParse({ ...valid, avatarKey: 'Memoji-26.png' }).success, true);
  assert.equal(profileSchema.safeParse({ ...valid, avatarKey: '../../private.png' }).success, false);
  assert.equal(profileSchema.safeParse({ ...valid, verifiedAt: 'now' }).success, false);
  assert.equal(profileSchema.safeParse({ ...valid, bio: 'x'.repeat(601) }).success, false);
  assert.equal(profileSchema.safeParse({ ...valid, availability: 100 }).success, false);
});
test('avatar format checks reject markup and inspect actual file bytes', () => {
  assert.equal(avatarType(Buffer.from('<svg onload="bad()"></svg>')), null);
  assert.equal(avatarType(Buffer.from('<html>not an image</html>')), null);
  assert.equal(avatarType(Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0])), 'image/png');
});
test('matching rewards mutual skills and shared interests with explainable reasons', () => {
  const viewer = { skills: ['typescript'], interests: ['ai'], looking_for: ['design'], availability: 6, institution_name: 'A' };
  const close = { skills: ['design'], interests: ['ai'], looking_for: ['typescript'], availability: 5, institution_name: 'B' };
  const distant = { skills: ['marketing'], interests: ['cloud'], looking_for: [], availability: 1, institution_name: 'A' };
  const best = matchPeople(viewer, close);
  assert.ok(best.matchScore > matchPeople(viewer, distant).matchScore);
  assert.ok(best.matchScore <= 100);
  assert.ok(best.matchReasons.some(reason => reason.includes('design')));
  assert.equal(matchPeople({ ...viewer, availability: 0 }, { ...close, availability: 0 }).matchReasons.includes('Similar time to collaborate'), false);
});
test('unconfigured backend fails closed and never reports a successful account', async () => {
  const app = createApp(() => null);
  const config = await app.request('/api/config');
  assert.deepEqual(await config.json(), { ready: false, googleEnabled: false, githubEnabled: false, universityEmailRule: '.edu or .edu.<country>' });
  for (const path of ['/api/auth/sign-up/email', '/api/verification/send', '/api/connections']) {
    const response = await app.request(path, { method: 'POST' });
    assert.equal(response.status, 503);
    assert.match(response.headers.get('Cache-Control')!, /no-store/);
  }
});
test('runtime config rejects malformed sender values and accepts the configured sender format', () => {
  const env = {
    SUPABASE_URL: 'https://campus.test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'publishable-key-for-tests-123456',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-for-tests-123456', APP_URL: 'https://campus.test',
    OTP_SECRET: 'this-is-a-random-secret-for-config-tests-only', BREVO_API_KEY: 'test-brevo-key-123456',
    EMAIL_FROM: 'Campus Club <hello@example.edu>', GOOGLE_AUTH_ENABLED: 'true', GITHUB_AUTH_ENABLED: 'false',
  };
  assert.ok(readConfig(env));
  assert.equal(readConfig({ ...env, EMAIL_FROM: 'Campus Club <not-an-email>' }), null);
  assert.equal(readConfig({ ...env, APP_URL: 'https://campus.test/community' }), null);
  assert.equal(readConfig({ ...env, GOOGLE_AUTH_ENABLED: 'yes' }), null);
});
test('cross-origin writes fail before contacting Supabase', async () => {
  const app = createApp(() => ({ APP_URL: 'https://campus.test', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'test', SUPABASE_SERVICE_ROLE_KEY: 'test', OTP_SECRET: 'test', BREVO_API_KEY: 'test', EMAIL_FROM: 'test@example.com', GOOGLE_AUTH_ENABLED: 'false', GITHUB_AUTH_ENABLED:'false' }));
  for (const origin of ['https://evil.test', 'null', undefined]) {
    const response = await app.request('/api/connections', { method: 'POST', headers: origin ? { Origin: origin } : {} });
    assert.equal(response.status, 403);
    assert.equal((await response.json() as any).code, 'INVALID_ORIGIN');
  }
});
