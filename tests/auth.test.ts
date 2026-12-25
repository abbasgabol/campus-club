import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { createApp } from '../server/app.js';
import type { Config } from '../server/config.js';

const config: Config = {
  SUPABASE_URL: 'https://campus-test.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key-1234567890',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key-1234567890',
  APP_URL: 'https://campus.test',
  OTP_SECRET: 'test-only-random-secret-with-more-than-32-characters',
  BREVO_API_KEY: 'test-brevo-api-key',
  EMAIL_FROM: 'Campus Club <hello@example.edu>',
  GOOGLE_AUTH_ENABLED: 'false',
  GITHUB_AUTH_ENABLED: 'false',
};
const password = 'correct horse battery staple 42';
const nextPassword = 'different horse battery staple 42';

function authHarness() {
  type Account = { user: User; password: string; membership?: { institutional_email: string; domain: string; verified_at: string }; profile?: Record<string, any> };
  const accounts = new Map<string, Account>();
  let current: Account | null = null;
  let currentSession: { access_token: string; refresh_token: string } | null = null;
  let recoveryHash = '';
  let recoveryUsed = false;
  let verifyCalls = 0;
  let signupOptions: any;
  let recoveryRedirect = '';
  const session = {
    auth: {
      signUp: async ({ email, password: supplied, options }: any) => {
        signupOptions = options;
        if (accounts.has(email)) return { data: { user: null, session: null }, error: { code: 'user_already_exists', status: 400 } };
        const user = { id: `user-${accounts.size + 1}`, email, email_confirmed_at: null, user_metadata: options.data || {}, app_metadata: {}, identities: [] } as unknown as User;
        accounts.set(email, { user, password: supplied });
        return { data: { user, session: null }, error: null };
      },
      signInWithPassword: async ({ email, password: supplied }: any) => {
        const account = accounts.get(email);
        if (!account || account.password !== supplied || !account.user.email_confirmed_at) return { data: { user: null, session: null }, error: { status: 400, code: 'invalid_credentials' } };
        current = account;
        currentSession = { access_token: `access-${account.user.id}`, refresh_token: `refresh-${account.user.id}` };
        return { data: { user: account.user, session: currentSession }, error: null };
      },
      signInWithOAuth: async () => ({ data: { url: 'https://accounts.example.test/oauth' }, error: null }),
      getUser: async () => ({ data: { user: current?.user || null }, error: current ? null : { status: 401 } }),
      getSession: async () => ({ data: { session: currentSession }, error: null }),
      signOut: async () => { current = null; currentSession = null; return { error: null }; },
      resetPasswordForEmail: async (_email: string, options: any) => {
        recoveryHash = 'one-time-recovery-token-hash-for-tests'; recoveryUsed = false; recoveryRedirect = options.redirectTo;
        return { data: {}, error: null };
      },
      verifyOtp: async (input: any) => {
        verifyCalls++;
        if (input.type === 'email') {
          const account = accounts.get(input.email);
          if (!account || input.token !== '123456') return { data: { user: null, session: null }, error: { status: 400, code: 'otp_expired' } };
          account.user = { ...account.user, email_confirmed_at: new Date().toISOString() } as User;
          current = account;
          currentSession = { access_token: `access-${account.user.id}`, refresh_token: `refresh-${account.user.id}` };
          return { data: { user: account.user, session: currentSession }, error: null };
        }
        if (input.type === 'recovery' && input.token_hash === recoveryHash && !recoveryUsed) {
          recoveryUsed = true;
          current = [...accounts.values()][0] || null;
          if (!current) return { data: { user: null, session: null }, error: { status: 400 } };
          currentSession = { access_token: `recovery-${current.user.id}`, refresh_token: `recovery-refresh-${current.user.id}` };
          return { data: { user: current.user, session: currentSession }, error: null };
        }
        return { data: { user: null, session: null }, error: { status: 400, code: 'otp_expired' } };
      },
      setSession: async ({ access_token }: any) => {
        current = [...accounts.values()].find(account => access_token.includes(account.user.id)) || [...accounts.values()][0] || null;
        currentSession = current ? { access_token, refresh_token: 'set-session-refresh-token' } : null;
        return { data: { user: current?.user || null, session: currentSession }, error: current ? null : { status: 401 } };
      },
      exchangeCodeForSession: async (code: string) => {
        if (code !== 'valid-code') return { data: { user: null, session: null }, error: { status: 400 } };
        current = [...accounts.values()][0] || null;
        currentSession = current ? { access_token: `access-${current.user.id}`, refresh_token: `refresh-${current.user.id}` } : null;
        return { data: { user: current?.user || null, session: currentSession }, error: current ? null : { status: 400 } };
      },
      resend: async () => ({ data: {}, error: null }),
      updateUser: async ({ password: supplied }: any) => {
        if (!current) return { error: { status: 401 } };
        current.password = supplied;
        return { data: { user: current.user }, error: null };
      },
    },
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const rows = () => {
        if (table === 'memberships') return current?.membership || null;
        if (table === 'institutions') return { domain: filters.domain || 'maju.edu.pk', name: 'MAJU', country: 'PK' };
        if (table === 'member_profiles' || table === 'profiles') return current?.profile ? { ...current.profile, id: current.user.id, institution_name: 'MAJU' } : null;
        return null;
      };
      const builder: any = {
        select() { return this; },
        eq(column: string, value: unknown) { filters[column] = value; return this; },
        insert: async (row: Record<string, any>) => { if (current && table === 'profiles') current.profile = row; return { data: row, error: null }; },
        update: async (row: Record<string, any>) => { if (current && table === 'profiles') current.profile = { ...current.profile, ...row }; return { data: row, error: null }; },
        maybeSingle: async () => ({ data: rows(), error: null }),
        single: async () => ({ data: rows(), error: null }),
        then(resolve: (value: any) => unknown, reject: (error: unknown) => unknown) { return Promise.resolve({ data: rows() ? [rows()] : [], error: null }).then(resolve, reject); },
      };
      return builder;
    },
  };
  const admin = {
    rpc: async (name: string, input: any) => {
      if (name === 'rate_limit') return { data: true, error: null };
      if (name === 'confirm_signup_membership') {
        const account = accounts.get(input.p_email);
        if (account) account.membership = { institutional_email: input.p_email, domain: input.p_email.split('@')[1], verified_at: new Date().toISOString() };
        return { data: { ok: true }, error: null };
      }
      return { data: { ok: true }, error: null };
    },
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const builder: any = {
        select() { return this; },
        eq(column: string, value: unknown) { filters[column] = value; return this; },
        limit() { return this; },
        upsert: async () => ({ data: null, error: null }),
        single: async () => ({ data: { domain: filters.domain || 'maju.edu.pk', name: 'MAJU', country: 'PK' }, error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
        then(resolve: (value: any) => unknown, reject: (error: unknown) => unknown) {
          return Promise.resolve({ data: [{ domain: 'maju.edu.pk' }], error: null }).then(resolve, reject);
        },
      };
      void table;
      return builder;
    },
  };
  const app = createApp(() => config, {
    sessionClient: (() => session as unknown as SupabaseClient) as any,
    serviceClient: (() => admin as unknown as SupabaseClient) as any,
    sendInstitutionCode: async () => {},
  });
  const request = (path: string, method = 'GET', body?: unknown, cookie?: string) => app.request(path, {
    method,
    headers: {
      ...(method === 'GET' ? {} : { Origin: config.APP_URL, 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { app, request, get verifyCalls() { return verifyCalls; }, get signupOptions() { return signupOptions; }, get recoveryRedirect() { return recoveryRedirect; }, get recoveryHash() { return recoveryHash; } };
}

test('signup rejects invalid input, gives safe duplicate feedback, and confirms the mailbox with an OTP', async () => {
  const h = authHarness();
  assert.equal((await h.request('/api/auth/sign-up/email', 'POST', { name: 'Test Member', email: 'test@gmail.com', password })).status, 400);
  assert.equal((await h.request('/api/auth/sign-up/email', 'POST', { name: 'T', email: 'student@maju.edu.pk', password: 'short' })).status, 400);
  const signup = await h.request('/api/auth/sign-up/email', 'POST', { name: 'Test Member', email: 'student@maju.edu.pk', password });
  assert.equal(signup.status, 200);
  assert.equal(h.signupOptions.emailRedirectTo, `${config.APP_URL}/api/auth/callback`);
  const duplicate = await h.request('/api/auth/sign-up/email', 'POST', { name: 'Another Member', email: 'student@maju.edu.pk', password });
  assert.equal(duplicate.status, 409);
  const wrong = await h.request('/api/verification/confirm', 'POST', { email: 'student@maju.edu.pk', code: '000000' });
  assert.equal(wrong.status, 400);
  const verified = await h.request('/api/verification/confirm', 'POST', { email: 'student@maju.edu.pk', code: '123456' });
  assert.equal(verified.status, 200);
  assert.equal((await (await h.request('/api/auth/session')).json() as any).user.email, 'student@maju.edu.pk');
  assert.equal((await h.request('/api/auth/sign-out', 'POST', {})).status, 200);
  assert.equal(await (await h.request('/api/auth/session')).json(), null);
});

test('login success, failure, protected access, session persistence, and logout are consistent', async () => {
  const h = authHarness();
  await h.request('/api/auth/sign-up/email', 'POST', { name: 'Test Member', email: 'student@maju.edu.pk', password });
  await h.request('/api/verification/confirm', 'POST', { email: 'student@maju.edu.pk', code: '123456' });
  await h.request('/api/auth/sign-out', 'POST', {});
  assert.equal((await h.request('/api/auth/sign-in/email', 'POST', { email: 'student@maju.edu.pk', password: 'incorrect password' })).status, 401);
  assert.equal((await h.request('/api/auth/sign-in/email', 'POST', { email: 'student@maju.edu.pk', password })).status, 200);
  assert.equal((await (await h.request('/api/auth/session')).json() as any).user.email, 'student@maju.edu.pk');
  assert.equal((await h.request('/api/auth/sign-out', 'POST', {})).status, 200);
  assert.equal((await h.request('/api/connections')).status, 401);
});

test('verified signup continues into profile onboarding and accepts a preset avatar', async () => {
  const h = authHarness();
  await h.request('/api/auth/sign-up/email', 'POST', { name: 'Test Member', email: 'student@maju.edu.pk', password });
  await h.request('/api/verification/confirm', 'POST', { email: 'student@maju.edu.pk', code: '123456' });
  const before = await (await h.request('/api/me')).json() as any;
  assert.equal(before.membership.institutionName, 'MAJU');
  assert.equal(before.complete, false);
  assert.equal((await h.request('/api/legal/accept', 'POST', { accepted: true })).status, 200);
  const profile = await h.request('/api/profile', 'PUT', {
    avatarKey: 'Memoji-14.png', name: 'Test Member', username: 'test_member', role: 'developer', headline: 'learning by building', bio: '',
    skills: ['TypeScript'], interests: ['AI'], lookingFor: ['design'], availability: 5, discoverable: true, university: 'MAJU', degree: 'BSCS',
    graduationYear: 2028, city: 'Karachi', socialLinks: { github: '', linkedin: '', website: '' },
  });
  assert.equal(profile.status, 200);
  assert.equal(((await profile.json()) as any).profile.avatarKey, 'Memoji-14.png');
  assert.equal((await (await h.request('/api/me')).json() as any).complete, true);
});

test('recovery token is not consumed by a GET, is accepted only by explicit POST, and resets the password once', async () => {
  const h = authHarness();
  await h.request('/api/auth/sign-up/email', 'POST', { name: 'Test Member', email: 'student@maju.edu.pk', password });
  await h.request('/api/verification/confirm', 'POST', { email: 'student@maju.edu.pk', code: '123456' });
  const resetRequest = await h.request('/api/auth/request-password-reset', 'POST', { email: 'student@maju.edu.pk' });
  assert.equal(resetRequest.status, 200);
  assert.equal(h.recoveryRedirect, `${config.APP_URL}/reset/`);
  const beforeGet = h.verifyCalls;
  assert.equal((await h.request('/api/auth/recovery?token_hash=one-time-recovery-token-hash-for-tests&type=recovery')).status, 302);
  assert.equal(h.verifyCalls, beforeGet, 'a prefetch must not redeem the token');
  const accepted = await h.request('/api/auth/recovery', 'POST', { tokenHash: h.recoveryHash });
  assert.equal(accepted.status, 200);
  const recoveryCookie = accepted.headers.get('set-cookie')?.split(';')[0];
  assert.ok(recoveryCookie?.startsWith('cc-recovery='));
  const changed = await h.request('/api/auth/reset-password', 'POST', { newPassword: nextPassword }, recoveryCookie);
  assert.equal(changed.status, 200);
  assert.equal((await h.request('/api/auth/sign-in/email', 'POST', { email: 'student@maju.edu.pk', password })).status, 401);
  assert.equal((await h.request('/api/auth/sign-in/email', 'POST', { email: 'student@maju.edu.pk', password: nextPassword })).status, 200);
  assert.equal((await h.request('/api/auth/recovery', 'POST', { tokenHash: h.recoveryHash })).status, 403);
  assert.equal((await h.request('/api/auth/recovery', 'POST', { tokenHash: 'invalid-recovery-token-hash' })).status, 403);
});

test('Supabase templates send a signup code and keep the recovery token out of the request URL', async () => {
  const signupTemplate = await readFile(new URL('../supabase/templates/confirm-signup.html', import.meta.url), 'utf8');
  const recoveryTemplate = await readFile(new URL('../supabase/templates/recovery.html', import.meta.url), 'utf8');
  assert.match(signupTemplate, /\{\{ \.Token \}\}/);
  assert.doesNotMatch(signupTemplate, /\{\{ \.ConfirmationURL \}\}/);
  assert.match(recoveryTemplate, /\/reset\/#token_hash=\{\{ \.TokenHash \}\}&amp;type=recovery/);
});

test('OAuth callback stays on the configured application and cannot accept an open redirect', async () => {
  const h = authHarness();
  await h.request('/api/auth/sign-up/email', 'POST', { name: 'Test Member', email: 'student@maju.edu.pk', password });
  const response = await h.request('/api/auth/callback?code=valid-code&next=https%3A%2F%2Fevil.test');
  assert.equal(response.status, 302);
  assert.equal(new URL(response.headers.get('location')!, config.APP_URL).pathname, '/verify/');
  const invalid = await h.request('/api/auth/callback?code=invalid');
  assert.equal(new URL(invalid.headers.get('location')!, config.APP_URL).pathname, '/login/');
});
