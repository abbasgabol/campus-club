import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { readConfig, type Config } from './config.js';
import { credentialsMatch, sessionClient, serviceClient } from './supabase.js';
import { avatarType, digest, emailSchema, generateOtp, institutionalDomain, passwordSchema, profileSchema, signTicket, verifyTicket } from './security.js';
import { sendInstitutionCode, sendTransactionalAlert } from './email.js';
import { sortFeedEntries } from './feed-order.js';
import { rankForYou } from './feed-ranking.js';
import { groupActivity } from './activity-groups.js';

type AppEnv = { Variables: { config: Config; db: SupabaseClient; admin: SupabaseClient; user: User } };
type Row = Record<string, any>;
class HttpError extends Error {
  constructor(public status: number, message: string, public code = 'REQUEST_FAILED') { super(message); }
}
const fail = (status: number, message: string, code?: string): never => { throw new HttpError(status, message, code); };
async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  if (!c.req.header('Content-Type')?.startsWith('application/json')) fail(415, 'Send JSON for this action.');
  let input: unknown;
  try { input = await c.req.json(); } catch { fail(400, 'This request could not be read.'); }
  const result = schema.safeParse(input);
  if (!result.success) fail(400, result.error.issues[0]?.message || 'Check the form and try again.', 'INVALID_INPUT');
  return result.data as T;
}
function checked<T>(result: { data: T; error: any }, operation = 'database request'): T {
  if (result.error) {
    console.error('Campus Club database request failed', { operation, code: result.error.code, status: result.error.status });
    fail(503, 'Campus Club is temporarily unavailable. Please try again.', 'SERVICE_UNAVAILABLE');
  }
  return result.data;
}
function rpcResult(result: Row | null) {
  if (result?.ok) return result;
  const aliases: Record<string, string> = { RESEND_COOLDOWN: 'COOLDOWN', CODE_EXPIRED: 'EXPIRED', NO_ACTIVE_CODE: 'EXPIRED', INSTITUTION_NOT_APPROVED: 'DOMAIN_NOT_ALLOWED', MEMBERSHIP_CONFLICT: 'EMAIL_IN_USE', VERIFICATION_REQUIRED: 'INSTITUTION_REQUIRED', INVALID_RECIPIENT: 'NOT_FOUND', MEMBER_UNAVAILABLE: 'NOT_FOUND', REQUEST_COOLDOWN: 'COOLDOWN', CONNECTION_NOT_FOUND: 'NOT_FOUND', INVALID_TRANSITION: 'FORBIDDEN', ATTEMPTS_EXHAUSTED: 'TOO_MANY_ATTEMPTS' };
  const code = aliases[result?.code] || result?.code || 'REQUEST_FAILED';
  const messages: Record<string, string> = {
    INSTITUTION_REQUIRED: 'Verify your institution email first.', PROFILE_REQUIRED: 'Finish your profile first.',
    DOMAIN_NOT_ALLOWED: 'Use a university email ending in .edu or an .edu country domain.', EMAIL_IN_USE: 'This institution email is already linked to an account.',
    COOLDOWN: 'Please wait before trying again.', RATE_LIMITED: 'You’ve reached the limit for now. Please try later.',
    INVALID_CODE: 'That code is incorrect or expired.', EXPIRED: 'That code has expired. Request a new one.',
    TOO_MANY_ATTEMPTS: 'Too many attempts. Request a new code.', NOT_FOUND: 'This request is no longer available.',
    FORBIDDEN: 'You cannot make this change.', SELF_REQUEST: 'Choose another member to connect with.',
    BLOCKED: 'This connection is not available.', ALREADY_VERIFIED: 'Your institution email is already verified.',
  };
  const status = ['COOLDOWN', 'RATE_LIMITED', 'TOO_MANY_ATTEMPTS'].includes(code) ? 429 : ['FORBIDDEN', 'INSTITUTION_REQUIRED', 'PROFILE_REQUIRED'].includes(code) ? 403 : code === 'NOT_FOUND' ? 404 : 400;
  return fail(status, messages[code] || 'This action is not available. Please refresh and try again.', code);
}
async function rate(admin: SupabaseClient, key: string, maximum: number, seconds: number) {
  const allowed = checked(await admin.rpc('rate_limit', { p_key: key, p_max: maximum, p_window_seconds: seconds }));
  if (!allowed) fail(429, 'Too many attempts. Please wait and try again.', 'RATE_LIMITED');
}
async function institution(admin: SupabaseClient, email: string) {
  const domain = institutionalDomain(email);
  if (!domain) return fail(400, 'Use a university email ending in .edu or an .edu country domain.', 'DOMAIN_NOT_ALLOWED');
  const country = domain.endsWith('.edu.pk') ? 'PK' : 'ZZ';
  checked(await admin.from('institutions').upsert({ domain, name: domain, country, source_url: `https://${domain}` }, { onConflict: 'domain', ignoreDuplicates: true }));
  const result = checked(await admin.from('institutions').select('domain,name,country').eq('domain', domain).single());
  return result;
}
async function getUser(c: Context<AppEnv>): Promise<User> {
  const { data, error } = await c.get('db').auth.getUser();
  if (error || !data.user) return fail(401, 'Log in to continue.', 'UNAUTHENTICATED');
  return data.user;
}
async function member(c: Context<AppEnv>, requireProfile = true) {
  const user = await getUser(c);
  const db = c.get('db');
  const membership = checked(await db.from('memberships').select('institutional_email,domain,verified_at').eq('user_id', user.id).maybeSingle());
  if (!membership) return fail(403, 'Verify your Pakistani institution email to continue.', 'INSTITUTION_REQUIRED');
  const inst = await institution(c.get('admin'), membership.institutional_email);
  const profile = checked(await db.from('member_profiles').select('*').eq('id', user.id).maybeSingle());
  if (requireProfile && !profile) return fail(403, 'Finish your profile to continue.', 'PROFILE_REQUIRED');
  return { user, membership, institution: inst, profile };
}
const legalVersion = '2026-12-25-v1-draft';
async function requireLegal(c: Context<AppEnv>, userId: string) {
  const accepted=checked(await c.get('db').from('legal_acceptances').select('document').eq('user_id',userId).eq('version',legalVersion))||[];
  if(!['terms','privacy','community'].every(document=>accepted.some((row:Row)=>row.document===document))) fail(403,'Please accept the current community and privacy terms before posting.','LEGAL_ACCEPTANCE_REQUIRED');
}
async function emailAlert(admin: SupabaseClient, config: Config, targetId: string, subject: string, text: string) {
  try {
    const settings=checked(await admin.from('user_settings').select('email_alerts').eq('user_id',targetId).maybeSingle());
    if(!settings?.email_alerts) return;
    const account=await admin.auth.admin.getUserById(targetId); if(account.error||!account.data.user?.email) return;
    await sendTransactionalAlert(config,account.data.user.email,subject,text);
  } catch { console.error(JSON.stringify({event:'optional_email_alert_failed',recipientId:targetId})); }
}
async function publicProfile(row: Row, db: SupabaseClient) {
  let avatarUrl: string | null = null;
  const preset = typeof row.avatar_path === 'string' ? row.avatar_path.match(/\/preset\/(Memoji-(?:0[1-9]|1\d|2[0-6])\.png)$/) : null;
  if (preset) avatarUrl = `/assets/memoji/${preset[1]}`;
  else if (row.avatar_path) {
    const result = await db.storage.from('avatars').createSignedUrl(row.avatar_path, 300);
    avatarUrl = result.data?.signedUrl ?? null;
  }
  return {
    id: row.id, name: row.name, role: row.role, headline: row.headline, bio: row.bio,
    skills: row.skills, interests: row.interests, lookingFor: row.looking_for,
    availability: row.availability, discoverable: row.discoverable,
    institutionName: row.institution_name, username: row.username, university: row.university,
    degree: row.degree, graduationYear: row.graduation_year, city: row.city, socialLinks: row.social_links, visibility: row.visibility,
    avatarUrl, avatarKey: preset?.[1] ?? null,
  };
}

type AppDependencies = {
  sessionClient?: typeof sessionClient;
  serviceClient?: typeof serviceClient;
  sendInstitutionCode?: typeof sendInstitutionCode;
};

export function createApp(configProvider: () => Config | null = readConfig, dependencies: AppDependencies = {}) {
  const makeSessionClient = dependencies.sessionClient ?? sessionClient;
  const makeServiceClient = dependencies.serviceClient ?? serviceClient;
  const deliverInstitutionCode = dependencies.sendInstitutionCode ?? sendInstitutionCode;
  const app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store, max-age=0');
    c.header('Pragma', 'no-cache');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    await next();
  });
  app.use('/api/*', bodyLimit({ maxSize: 2 * 1024 * 1024 + 8192, onError: c => c.json({ error: 'Choose an image smaller than 2 MB.' }, 413) }));

  app.get('/api/config', async c => {
    const config = configProvider();
    if (!config) return c.json({ ready: false, googleEnabled: false, githubEnabled: false, universityEmailRule: '.edu or .edu.<country>' });
    const result = await makeServiceClient(config).from('institutions').select('domain').eq('active', true).limit(1);
    return c.json({ ready: !result.error, googleEnabled: !result.error && config.GOOGLE_AUTH_ENABLED === 'true', githubEnabled: !result.error && config.GITHUB_AUTH_ENABLED === 'true', universityEmailRule: '.edu or .edu.<country>', supabaseUrl: config.SUPABASE_URL, supabasePublishableKey: config.SUPABASE_PUBLISHABLE_KEY });
  });
  app.use('/api/*', async (c, next) => {
    const config = configProvider();
    if (!config) return c.json({ error: 'Member accounts are opening soon. Please check back shortly.', code: 'NOT_CONFIGURED' }, 503);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && c.req.header('Origin') !== config.APP_URL) {
      return c.json({ error: 'Open Campus Club in your browser to continue.', code: 'INVALID_ORIGIN' }, 403);
    }
    if (c.req.method === 'OPTIONS') return c.body(null, 405);
    c.set('config', config); c.set('db', makeSessionClient(c, config)); c.set('admin', makeServiceClient(config));
    const ip = process.env.VERCEL ? c.req.header('x-vercel-forwarded-for') || 'unknown' : c.req.header('x-campus-client-ip') || 'local';
    await rate(c.get('admin'), digest(config.OTP_SECRET, 'ip', ip), 120, 60);
    await next();
  });

  app.post('/api/auth/sign-up/email', async c => {
    const input = await body(c, z.object({ name: z.string().trim().min(2).max(80), email: emailSchema, password: passwordSchema }));
    await institution(c.get('admin'), input.email);
    await rate(c.get('admin'), digest(c.get('config').OTP_SECRET, 'signup', input.email), 10, 3600);
    const { data, error } = await c.get('db').auth.signUp({
      email: input.email,
      password: input.password,
      options: {
        data: { name: input.name },
        // Keep a fixed callback for projects that still use Supabase's link template.
        emailRedirectTo: `${c.get('config').APP_URL}/api/auth/callback`,
      },
    });
    if (error) {
      const authCode = error.code || 'signup_failed';
      console.error('Supabase email signup rejected', { code: authCode, status: error.status });
      if (authCode === 'user_already_exists') fail(409, 'An account may already use this email. Try logging in or resetting its password.', 'ACCOUNT_EXISTS');
      if (authCode.includes('rate_limit') || authCode.includes('over_email_send_rate_limit')) fail(429, 'Too many signup or email attempts. Wait a little and try again.', 'RATE_LIMITED');
      if (authCode.includes('email_provider_disabled') || authCode.includes('smtp')) fail(503, 'Supabase email delivery is not available right now. Check the project’s email settings.', 'EMAIL_DELIVERY_FAILED');
      fail(400, 'Supabase could not start signup. Check Supabase Authentication logs for the reason.', 'SIGNUP_FAILED');
    }
    // Confirmation must stay enabled in Supabase. Never silently accept an unverified signup.
    if (data.session) {
      await c.get('db').auth.signOut();
      fail(503, 'Account creation is temporarily unavailable. Please try again later.', 'CONFIRMATION_REQUIRED');
    }
    return c.json({ ok: true, needsVerification: true });
  });
  app.post('/api/auth/sign-in/email', async c => {
    const input = await body(c, z.object({ email: emailSchema, password: z.string().min(1).max(128) }));
    await rate(c.get('admin'), digest(c.get('config').OTP_SECRET, 'login', input.email), 10, 900);
    const { data, error } = await c.get('db').auth.signInWithPassword(input);
    if (error || !data.user) fail(401, 'Email or password is incorrect, or your email still needs verification.', 'LOGIN_FAILED');
    return c.json({ user: { id: data.user!.id, name: data.user!.user_metadata?.name ?? '', email: data.user!.email } });
  });
  app.post('/api/auth/sign-in/social', async c => {
    const config = c.get('config'), {provider}=await body(c,z.object({provider:z.enum(['google','github'])}));
    if (provider==='google'&&config.GOOGLE_AUTH_ENABLED!=='true') fail(503, 'Google sign in is not available yet. Please use email.', 'GOOGLE_UNAVAILABLE');
    if (provider==='github'&&config.GITHUB_AUTH_ENABLED!=='true') fail(503, 'GitHub sign in is not available yet. Please use email.', 'GITHUB_UNAVAILABLE');
    const { data, error } = await c.get('db').auth.signInWithOAuth({ provider, options: { redirectTo: `${config.APP_URL}/api/auth/callback`, skipBrowserRedirect: true, scopes: provider==='google'?'email profile':'read:user user:email', queryParams: provider==='google'?{prompt:'select_account'}:undefined } });
    if (error || !data.url) fail(503, 'Could not start Google sign in. Please try again.');
    return c.json({ url: data.url });
  });
  app.get('/api/auth/callback', async c => {
    const code = c.req.query('code');
    if (!code || code.length > 4096) return c.redirect('/login/?error=oauth');
    const { error } = await c.get('db').auth.exchangeCodeForSession(code);
    return c.redirect(error ? '/login/?error=oauth' : '/verify/');
  });
  app.get('/api/auth/session', async c => {
    const { data } = await c.get('db').auth.getUser();
    return c.json(data.user ? { user: { id: data.user.id, name: data.user.user_metadata?.name ?? '', email: data.user.email } } : null);
  });
  app.post('/api/auth/sign-out', async c => {
    const { error } = await c.get('db').auth.signOut({ scope: 'local' }); deleteCookie(c, 'cc-recovery', { path: '/' });
    if (error) fail(503, 'You’ve been signed out on this browser, but we couldn’t close the server session. Please try again shortly.');
    return c.json({ ok: true });
  });
  app.post('/api/auth/request-password-reset', async c => {
    const { email } = await body(c, z.object({ email: emailSchema }));
    const config = c.get('config');
    const testEmail = config.PASSWORD_RESET_TEST_EMAIL?.toLowerCase();
    if (!testEmail || email.toLowerCase() !== testEmail) await rate(c.get('admin'), digest(config.OTP_SECRET, 'recovery', email), 3, 3600);
    const { error } = await c.get('db').auth.resetPasswordForEmail(email, { redirectTo: `${config.APP_URL}/reset/` });
    if (error && (error.status === undefined || error.status >= 500)) fail(503, 'We couldn’t send a reset email right now. Please try again shortly.');
    if (error?.status === 429) fail(429, 'Please wait before requesting another reset email.', 'RATE_LIMITED');
    // Same response for unknown and existing addresses.
    return c.json({ ok: true });
  });
  // Never redeem a one-time recovery token on GET. Mail security scanners commonly
  // prefetch links; redemption is deferred until the person confirms on /reset/.
  app.get('/api/auth/recovery', c => c.redirect('/reset/?error=expired'));
  app.post('/api/auth/recovery', async c => {
    const input = await body(c, z.union([
      z.object({ tokenHash: z.string().min(20).max(512) }).strict(),
      z.object({ code: z.string().min(1).max(4096) }).strict(),
      z.object({ accessToken: z.string().min(20).max(4096), refreshToken: z.string().min(20).max(4096) }).strict(),
    ]));
    const { data, error } = 'tokenHash' in input
      ? await c.get('db').auth.verifyOtp({ token_hash: input.tokenHash, type: 'recovery' })
      : 'code' in input
        ? await c.get('db').auth.exchangeCodeForSession(input.code)
        : await c.get('db').auth.setSession({ access_token: input.accessToken, refresh_token: input.refreshToken });
    const recoveryUser = data.user, recoverySession = data.session;
    if (error) fail(403, 'That reset link has expired or was already used. Request a fresh link.', 'RECOVERY_REQUIRED');
    if (!recoveryUser) fail(403, 'That reset link has expired or was already used. Request a fresh link.', 'RECOVERY_REQUIRED');
    if (!recoverySession) fail(403, 'That reset link has expired or was already used. Request a fresh link.', 'RECOVERY_REQUIRED');
    setCookie(c, 'cc-recovery', signTicket(c.get('config').OTP_SECRET, recoveryUser!.id, recoverySession!.access_token), { httpOnly: true, secure: c.get('config').APP_URL.startsWith('https:'), sameSite: 'lax', path: '/', maxAge: 600 });
    return c.json({ ok: true });
  });
  app.post('/api/auth/reset-password', async c => {
    const { newPassword } = await body(c, z.object({ newPassword: passwordSchema }));
    const { data: userData, error: userError } = await c.get('db').auth.getUser();
    if (userError) fail(403, 'That reset link has expired or was already used. Request a fresh link.', 'RECOVERY_REQUIRED');
    const user = userData.user;
    if (!user) fail(403, 'That reset link has expired or was already used. Request a fresh link.', 'RECOVERY_REQUIRED');
    const { data } = await c.get('db').auth.getSession();
    const ticket = getCookie(c, 'cc-recovery') || '';
    if (!data.session || !verifyTicket(c.get('config').OTP_SECRET, ticket, user!.id, data.session.access_token)) fail(403, 'Request a fresh password reset email to continue.', 'RECOVERY_REQUIRED');
    const { error } = await c.get('db').auth.updateUser({ password: newPassword });
    if (error) fail(400, 'Could not change your password. Try a different password or request a fresh link.');
    const revoked = await c.get('db').auth.signOut({ scope: 'global' }); deleteCookie(c, 'cc-recovery', { path: '/' });
    if (revoked.error) {
      await c.get('db').auth.signOut({ scope: 'local' });
      fail(503, 'Your password changed, but other sessions could not be closed. Log in again and change your password once more to retry closing them.', 'SESSION_REVOCATION_FAILED');
    }
    return c.json({ ok: true });
  });

  app.get('/api/me', async c => {
    const user = await getUser(c), db = c.get('db');
    const membership = checked(await db.from('memberships').select('institutional_email,domain,verified_at').eq('user_id', user.id).maybeSingle());
    const inst = membership ? checked(await db.from('institutions').select('name').eq('domain', membership.domain).eq('active', true).eq('country', 'PK').maybeSingle()) : null;
    const profile = inst ? checked(await db.from('member_profiles').select('*').eq('id', user.id).maybeSingle()) : null;
    return c.json({ user: { id: user.id, name: user.user_metadata?.name ?? user.user_metadata?.full_name ?? '', email: user.email, isAdmin:user.app_metadata?.role==='admin' }, membership: inst && membership ? { institutionName: inst.name, institutionEmail: membership.institutional_email, verifiedAt: membership.verified_at } : null, profile: profile ? await publicProfile(profile, db) : null, complete: Boolean(inst && profile) });
  });
  app.post('/api/verification/send', async c => {
    const { email } = await body(c, z.object({ email: emailSchema }));
    const admin = c.get('admin'), config = c.get('config');
    await institution(admin, email);
    await rate(admin, digest(config.OTP_SECRET, 'send-hour', email), 5, 3600);
    await rate(admin, digest(config.OTP_SECRET, 'send-cooldown', email), 1, 60);
    const { data } = await c.get('db').auth.getUser();
    if (!data.user) {
      // Generic response avoids revealing whether an account exists.
      const resend = await c.get('db').auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: `${config.APP_URL}/api/auth/callback` },
      });
      if (resend.error && (resend.error.status === undefined || resend.error.status >= 500)) fail(503, 'We couldn’t send your confirmation email right now. Please try again shortly.', 'EMAIL_DELIVERY_FAILED');
      if (resend.error?.status === 429) fail(429, 'Please wait before requesting another confirmation email.', 'RATE_LIMITED');
      return c.json({ ok: true, retryAfter: 60 });
    }
    const nonce = randomUUID(), code = generateOtp();
    const codeHash = digest(config.OTP_SECRET, 'institution', data.user.id, email, nonce, code);
    rpcResult(checked(await admin.rpc('begin_verification', { p_user_id: data.user.id, p_email: email, p_nonce: nonce, p_code_hash: codeHash })));
    try { await deliverInstitutionCode(config, email, code, nonce); }
    catch (error) {
      await admin.rpc('invalidate_verification', { p_user_id: data.user.id, p_nonce: nonce });
      const providerError = error as { providerStatus?: number; providerCode?: string };
      console.error(JSON.stringify({ event: 'institution_email_delivery_failed', status: providerError.providerStatus, providerCode: providerError.providerCode }));
      fail(503, 'We couldn’t send your code. Please try again shortly.', 'EMAIL_DELIVERY_FAILED');
    }
    return c.json({ ok: true, retryAfter: 60 });
  });
  app.post('/api/verification/confirm', async c => {
    const input = await body(c, z.object({ code: z.string().regex(/^\d{6,8}$/, 'Enter the code from your email.'), email: emailSchema.optional() }));
    const db = c.get('db'), admin = c.get('admin'), config = c.get('config');
    const { data } = await db.auth.getUser();
    if (!data.user) {
      if (!input.email) fail(401, 'Enter your signup email to continue.');
      const email = input.email!;
      await institution(admin, email);
      await rate(admin, digest(config.OTP_SECRET, 'signup-verify', email), 5, 600);
      const verified = await db.auth.verifyOtp({ email, token: input.code, type: 'email' });
      if (verified.error || !verified.data.user?.email_confirmed_at || verified.data.user.email?.toLowerCase() !== email) fail(400, 'That code is incorrect or expired.', 'INVALID_CODE');
      rpcResult(checked(await admin.rpc('confirm_signup_membership', { p_user_id: verified.data.user!.id, p_email: email })));
    } else {
      const challenge = checked(await admin.rpc('get_verification', { p_user_id: data.user.id }));
      if (!challenge) fail(400, 'Request a new verification code.', 'EXPIRED');
      const codeHash = digest(config.OTP_SECRET, 'institution', data.user.id, challenge.email, challenge.nonce, input.code);
      rpcResult(checked(await admin.rpc('finish_verification', { p_user_id: data.user.id, p_code_hash: codeHash })));
    }
    return c.json({ ok: true });
  });
  app.put('/api/profile', async c => {
    const { user, profile: existing } = await member(c, false), profile = await body(c, profileSchema);
    const row: Row = { name: profile.name, username: profile.username, university: profile.university, degree: profile.degree, graduation_year: profile.graduationYear, city: profile.city, social_links: profile.socialLinks, role: profile.role, headline: profile.headline, bio: profile.bio, skills: profile.skills, interests: profile.interests, looking_for: profile.lookingFor, availability: profile.availability, discoverable: profile.discoverable };
    if (profile.avatarKey) row.avatar_path = `${user.id}/preset/${profile.avatarKey}`;
    checked(existing ? await c.get('db').from('profiles').update(row).eq('id', user.id) : await c.get('db').from('profiles').insert({ id: user.id, ...row }), 'profile save');
    if (profile.avatarKey && existing?.avatar_path && !existing.avatar_path.includes('/preset/')) await c.get('db').storage.from('avatars').remove([existing.avatar_path]);
    const result = checked(await c.get('db').from('member_profiles').select('*').eq('id', user.id).single(), 'profile read after save');
    return c.json({ profile: await publicProfile(result, c.get('db')) });
  });
  app.post('/api/profile/avatar', async c => {
    const { user, profile } = await member(c);
    const form = await c.req.formData(), file = form.get('file');
    if (!(file instanceof File) || file.size > 2 * 1024 * 1024 || file.size < 12) fail(400, 'Choose a PNG, JPEG, or WebP image under 2 MB.');
    const bytes = new Uint8Array(await (file as File).arrayBuffer()), type = avatarType(bytes);
    if (!type) fail(400, 'Choose a PNG, JPEG, or WebP image.');
    await rate(c.get('admin'), `avatar:${user.id}`, 10, 3600);
    const path = `${user.id}/${randomUUID()}.${type!.split('/')[1]}`;
    const db = c.get('db');
    checked(await db.storage.from('avatars').upload(path, bytes, { contentType: type!, cacheControl: '300', upsert: false }));
    const result = await db.from('profiles').update({ avatar_path: path }).eq('id', user.id);
    if (result.error) { await db.storage.from('avatars').remove([path]); fail(503, 'Could not save your image. Please try again.'); }
    if (profile.avatar_path) await db.storage.from('avatars').remove([profile.avatar_path]);
    const signed = checked(await db.storage.from('avatars').createSignedUrl(path, 300));
    return c.json({ avatarUrl: signed!.signedUrl, avatarKey: null });
  });
  app.get('/api/workspace/checklist', async c => {
    const {user}=await member(c), db=c.get('db');
    const [profile,follows,spaces]=await Promise.all([
      db.from('member_profiles').select('bio').eq('id',user.id).maybeSingle(),
      db.from('follows').select('followed_id').eq('follower_id',user.id).limit(1),
      db.from('community_members').select('community_id').eq('user_id',user.id).limit(1),
    ]);
    return c.json({followed:!!(checked(follows)||[]).length,introduced:!!checked(profile)?.bio?.trim(),joined:!!(checked(spaces)||[]).length});
  });
  app.get('/api/feed', async c => {
    const { user } = await member(c), db = c.get('db');
    const parsed = z.object({ tab: z.enum(['latest','for-you','following','saved']).default('latest'), page: z.coerce.number().int().min(1).max(500).default(1) }).safeParse(c.req.query());
    if (!parsed.success) fail(400,'Check the feed filters.');
    const filters=parsed.data!;
    let query = db.from('posts').select('id,author_id,kind,body,link_url,image_path,image_alt,image_data,poll_options,created_at,updated_at').is('deleted_at',null).order('created_at',{ascending:false}).order('id',{ascending:false}).range((filters.page-1)*20,filters.page*20);
    if (filters.tab==='following') {
      const rows=checked(await db.from('follows').select('followed_id').eq('follower_id',user.id))||[];
      const ids=[...new Set(rows.map((r:Row)=>r.followed_id))];
      if(!ids.length) return c.json({posts:[],page:filters.page,hasMore:false});
      query=query.in('author_id',ids);
      query=query.range(0,filters.page*20);
    }
    if(filters.tab==='saved') {
      const rows=checked(await db.from('post_bookmarks').select('post_id').eq('user_id',user.id))||[];
      if(!rows.length)return c.json({posts:[],page:filters.page,hasMore:false});
      query=query.in('id',rows.map((row:Row)=>row.post_id));
    }
    let all:Row[]=[];
    if(filters.tab==='for-you') {
      const candidates=checked(await db.from('posts').select('id,author_id,created_at').is('deleted_at',null).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(200))||[];
      const authorIds=[...new Set([user.id,...candidates.map((p:Row)=>p.author_id)])];
      const [profiles,follows,calls]=await Promise.all([db.from('member_profiles').select('id,skills,interests').in('id',authorIds),db.from('follows').select('followed_id').eq('follower_id',user.id),db.from('collaboration_requests').select('owner_id').eq('status','open').in('owner_id',authorIds)]);
      const authors=new Map((checked(profiles)||[]).map((p:Row)=>[p.id,p]));
      const ranked=rankForYou(candidates as {id:string;author_id:string;created_at:string}[],{viewer:authors.get(user.id)||{},authors,followed:new Set((checked(follows)||[]).map((r:Row)=>r.followed_id)),openCallOwners:new Set((checked(calls)||[]).map((r:Row)=>r.owner_id)),now:Date.now()});
      const page=ranked.slice((filters.page-1)*20,filters.page*20+1), ids=page.map(p=>p.id);
      const rows=ids.length?checked(await db.from('posts').select('*').in('id',ids))||[]:[];
      const byId=new Map(rows.map((p:Row)=>[p.id,p]));
      all=page.flatMap(p=>byId.has(p.id)?[{...byId.get(p.id),_reasons:p._reasons}]:[]);
    } else all=checked(await query)||[];
    if(filters.tab==='following') {
      const followed=checked(await db.from('follows').select('followed_id').eq('follower_id',user.id))||[];
      const reposts=checked(await db.from('reposts').select('post_id,user_id,commentary,created_at').in('user_id',followed.map((r:Row)=>r.followed_id)).order('created_at',{ascending:false}).range(0,filters.page*20))||[];
      const originals=reposts.length?checked(await db.from('posts').select('*').in('id',reposts.map((r:Row)=>r.post_id)).is('deleted_at',null))||[]:[];
      const byPost=new Map<string,Row>(originals.map((p:Row)=>[p.id,p]));
      const entries:Row[]=reposts.filter((r:Row)=>byPost.has(r.post_id)).map((r:Row)=>({...byPost.get(r.post_id),_repost:r}));
      all=sortFeedEntries([...all,...entries] as (Row & {created_at:string})[]).slice((filters.page-1)*20,filters.page*20+1);
    }
    const posts=all.slice(0,20), ids=posts.map((p:Row)=>p.id), authorIds=[...new Set(posts.flatMap((p:Row)=>[p.author_id,p._repost?.user_id].filter(Boolean)))];
    const [profiles,likes,comments]=ids.length?await Promise.all([
      db.from('member_profiles').select('*').in('id',authorIds),
      db.from('post_likes').select('post_id,user_id').in('post_id',ids),
      db.from('comments').select('post_id,id').in('post_id',ids).is('deleted_at',null),
    ]):[{data:[],error:null},{data:[],error:null},{data:[],error:null}];
    if(profiles.error||likes.error||comments.error) fail(503,'Could not load the feed. Please try again.');
    const byId=new Map((profiles.data||[]).map((p:Row)=>[p.id,p]));
    const votes=ids.length?checked(await db.from('poll_votes').select('post_id,user_id,option_text').in('post_id',ids))||[]:[];
    const bookmarks=ids.length?checked(await db.from('post_bookmarks').select('post_id').eq('user_id',user.id).in('post_id',ids))||[]:[];
    const ownReposts=ids.length?checked(await db.from('reposts').select('post_id').eq('user_id',user.id).in('post_id',ids))||[]:[];
    const result=await Promise.all(posts.map(async(p:Row)=>({id:p.id,why:p._reasons||null,kind:p.kind,body:p.body,linkUrl:p.link_url,imagePath:p.image_path,imageData:p.image_data,imageAlt:p.image_alt,pollOptions:p.poll_options,pollCounts:Object.fromEntries((p.poll_options||[]).map((option:string)=>[option,votes.filter((v:Row)=>v.post_id===p.id&&v.option_text===option).length])),selectedOption:votes.find((v:Row)=>v.post_id===p.id&&v.user_id===user.id)?.option_text||null,saved:bookmarks.some((b:Row)=>b.post_id===p.id),reposted:ownReposts.some((r:Row)=>r.post_id===p.id),repostBy:p._repost&&byId.has(p._repost.user_id)?{name:byId.get(p._repost.user_id)!.name,username:byId.get(p._repost.user_id)!.username}:null,repostComment:p._repost?.commentary||null,repostedAt:p._repost?.created_at||null,createdAt:p.created_at,author:byId.has(p.author_id)?await publicProfile(byId.get(p.author_id)!,db):null,likeCount:(likes.data||[]).filter((x:Row)=>x.post_id===p.id).length,commentCount:(comments.data||[]).filter((x:Row)=>x.post_id===p.id).length,liked:(likes.data||[]).some((x:Row)=>x.post_id===p.id&&x.user_id===user.id)})));
    return c.json({posts:result,page:filters.page,hasMore:all.length>20});
  });
  app.get('/api/posts/:id', async c => {
    const {user}=await member(c), id=z.string().uuid().safeParse(c.req.param('id')), db=c.get('db');
    if(!id.success) fail(400,'Invalid post.');
    const p=checked(await db.from('posts').select('*').eq('id',id.data).is('deleted_at',null).maybeSingle());
    if(!p) fail(404,'Post not found.');
    const [author,likes,comments]=await Promise.all([
      db.from('member_profiles').select('*').eq('id',p!.author_id).maybeSingle(),
      db.from('post_likes').select('user_id').eq('post_id',id.data),
      db.from('comments').select('id').eq('post_id',id.data).is('deleted_at',null)
    ]);
    const votes=checked(await db.from('poll_votes').select('user_id,option_text').eq('post_id',id.data))||[];
    const bookmark=checked(await db.from('post_bookmarks').select('post_id').eq('post_id',id.data).eq('user_id',user.id).maybeSingle());
    if(author.error||likes.error||comments.error) fail(503,'Could not load the post.');
return c.json({post:{id:p!.id,kind:p!.kind,body:p!.body,linkUrl:p!.link_url,imageData:p!.image_data,imageAlt:p!.image_alt,pollOptions:p!.poll_options,createdAt:p!.created_at,
      author:author.data?await publicProfile(author.data,db):null,likeCount:(likes.data||[]).length,
      commentCount:(comments.data||[]).length,liked:(likes.data||[]).some((l:Row)=>l.user_id===user.id),
      pollCounts:Object.fromEntries((p!.poll_options||[]).map((option:string)=>[option,votes.filter((v:Row)=>v.option_text===option).length])),
      selectedOption:votes.find((v:Row)=>v.user_id===user.id)?.option_text||null,saved:!!bookmark}});
  });
  app.post('/api/posts', async c => {
    const {user}=await member(c); await requireLegal(c,user.id); await rate(c.get('admin'),`posts:${user.id}`,20,3600);
    const input=await body(c,z.object({kind:z.enum(['update','achievement','project','poll']).default('update'),body:z.string().trim().min(1).max(3000),linkUrl:z.string().url().startsWith('https://').optional().nullable(),pollOptions:z.array(z.string().trim().min(1).max(80)).min(2).max(6).optional(),imageAlt:z.string().max(300).default(''),imageData:z.string().max(1398120).regex(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/).optional()}));
    if(input.kind==='poll'&&!input.pollOptions) fail(400,'Add at least two poll choices.');
    if(input.imageData&&!input.imageAlt.trim()) fail(400,'Describe the image for readers.');
    checked(await c.get('db').from('posts').insert({author_id:user.id,kind:input.kind,body:input.body,link_url:input.linkUrl||null,poll_options:input.pollOptions||null,image_alt:input.imageAlt,image_data:input.imageData||null}));
    return c.json({ok:true},201);
  });
  app.patch('/api/posts/:id', async c => {
    const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid post.');
    const input=await body(c,z.object({body:z.string().trim().min(1).max(3000),linkUrl:z.string().url().startsWith('https://').optional().nullable()}));
    const result=checked(await c.get('db').from('posts').update({body:input.body,link_url:input.linkUrl||null,updated_at:new Date().toISOString()}).eq('id',id.data).eq('author_id',user.id).is('deleted_at',null).select('id'))||[];
    if(!result.length) fail(404,'Post not found.'); return c.json({ok:true});
  });
  app.delete('/api/posts/:id', async c => {
    const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid post.');
    const result=checked(await c.get('db').from('posts').update({deleted_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',id.data).eq('author_id',user.id).is('deleted_at',null).select('id'))||[];
    if(!result.length) fail(404,'Post not found.'); return c.json({ok:true});
  });
  app.post('/api/posts/:id/like', async c => {
    const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid post.');
    const db=c.get('db'), existing=checked(await db.from('post_likes').select('post_id').eq('post_id',id.data).eq('user_id',user.id).maybeSingle());
    if(existing) { checked(await db.from('post_likes').delete().eq('post_id',id.data).eq('user_id',user.id)); return c.json({liked:false}); }
    checked(await db.from('post_likes').insert({post_id:id.data,user_id:user.id}));
    const post=checked(await c.get('admin').from('posts').select('author_id').eq('id',id.data).maybeSingle());
    if(post?.author_id&&post.author_id!==user.id) {
      const notices=c.get('admin').from('notifications');
      const prior=checked(await notices.select('id').eq('recipient_id',post.author_id).eq('actor_id',user.id).eq('kind','like').eq('entity_id',id.data).limit(1).maybeSingle());
      if(!prior) await c.get('admin').from('notifications').insert({recipient_id:post.author_id,actor_id:user.id,kind:'like',entity_type:'post',entity_id:id.data,body:'Someone liked your post.'});
    }
    return c.json({liked:true});
  });
  app.post('/api/posts/:id/bookmark', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid post.'); const db=c.get('db'), saved=checked(await db.from('post_bookmarks').select('post_id').eq('post_id',id.data).eq('user_id',user.id).maybeSingle()); if(saved){checked(await db.from('post_bookmarks').delete().eq('post_id',id.data).eq('user_id',user.id));return c.json({saved:false});} checked(await db.from('post_bookmarks').insert({post_id:id.data,user_id:user.id})); return c.json({saved:true}); });
  app.post('/api/posts/:id/repost', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid post.'); const {commentary}=await body(c,z.object({commentary:z.string().max(600).default('')})); checked(await c.get('db').from('reposts').upsert({post_id:id.data,user_id:user.id,commentary},{onConflict:'post_id,user_id'})); return c.json({ok:true}); });
  app.delete('/api/posts/:id/repost', async c => {
    const {user}=await member(c), id=z.string().uuid().safeParse(c.req.param('id'));
    if(!id.success) fail(400,'Invalid post.');
    checked(await c.get('db').from('reposts').delete().eq('post_id',id.data).eq('user_id',user.id));
    return c.json({ok:true});
  });
  app.post('/api/posts/:id/vote', async c => {
    const {user}=await member(c), id=z.string().uuid().safeParse(c.req.param('id'));
    if(!id.success) fail(400,'Invalid poll.');
    const {option}=await body(c,z.object({option:z.string().trim().min(1).max(80)})), db=c.get('db');
    const post=checked(await db.from('posts').select('kind,poll_options').eq('id',id.data).is('deleted_at',null).maybeSingle());
    if(!post||post.kind!=='poll'||!post.poll_options?.includes(option)) fail(400,'Choose an option from this poll.');
    checked(await db.from('poll_votes').upsert({post_id:id.data,user_id:user.id,option_text:option},{onConflict:'post_id,user_id'}));
    const votes=checked(await db.from('poll_votes').select('option_text').eq('post_id',id.data))||[];
    return c.json({results:Object.fromEntries([...new Set(votes.map((v:Row)=>v.option_text))].map(label=>[label,votes.filter((v:Row)=>v.option_text===label).length])),selectedOption:option});
  });
  app.get('/api/posts/:id/comments', async c => {
    await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid post.'); const db=c.get('db');
    const rows=checked(await db.from('comments').select('*').eq('post_id',id.data).is('deleted_at',null).order('created_at').limit(100))||[]; const ids=[...new Set(rows.map((r:Row)=>r.author_id))];
    const people=ids.length?checked(await db.from('member_profiles').select('*').in('id',ids))||[]:[]; const index=new Map(people.map((r:Row)=>[r.id,r]));
    return c.json({comments:await Promise.all(rows.map(async(r:Row)=>({id:r.id,body:r.body,parentId:r.parent_id,createdAt:r.created_at,author:index.has(r.author_id)?await publicProfile(index.get(r.author_id)!,db):null})))});
  });
  app.post('/api/posts/:id/comments', async c => {
    const {user}=await member(c); await requireLegal(c,user.id); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid post.'); await rate(c.get('admin'),`comments:${user.id}`,60,3600);
    const {body:comment,parentId}=await body(c,z.object({body:z.string().trim().min(1).max(1200),parentId:z.string().uuid().optional().nullable()}));
    if(parentId) {
      const parent=checked(await c.get('db').from('comments').select('id,parent_id').eq('id',parentId).eq('post_id',id.data).is('deleted_at',null).maybeSingle());
      if(!parent||parent.parent_id) fail(400,'Reply to a top-level comment.');
    }
    const created=checked(await c.get('db').from('comments').insert({post_id:id.data,author_id:user.id,parent_id:parentId||null,body:comment}).select('id,created_at').single());
    const post=checked(await c.get('admin').from('posts').select('author_id').eq('id',id.data).maybeSingle());
    if(post?.author_id&&post.author_id!==user.id) await c.get('admin').from('notifications').insert({recipient_id:post.author_id,actor_id:user.id,kind:'comment',entity_type:'post',entity_id:id.data,body:'Someone commented on your post.'});
    return c.json({comment:{id:created!.id,createdAt:created!.created_at}},201);
  });
  app.patch('/api/comments/:id', async c => {
    const {user}=await member(c), id=z.string().uuid().safeParse(c.req.param('id'));
    if(!id.success) fail(400,'Invalid comment.');
    const {body:content}=await body(c,z.object({body:z.string().trim().min(1).max(1200)}));
    const row=checked(await c.get('db').from('comments').update({body:content}).eq('id',id.data).eq('author_id',user.id).is('deleted_at',null).select('id').maybeSingle());
    if(!row) fail(404,'Comment not found.');
    return c.json({ok:true});
  });
  app.delete('/api/comments/:id', async c => {
    const {user}=await member(c), id=z.string().uuid().safeParse(c.req.param('id'));
    if(!id.success) fail(400,'Invalid comment.');
    const row=checked(await c.get('db').from('comments').update({deleted_at:new Date().toISOString()}).eq('id',id.data).eq('author_id',user.id).is('deleted_at',null).select('id').maybeSingle());
    if(!row) fail(404,'Comment not found.');
    return c.json({ok:true});
  });
  app.get('/api/projects', async c => {
    await member(c); const rows=checked(await c.get('db').from('projects').select('*').order('updated_at',{ascending:false}).limit(50))||[]; return c.json({projects:rows});
  });
  app.post('/api/projects', async c => {
    const {user}=await member(c); await rate(c.get('admin'),`projects:${user.id}`,20,3600);
    const input=await body(c,z.object({title:z.string().trim().min(2).max(120),tagline:z.string().max(180).default(''),description:z.string().max(5000).default(''),tags:z.array(z.string().trim().min(1).max(40)).max(12).default([]),liveUrl:z.string().url().startsWith('https://').optional().nullable(),githubUrl:z.string().url().startsWith('https://').optional().nullable(),role:z.string().max(80).default(''),visibility:z.enum(['members','public','private']).default('members')}));
    const row=checked(await c.get('db').from('projects').insert({owner_id:user.id,title:input.title,tagline:input.tagline,description:input.description,tags:input.tags,live_url:input.liveUrl||null,github_url:input.githubUrl||null,role:input.role,visibility:input.visibility}).select('*').single()); return c.json({project:row},201);
  });
  app.delete('/api/projects/:id', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid project.'); checked(await c.get('db').from('projects').delete().eq('id',id.data).eq('owner_id',user.id)); return c.json({ok:true}); });
  app.post('/api/projects/:id/collaborators', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid project.'); const {userId}=await body(c,z.object({userId:z.string().uuid()})); const result=checked(await c.get('db').from('project_collaborators').insert({project_id:id.data,user_id:userId,invited_by:user.id}).select('project_id,user_id,status').single()); return c.json({collaborator:result},201); });
  app.post('/api/projects/:id/collaborators/respond', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid project.'); const {status}=await body(c,z.object({status:z.enum(['accepted','declined'])})); const result=checked(await c.get('db').from('project_collaborators').update({status}).eq('project_id',id.data).eq('user_id',user.id).select('status'))||[]; if(!result.length) fail(404,'Invitation not found.'); return c.json({status}); });
  app.get('/api/experiences', async c => { const {user}=await member(c); return c.json({experiences:checked(await c.get('db').from('experiences').select('*').eq('user_id',user.id).order('started_on',{ascending:false}) )||[]}); });
  app.post('/api/experiences', async c => { const {user}=await member(c); const input=await body(c,z.object({kind:z.enum(['education','work','volunteering','achievement','certificate']),title:z.string().trim().min(2).max(140),organization:z.string().max(160).default(''),description:z.string().max(1600).default(''),startedOn:z.iso.date().optional().nullable(),endedOn:z.iso.date().optional().nullable(),credentialUrl:z.string().url().startsWith('https://').optional().nullable()})); const row=checked(await c.get('db').from('experiences').insert({user_id:user.id,kind:input.kind,title:input.title,organization:input.organization,description:input.description,started_on:input.startedOn||null,ended_on:input.endedOn||null,credential_url:input.credentialUrl||null}).select('*').single()); return c.json({experience:row},201); });
  app.delete('/api/experiences/:id', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid experience.'); checked(await c.get('db').from('experiences').delete().eq('id',id.data).eq('user_id',user.id)); return c.json({ok:true}); });
  app.post('/api/projects/import-github', async c => { await member(c); const {url}=await body(c,z.object({url:z.string().url().startsWith('https://')})); const parsed=new URL(url); if(parsed.hostname.toLowerCase()!=='github.com') fail(400,'Enter a public GitHub repository URL.'); const [owner,repo]=parsed.pathname.split('/').filter(Boolean); if(!owner||!repo||owner.length>39||repo.length>100) fail(400,'Enter a repository like https://github.com/owner/project.'); const fetched=await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo.replace(/\.git$/,''))}`,{headers:{Accept:'application/vnd.github+json','User-Agent':'Campus-Club'},signal:AbortSignal.timeout(7000)}).catch(()=>null); if(!fetched) fail(503,'GitHub could not be reached. Try again shortly.'); const response=fetched!; if(!response.ok) fail(response.status===404?404:503,'Could not import that public repository. Check its URL and try again.'); const data=await response.json() as Row; const langs=await fetch(String(data.languages_url),{headers:{Accept:'application/vnd.github+json','User-Agent':'Campus-Club'},signal:AbortSignal.timeout(7000)}).then(r=>r.ok?r.json():{}).catch(()=>({})); return c.json({project:{title:data.name,description:data.description||'',githubUrl:data.html_url,tags:Object.keys(langs as object)}}); });
  app.get('/api/collaboration', async c => {
    const {user}=await member(c); const parsed=z.object({type:z.enum(['','project','hackathon','cofounder']).default(''),q:z.string().max(80).default('')}).safeParse(c.req.query()); if(!parsed.success) fail(400,'Check the collaboration filters.');
    const filters=parsed.data!; let query=c.get('db').from('collaboration_requests').select('*').eq('status','open').order('created_at',{ascending:false}).limit(50);
    if(filters.type) query=query.eq('kind',filters.type); if(filters.q) query=query.ilike('title',`%${filters.q}%`);
    const rows=checked(await query)||[], ids=[...new Set(rows.map((r:Row)=>r.owner_id))], profiles=ids.length?checked(await c.get('db').from('member_profiles').select('id,name,role').in('id',ids))||[]:[], index=new Map(profiles.map((p:Row)=>[p.id,p]));
    const teams=rows.length?checked(await c.get('db').from('teams').select('id,request_id').in('request_id',rows.map((r:Row)=>r.id)))||[]:[];
    const my=rows.map((r:Row)=>({id:r.id,kind:r.kind,title:r.title,idea:r.idea,skillsNeeded:r.skills_needed,openSpots:r.open_spots,hoursPerWeek:r.hours_per_week,deadline:r.deadline,teamId:teams.find((t:Row)=>t.request_id===r.id)?.id||null,remote:r.remote,city:r.city,status:r.status,createdAt:r.created_at,owner:index.get(r.owner_id)||null,isMine:r.owner_id===user.id})); return c.json({requests:my});
  });
  app.post('/api/collaboration', async c => {
    const {user}=await member(c); await requireLegal(c,user.id); await rate(c.get('admin'),`requests:${user.id}`,12,3600);
    const input=await body(c,z.object({kind:z.enum(['project','hackathon','cofounder']),title:z.string().trim().min(4).max(140),idea:z.string().trim().min(10).max(3000),skillsNeeded:z.array(z.string().trim().min(1).max(40)).max(12).default([]),openSpots:z.number().int().min(1).max(50).default(1),hoursPerWeek:z.number().int().min(0).max(60).default(5),deadline:z.iso.date().optional().nullable(),remote:z.boolean().default(true),city:z.string().max(100).default('')}));
    const row=checked(await c.get('db').from('collaboration_requests').insert({owner_id:user.id,kind:input.kind,title:input.title,idea:input.idea,skills_needed:input.skillsNeeded,open_spots:input.openSpots,hours_per_week:input.hoursPerWeek,deadline:input.deadline||null,remote:input.remote,city:input.city}).select('*').single()); return c.json({request:row},201);
  });
  app.post('/api/collaboration/:id/pitches', async c => {
    const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid request.'); await rate(c.get('admin'),`pitches:${user.id}`,20,3600);
    const {pitch}=await body(c,z.object({pitch:z.string().trim().min(1).max(200)})); const row=checked(await c.get('db').from('pitches').insert({request_id:id.data,applicant_id:user.id,pitch}).select('id,status,created_at').single());
    const request=checked(await c.get('admin').from('collaboration_requests').select('owner_id,title').eq('id',id.data).maybeSingle()); if(request?.owner_id) { await c.get('admin').from('notifications').insert({recipient_id:request.owner_id,actor_id:user.id,kind:'pitch',entity_type:'request',entity_id:id.data,body:`A new pitch arrived for ${request.title}.`}); await emailAlert(c.get('admin'),c.get('config'),request.owner_id,'A new Campus Club pitch',`A new pitch arrived for ${request.title}. Sign in to review it.`); } return c.json({pitch:row},201);
  });
  app.get('/api/collaboration/:id/pitches', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid request.'); const db=c.get('db'), rows=checked(await db.from('pitches').select('id,applicant_id,pitch,status,created_at').eq('request_id',id.data).order('created_at',{ascending:false}))||[], applicantIds=[...new Set(rows.map((p:Row)=>p.applicant_id))], profiles=applicantIds.length?checked(await db.from('member_profiles').select('id,name,username,role,headline,institution_name').in('id',applicantIds))||[]:[], index=new Map(profiles.map((p:Row)=>[p.id,p])); return c.json({pitches:rows.map((p:Row)=>({...p,applicant:index.get(p.applicant_id)||null,ownerId:user.id}))}); });
  app.patch('/api/pitches/:id', async c => { await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid pitch.'); const {action}=await body(c,z.object({action:z.enum(['shortlist','accept','decline'])})); const admin=c.get('admin'), target=checked(await admin.from('pitches').select('applicant_id').eq('id',id.data).maybeSingle()); rpcResult(checked(await c.get('db').rpc('decide_pitch',{p_pitch:id.data,p_action:action}))); if(action==='accept'&&target?.applicant_id) await emailAlert(admin,c.get('config'),target.applicant_id,'Your Campus Club pitch was accepted','Your pitch was accepted. Sign in to join the team space and meet your collaborators.'); return c.json({ok:true}); });
  app.get('/api/communities', async c => {
    const {user}=await member(c), db=c.get('db'), groups=checked(await db.from('communities').select('*').order('name').limit(100))||[];
    const joins=groups.length?checked(await db.from('community_members').select('community_id').eq('user_id',user.id).in('community_id',groups.map((g:Row)=>g.id)))||[]:[]; const joined=new Set(joins.map((j:Row)=>j.community_id));
    return c.json({communities:groups.map((g:Row)=>({id:g.id,slug:g.slug,name:g.name,description:g.description,domainTag:g.domain_tag,joined:joined.has(g.id)}))});
  });
  app.post('/api/communities/:id/join', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid community.'); checked(await c.get('db').from('community_members').upsert({community_id:id.data,user_id:user.id},{onConflict:'community_id,user_id'})); return c.json({joined:true}); });
  app.delete('/api/communities/:id/join', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid community.'); checked(await c.get('db').from('community_members').delete().eq('community_id',id.data).eq('user_id',user.id)); return c.json({joined:false}); });
  app.get('/api/communities/:id/posts', async c => { await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid community.'); const rows=checked(await c.get('db').from('community_posts').select('*').eq('community_id',id.data).order('created_at',{ascending:false}).limit(50))||[]; return c.json({posts:rows}); });
  app.post('/api/communities/:id/posts', async c => { const {user}=await member(c); await requireLegal(c,user.id); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid community.'); await rate(c.get('admin'),`community-posts:${user.id}`,25,3600); const {body:content,resourceUrl,pinned}=await body(c,z.object({body:z.string().trim().min(1).max(3000),resourceUrl:z.string().url().max(1000).optional(),pinned:z.boolean().default(false)})); checked(await c.get('db').from('community_posts').insert({community_id:id.data,author_id:user.id,body:content,resource_url:resourceUrl||null,pinned:!!resourceUrl&&pinned})); return c.json({ok:true},201); });
  app.get('/api/communities/:id/members', async c => { await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid community.'); const db=c.get('db'), joins=checked(await db.from('community_members').select('user_id').eq('community_id',id.data).limit(100))||[], ids=joins.map((j:Row)=>j.user_id), profiles=ids.length?checked(await db.from('member_profiles').select('*').in('id',ids))||[]:[]; return c.json({members:await Promise.all(profiles.map((p:Row)=>publicProfile(p,db)))}); });
  app.post('/api/organizers', async c => { const {user}=await member(c); const input=await body(c,z.object({name:z.string().trim().min(2).max(160),website:z.string().url().startsWith('https://').optional().nullable(),description:z.string().max(2000).default('')})); const row=checked(await c.get('db').from('organizers').insert({owner_id:user.id,name:input.name,website:input.website||null,description:input.description}).select('id,name,status').single()); return c.json({organizer:row},201); });
  app.get('/api/events', async c => {
    const {user}=await member(c), db=c.get('db'); const parsed=z.object({type:z.string().max(40).default(''),from:z.string().datetime().optional()}).safeParse(c.req.query()); if(!parsed.success) fail(400,'Check the event filters.'); let query=db.from('events').select('id,organizer_id,title,description,event_type,starts_at,ends_at,deadline,venue,online_url,city,prize,eligibility,signup_url,featured_until').eq('status','published').order('starts_at').limit(100); if(parsed.data!.type) query=query.eq('event_type',parsed.data!.type); if(parsed.data!.from) query=query.gte('starts_at',parsed.data!.from); const events=checked(await query)||[], ids=events.map((e:Row)=>e.id), saves=ids.length?checked(await db.from('event_saves').select('event_id').eq('user_id',user.id).in('event_id',ids))||[]:[], set=new Set(saves.map((s:Row)=>s.event_id)); return c.json({events:events.map((e:Row)=>({...e,saved:set.has(e.id),sponsored:Boolean(e.featured_until&&new Date(e.featured_until)>new Date())}))});
  });
  app.post('/api/events', async c => {
    const {user}=await member(c); const input=await body(c,z.object({organizerId:z.string().uuid(),title:z.string().trim().min(4).max(160),description:z.string().max(5000).default(''),eventType:z.string().trim().min(2).max(40),startsAt:z.iso.datetime(),endsAt:z.iso.datetime().optional().nullable(),deadline:z.iso.datetime().optional().nullable(),venue:z.string().max(240).default(''),onlineUrl:z.string().url().startsWith('https://').optional().nullable(),city:z.string().max(100).default(''),prize:z.string().max(500).default(''),eligibility:z.string().max(1000).default(''),signupUrl:z.string().url().startsWith('https://')}));
    const row=checked(await c.get('db').from('events').insert({organizer_id:input.organizerId,title:input.title,description:input.description,event_type:input.eventType,starts_at:input.startsAt,ends_at:input.endsAt||null,deadline:input.deadline||null,venue:input.venue,online_url:input.onlineUrl||null,city:input.city,prize:input.prize,eligibility:input.eligibility,signup_url:input.signupUrl,status:'draft'}).select('id,title,status').single()); return c.json({event:row,submittedBy:user.id},201);
  });
  app.post('/api/events/:id/save', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid event.'); const db=c.get('db'), saved=checked(await db.from('event_saves').select('event_id').eq('event_id',id.data).eq('user_id',user.id).maybeSingle()); if(saved){checked(await db.from('event_saves').delete().eq('event_id',id.data).eq('user_id',user.id));return c.json({saved:false});} checked(await db.from('event_saves').insert({event_id:id.data,user_id:user.id}));return c.json({saved:true}); });
  app.post('/api/events/:id/signup-click', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid event.'); const event=checked(await c.get('db').from('events').select('signup_url').eq('id',id.data).eq('status','published').maybeSingle()); if(!event) fail(404,'Event not found.'); await rate(c.get('admin'),`event-click:${user.id}:${id.data}`,30,3600); checked(await c.get('db').from('event_metrics').insert({event_id:id.data,actor_id:user.id,kind:'signup_click'})); return c.json({url:event!.signup_url}); });
  app.post('/api/conversations/open', async c => { await member(c); const {recipientId}=await body(c,z.object({recipientId:z.string().uuid()})); const result=rpcResult(checked(await c.get('db').rpc('open_direct_conversation',{p_recipient:recipientId}))); return c.json({conversationId:result.conversationId}); });
  app.get('/api/chat/realtime-token', async c => { await member(c); const {data,error}=await c.get('db').auth.getSession(), session=data.session; if(error||!session) return fail(401,'Your chat session expired. Please log in again.','UNAUTHENTICATED'); return c.json({accessToken:session.access_token,expiresAt:session.expires_at}); });
  app.get('/api/conversations', async c => { const {user}=await member(c); const db=c.get('db'), memberships=checked(await db.from('conversation_members').select('conversation_id,muted,last_read_at').eq('user_id',user.id).order('joined_at',{ascending:false}).limit(100))||[], ids=memberships.map((m:Row)=>m.conversation_id); if(!ids.length) return c.json({conversations:[]}); const [conversations,members,messages]=await Promise.all([db.from('conversations').select('*').in('id',ids),db.from('conversation_members').select('conversation_id,user_id').in('conversation_id',ids),db.from('messages').select('conversation_id,body,created_at,sender_id').in('conversation_id',ids).is('deleted_at',null).order('created_at',{ascending:false}).limit(1000)]); if(conversations.error||members.error||messages.error) fail(503,'Could not load messages.'); const recent=new Map<string,Row>(), unread=new Map<string,number>(); for(const m of messages.data||[]){if(!recent.has(m.conversation_id)) recent.set(m.conversation_id,m); const membership=memberships.find((entry:Row)=>entry.conversation_id===m.conversation_id); if(m.sender_id!==user.id&&(!membership?.last_read_at||m.created_at>membership.last_read_at)) unread.set(m.conversation_id,(unread.get(m.conversation_id)||0)+1);} const others=[...new Set((members.data||[]).filter((m:Row)=>m.user_id!==user.id).map((m:Row)=>m.user_id))]; const people=others.length?checked(await db.from('member_profiles').select('*').in('id',others))||[]:[], names=new Map(people.map((p:Row)=>[p.id,p])); const previews=new Map(await Promise.all(people.map(async(p:Row)=>[p.id,await publicProfile(p,db)] as const))); return c.json({conversations:(conversations.data||[]).map((item:Row)=>({id:item.id,kind:item.kind,teamId:item.team_id,memberNames:(members.data||[]).filter((m:Row)=>m.conversation_id===item.id&&m.user_id!==user.id).map((m:Row)=>names.get(m.user_id)?.name||'member'),members:(members.data||[]).filter((m:Row)=>m.conversation_id===item.id&&m.user_id!==user.id).map((m:Row)=>({id:m.user_id,name:names.get(m.user_id)?.name||'member',avatarUrl:previews.get(m.user_id)?.avatarUrl})),lastMessage:recent.get(item.id)||null,muted:memberships.find((m:Row)=>m.conversation_id===item.id)?.muted||false,unreadCount:unread.get(item.id)||0}))}); });
  app.get('/api/conversations/:id/messages', async c => { await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid conversation.'); const messages=checked(await c.get('db').from('messages').select('id,sender_id,body,created_at,read_at').eq('conversation_id',id.data).is('deleted_at',null).order('created_at',{ascending:false}).limit(100))||[]; return c.json({messages:messages.reverse()}); });
  app.post('/api/conversations/:id/messages', async c => {
    const {user}=await member(c), id=z.string().uuid().safeParse(c.req.param('id'));
    if(!id.success) fail(400,'Invalid conversation.');
    await rate(c.get('admin'),`messages:${user.id}`,180,3600);
    const {body:content}=await body(c,z.object({body:z.string().trim().min(1).max(4000)}));
    const result=checked(await c.get('db').from('messages').insert({conversation_id:id.data,sender_id:user.id,body:content}).select('id,created_at').single());
    const members=checked(await c.get('admin').from('conversation_members').select('user_id,muted').eq('conversation_id',id.data))||[];
    for(const m of members) if(m.user_id!==user.id&&!m.muted) {
      const unread=checked(await c.get('admin').from('notifications').select('id').eq('recipient_id',m.user_id).eq('kind','message').eq('entity_id',id.data).is('read_at',null).limit(1).maybeSingle());
      if(!unread) await c.get('admin').from('notifications').insert({recipient_id:m.user_id,actor_id:user.id,kind:'message',entity_type:'conversation',entity_id:id.data,body:'You have a new message.'});
    }
    return c.json({message:result},201);
  });
  app.post('/api/conversations/:id/read', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid conversation.'); checked(await c.get('db').from('conversation_members').update({last_read_at:new Date().toISOString()}).eq('conversation_id',id.data).eq('user_id',user.id)); return c.json({ok:true}); });
  app.patch('/api/conversations/:id/preferences', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid conversation.'); const {muted}=await body(c,z.object({muted:z.boolean()})); const changed=checked(await c.get('db').from('conversation_members').update({muted}).eq('conversation_id',id.data).eq('user_id',user.id).select('muted')); if(!changed?.length) fail(404,'Conversation not found.'); return c.json({muted}); });
  app.get('/api/teams', async c => { const {user}=await member(c); const db=c.get('db'), members=checked(await db.from('team_members').select('team_id,role').eq('user_id',user.id))||[], ids=members.map((r:Row)=>r.team_id), teams=ids.length?checked(await db.from('teams').select('*').in('id',ids))||[]:[], tasks=ids.length?checked(await db.from('team_tasks').select('*').in('team_id',ids).order('created_at'))||[]:[]; return c.json({teams:teams.map((t:Row)=>({...t,role:members.find((m:Row)=>m.team_id===t.id)?.role,tasks:tasks.filter((task:Row)=>task.team_id===t.id)}))}); });
  app.post('/api/teams/:id/tasks', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid team.'); const {title,assignedTo}=await body(c,z.object({title:z.string().trim().min(2).max(180),assignedTo:z.string().uuid().optional().nullable()})); const task=checked(await c.get('db').from('team_tasks').insert({team_id:id.data,title,assigned_to:assignedTo||null,created_by:user.id}).select('*').single()); return c.json({task},201); });
  app.patch('/api/tasks/:id', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid task.'); const {done}=await body(c,z.object({done:z.boolean()})); checked(await c.get('db').from('team_tasks').update({done}).eq('id',id.data)); return c.json({ok:true,actor:user.id}); });
  app.get('/api/mentorship', async c => { await member(c); const slots=checked(await c.get('db').from('mentorship_slots').select('id,mentor_id,starts_at,minutes,topic,status').eq('status','open').gte('starts_at',new Date().toISOString()).order('starts_at').limit(100))||[], ids=[...new Set(slots.map((s:Row)=>s.mentor_id))], mentors=ids.length?checked(await c.get('db').from('member_profiles').select('id,name,role,headline,institution_name').in('id',ids))||[]:[], index=new Map(mentors.map((m:Row)=>[m.id,m])); return c.json({slots:slots.map((s:Row)=>({...s,mentor:index.get(s.mentor_id)||null}))}); });
  app.post('/api/mentorship/slots', async c => { const {user}=await member(c); const input=await body(c,z.object({startsAt:z.iso.datetime(),minutes:z.number().int().min(15).max(120),topic:z.string().max(180).default('')})); const slot=checked(await c.get('db').from('mentorship_slots').insert({mentor_id:user.id,starts_at:input.startsAt,minutes:input.minutes,topic:input.topic}).select('*').single()); return c.json({slot},201); });
  app.post('/api/mentorship/:id/book', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid mentorship slot.'); const {note}=await body(c,z.object({note:z.string().max(1000).default('')})); const booking=checked(await c.get('db').from('mentorship_bookings').insert({slot_id:id.data,student_id:user.id,note}).select('id,status').single()); checked(await c.get('db').from('mentorship_slots').update({status:'booked'}).eq('id',id.data).eq('status','open')); return c.json({booking},201); });
  app.get('/api/notifications', async c => {
    const {user}=await member(c), db=c.get('db');
    const rows=checked(await db.from('notifications').select('id,actor_id,kind,entity_type,entity_id,body,read_at,created_at').eq('recipient_id',user.id).order('created_at',{ascending:false}).limit(100))||[];
    const actors=[...new Set(rows.map((r:Row)=>r.actor_id).filter(Boolean))], pitches=rows.filter((r:Row)=>r.entity_type==='pitch').map((r:Row)=>r.entity_id);
    const [profiles,pitchRows]=await Promise.all([
      actors.length?db.from('member_profiles').select('id,name').in('id',actors):Promise.resolve({data:[],error:null}),
      pitches.length?db.from('pitches').select('id,request_id').in('id',pitches):Promise.resolve({data:[],error:null})
    ]);
    if(profiles.error||pitchRows.error) fail(503,'Could not load activity.');
    const names=new Map((profiles.data||[]).map((p:Row)=>[p.id,p.name])), requests=new Map((pitchRows.data||[]).map((p:Row)=>[p.id,p.request_id]));
    const notifications=groupActivity(rows.map((r:Row)=>({id:String(r.id),kind:String(r.kind),entity_type:r.entity_type||null,entity_id:r.entity_id||null,read_at:r.read_at||null,created_at:r.created_at,actor_id:r.actor_id,body:r.body,actorName:names.get(r.actor_id)||'Club member',targetType:r.entity_type==='pitch'&&requests.has(r.entity_id)?'request':r.entity_type,targetId:requests.get(r.entity_id)||r.entity_id})));
    return c.json({notifications,unread:notifications.filter((r:Row)=>!r.read_at).length});
  });
  app.post('/api/notifications/read-all', async c => {
    const {user}=await member(c);
    checked(await c.get('db').from('notifications').update({read_at:new Date().toISOString()}).eq('recipient_id',user.id).is('read_at',null));
    return c.json({ok:true});
  });
  app.post('/api/notifications/:id/read', async c => {
    const {user}=await member(c), id=z.string().uuid().safeParse(c.req.param('id')), db=c.get('db');
    if(!id.success) fail(400,'Invalid notification.');
    const notice=checked(await db.from('notifications').select('kind,entity_id,entity_type').eq('id',id.data).eq('recipient_id',user.id).maybeSingle());
    let update=db.from('notifications').update({read_at:new Date().toISOString()}).eq('recipient_id',user.id);
    if(notice?.entity_id&&((notice.kind==='like'&&notice.entity_type==='post')||(notice.kind==='message'&&notice.entity_type==='conversation')))
      update=update.eq('kind',notice.kind).eq('entity_id',notice.entity_id);
    else update=update.eq('id',id.data);
    checked(await update);return c.json({ok:true});
  });
  app.get('/api/settings', async c => { const {user}=await member(c); let settings=checked(await c.get('db').from('user_settings').select('*').eq('user_id',user.id).maybeSingle()); if(!settings) settings=checked(await c.get('db').from('user_settings').insert({user_id:user.id}).select('*').single()); return c.json({settings}); });
  app.put('/api/settings', async c => { const {user}=await member(c); const input=await body(c,z.object({profileVisibility:z.enum(['members','connections','private','public']),messagePolicy:z.enum(['connections','members','nobody']),emailAlerts:z.boolean(),inAppAlerts:z.boolean(),theme:z.enum(['light','dark','system'])})); const settings=checked(await c.get('db').from('user_settings').upsert({user_id:user.id,profile_visibility:input.profileVisibility,message_policy:input.messagePolicy,email_alerts:input.emailAlerts,in_app_alerts:input.inAppAlerts,theme:input.theme,updated_at:new Date().toISOString()},{onConflict:'user_id'}).select('*').single()); checked(await c.get('db').from('profiles').update({visibility:input.profileVisibility,message_policy:input.messagePolicy}).eq('id',user.id)); return c.json({settings}); });
  app.post('/api/reports', async c => {
    const {user}=await member(c);
    const input=await body(c,z.object({targetUserId:z.string().uuid().optional(),postId:z.string().uuid().optional(),commentId:z.string().uuid().optional(),messageId:z.string().uuid().optional(),reason:z.string().trim().min(5).max(1200)}).refine(v=>[v.targetUserId,v.postId,v.commentId,v.messageId].filter(Boolean).length===1));
    const report=checked(await c.get('db').from('reports').insert({reporter_id:user.id,target_user_id:input.targetUserId||null,post_id:input.postId||null,comment_id:input.commentId||null,message_id:input.messageId||null,reason:input.reason}).select('id,status').single());
    return c.json({report},201);
  });
  app.post('/api/legal/accept', async c => { const {user}=await member(c,false); await body(c,z.object({accepted:z.literal(true)})); checked(await c.get('admin').from('legal_acceptances').upsert(['terms','privacy','community'].map(document=>({user_id:user.id,document,version:legalVersion})),{onConflict:'user_id,document,version'}),'legal acceptance save'); return c.json({ok:true}); });
  app.get('/api/data-export', async c => { const {user}=await member(c,false), db=c.get('db'); const profile=checked(await db.from('profiles').select('*').eq('id',user.id).maybeSingle()), membership=checked(await db.from('memberships').select('institutional_email,domain,verified_at').eq('user_id',user.id).maybeSingle()), [projects,posts,experiences,connections,notifications]=await Promise.all([db.from('projects').select('*').eq('owner_id',user.id),db.from('posts').select('*').eq('author_id',user.id),db.from('experiences').select('*').eq('user_id',user.id),db.from('connections').select('*').or(`sender_id.eq.${user.id},recipient_id.eq.${user.id}`),db.from('notifications').select('*').eq('recipient_id',user.id)]); if([projects,posts,experiences,connections,notifications].some(r=>r.error)) fail(503,'Could not export your data.'); c.header('Content-Disposition','attachment; filename="campus-club-data.json"'); return c.json({exportedAt:new Date().toISOString(),account:{id:user.id,email:user.email,createdAt:user.created_at},profile,membership,projects:projects.data,posts:posts.data,experiences:experiences.data,connections:connections.data,notifications:notifications.data}); });
  app.post('/api/account/change-password', async c => { const user=await getUser(c), input=await body(c,z.object({currentPassword:z.string().min(1).max(128),newPassword:passwordSchema})); if(!user.email||!await credentialsMatch(c.get('config'),user.email,input.currentPassword)) fail(401,'The current password did not match.','CURRENT_PASSWORD_INVALID'); const result=await c.get('db').auth.updateUser({password:input.newPassword}); if(result.error) fail(400,'Could not change your password. Try again.'); await c.get('db').auth.signOut({scope:'others'}); return c.json({ok:true,otherSessionsClosed:true}); });
  app.post('/api/account/change-email', async c => { const user=await getUser(c), input=await body(c,z.object({currentPassword:z.string().min(1).max(128),newEmail:emailSchema})); if(!user.email||!await credentialsMatch(c.get('config'),user.email,input.currentPassword)) fail(401,'The current password did not match.','CURRENT_PASSWORD_INVALID'); const result=await c.get('db').auth.updateUser({email:input.newEmail}); if(result.error) fail(400,'Could not start the email change. Check whether that address is already used.'); return c.json({ok:true,confirmationSent:true}); });
  app.delete('/api/account', async c => { const user=await getUser(c); await body(c,z.object({confirmEmail:emailSchema})).then(input=>{if(input.confirmEmail!==user.email?.toLowerCase()) fail(400,'Type the email address on this account to confirm deletion.');}); const result=await c.get('admin').auth.admin.deleteUser(user.id); if(result.error) fail(503,'Could not delete the account. Please try again.'); await c.get('db').auth.signOut({scope:'local'}); return c.json({ok:true}); });
  app.get('/api/account/sessions', async c => { await getUser(c); const {data}=await c.get('db').auth.getSession(), session=data?.session; return c.json({sessions:session?[{current:true,createdAt:session.user.created_at,expiresAt:session.expires_at?new Date(session.expires_at*1000).toISOString():null}]:[],note:'Supabase does not expose a list for members of other device sessions. The password change action revokes other sessions.'}); });
  app.get('/api/admin/overview', async c => { const user=await getUser(c); if(user.app_metadata?.role!=='admin') fail(403,'Admin access required.'); const db=c.get('admin'); const [reports,organizers,members,posts,events]=await Promise.all([db.from('reports').select('id',{count:'exact',head:true}).eq('status','open'),db.from('organizers').select('id',{count:'exact',head:true}).eq('status','pending'),db.from('memberships').select('user_id',{count:'exact',head:true}),db.from('posts').select('id',{count:'exact',head:true}).is('deleted_at',null),db.from('events').select('id',{count:'exact',head:true}).eq('status','published')]); return c.json({counts:{openReports:reports.count||0,pendingOrganizers:organizers.count||0,verifiedMembers:members.count||0,activePosts:posts.count||0,publishedEvents:events.count||0}}); });
  app.get('/api/admin/reports', async c => { const user=await getUser(c); if(user.app_metadata?.role!=='admin') fail(403,'Admin access required.'); return c.json({reports:checked(await c.get('admin').from('reports').select('*').order('created_at',{ascending:false}).limit(100))||[]}); });
  app.patch('/api/admin/reports/:id', async c => { const user=await getUser(c); if(user.app_metadata?.role!=='admin') fail(403,'Admin access required.'); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid report.'); const {status}=await body(c,z.object({status:z.enum(['reviewing','actioned','dismissed','appeal'])})); const db=c.get('admin'); checked(await db.from('reports').update({status,reviewed_by:user.id,reviewed_at:new Date().toISOString()}).eq('id',id.data)); await db.from('admin_audit').insert({actor_id:user.id,action:`report_${status}`,target_type:'report',target_id:id.data}); return c.json({ok:true}); });
  app.get('/api/admin/organizers', async c => { const user=await getUser(c); if(user.app_metadata?.role!=='admin') fail(403,'Admin access required.'); return c.json({organizers:checked(await c.get('admin').from('organizers').select('*').order('created_at',{ascending:false}).limit(100))||[]}); });
  app.patch('/api/admin/organizers/:id', async c => { const user=await getUser(c); if(user.app_metadata?.role!=='admin') fail(403,'Admin access required.'); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid organizer.'); const {status}=await body(c,z.object({status:z.enum(['approved','rejected'])})); const db=c.get('admin'); checked(await db.from('organizers').update({status}).eq('id',id.data)); await db.from('admin_audit').insert({actor_id:user.id,action:`organizer_${status}`,target_type:'organizer',target_id:id.data}); return c.json({ok:true}); });
  app.patch('/api/admin/events/:id/feature', async c => { const user=await getUser(c); if(user.app_metadata?.role!=='admin') fail(403,'Admin access required.'); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid event.'); const {invoiceId,days}=await body(c,z.object({invoiceId:z.string().uuid(),days:z.number().int().min(1).max(60)})); const db=c.get('admin'), invoice=checked(await db.from('invoices').select('id,status,event_id').eq('id',invoiceId).maybeSingle()); if(!invoice||invoice.event_id!==id.data||invoice.status!=='paid') fail(400,'Mark the matching invoice paid before featuring this event.'); checked(await db.from('events').update({status:'published',featured_until:new Date(Date.now()+days*86400000).toISOString()}).eq('id',id.data)); await db.from('admin_audit').insert({actor_id:user.id,action:'event_featured',target_type:'event',target_id:id.data,details:{invoiceId,days}}); return c.json({ok:true}); });
  app.patch('/api/admin/invoices/:id', async c => { const user=await getUser(c); if(user.app_metadata?.role!=='admin') fail(403,'Admin access required.'); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid invoice.'); const {status}=await body(c,z.object({status:z.enum(['paid','rejected'])})); const db=c.get('admin'); checked(await db.from('invoices').update({status,reviewed_by:user.id,reviewed_at:new Date().toISOString()}).eq('id',id.data)); await db.from('admin_audit').insert({actor_id:user.id,action:`invoice_${status}`,target_type:'invoice',target_id:id.data}); return c.json({ok:true}); });
  app.post('/api/admin/users/:id/suspend', async c => { const user=await getUser(c); if(user.app_metadata?.role!=='admin') fail(403,'Admin access required.'); const parsedId=z.string().uuid().safeParse(c.req.param('id')); const targetId=parsedId.success?parsedId.data:''; if(!targetId||targetId===user.id) fail(400,'Choose another account.'); const {suspend}=await body(c,z.object({suspend:z.boolean()})); const result=await c.get('admin').auth.admin.updateUserById(targetId,{ban_duration:suspend?'876000h':'none'}); if(result.error) fail(503,'Could not update that account.'); await c.get('admin').from('admin_audit').insert({actor_id:user.id,action:suspend?'user_suspended':'user_reinstated',target_type:'user',target_id:targetId}); return c.json({ok:true}); });
  app.delete('/api/admin/content/:type/:id', async c => { const user=await getUser(c); if(user.app_metadata?.role!=='admin') fail(403,'Admin access required.'); const type=z.enum(['post','comment','message']).safeParse(c.req.param('type')), id=z.string().uuid().safeParse(c.req.param('id')); if(!type.success||!id.success) fail(400,'Invalid content.'); const table=type.data==='post'?'posts':type.data==='comment'?'comments':'messages', update=type.data==='message'?{deleted_at:new Date().toISOString()}:{deleted_at:new Date().toISOString(),updated_at:new Date().toISOString()}; checked(await c.get('admin').from(table).update(update).eq('id',id.data)); await c.get('admin').from('admin_audit').insert({actor_id:user.id,action:'content_removed',target_type:type.data,target_id:id.data}); return c.json({ok:true}); });
  app.get('/api/organizer/dashboard', async c => { const {user}=await member(c); const db=c.get('db'), orgs=checked(await db.from('organizers').select('*').eq('owner_id',user.id))||[], ids=orgs.map((o:Row)=>o.id), events=ids.length?checked(await db.from('events').select('*').in('organizer_id',ids).order('starts_at'))||[]:[], eventIds=events.map((e:Row)=>e.id), metrics=eventIds.length?checked(await db.from('event_metrics').select('event_id,kind').in('event_id',eventIds))||[]:[], saves=eventIds.length?checked(await db.from('event_saves').select('event_id').in('event_id',eventIds))||[]:[]; return c.json({organizers:orgs,events:events.map((e:Row)=>({...e,views:metrics.filter((m:Row)=>m.event_id===e.id&&m.kind==='view').length,signupClicks:metrics.filter((m:Row)=>m.event_id===e.id&&m.kind==='signup_click').length,saves:saves.filter((s:Row)=>s.event_id===e.id).length}))}); });
  app.post('/api/events/:id/submit', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid event.'); const event=checked(await c.get('db').from('events').select('id,organizer_id').eq('id',id.data).maybeSingle()); if(!event) fail(404,'Event not found.'); const org=checked(await c.get('db').from('organizers').select('status,owner_id').eq('id',event!.organizer_id).maybeSingle()); if(org?.owner_id!==user.id||org.status!=='approved') fail(403,'An approved organizer account is required.'); checked(await c.get('db').from('events').update({status:'published'}).eq('id',id.data)); return c.json({ok:true}); });
  app.post('/api/events/:id/invoices', async c => { const {user}=await member(c); const id=z.string().uuid().safeParse(c.req.param('id')); if(!id.success) fail(400,'Invalid event.'); const {amountCents}=await body(c,z.object({amountCents:z.number().int().min(100).max(10000000)})); const invoice=checked(await c.get('db').from('invoices').insert({event_id:id.data,amount_cents:amountCents,created_by:user.id}).select('id,status,amount_cents,currency').single()); return c.json({invoice},201); });
  app.get('/api/people', async c => {
    const {user} = await member(c); const db = c.get('db');
    const params = z.object({ q: z.string().max(80).default(''), role: z.enum(['', 'all', 'developer', 'designer', 'marketer', 'entrepreneur', 'exploring']).default(''), page: z.coerce.number().int().min(1).max(10000).default(1) }).safeParse(c.req.query());
    if (!params.success) fail(400, 'Check your search filters.');
    const { q, role, page } = params.data!;
    const matches = checked(await db.rpc('discover_people', { p_q: q, p_role: role, p_page: page }));
    const rows=matches.people as Row[], ids=rows.map(row=>row.id);
    const followed=ids.length?checked(await db.from('follows').select('followed_id').eq('follower_id',user.id).in('followed_id',ids))||[]:[];
    const following=new Set(followed.map((row:Row)=>row.followed_id));
    const people = await Promise.all(rows.map(async row => ({ ...await publicProfile(row, db), matchScore: row.match_score, matchReasons: row.match_reasons.length ? row.match_reasons.slice(0, 3) : ['A new perspective to explore'], connection: row.connection, following: following.has(row.id) })));
    return c.json({ people, page, hasMore: matches.hasMore });
  });
  app.get('/api/search', async c => {
    const {user}=await member(c), parsed=z.string().trim().min(2).max(80).safeParse(c.req.query('q')); if(!parsed.success) fail(400,'Enter at least two characters to search.'); const term=parsed.data!.replace(/[(),]/g,' ').trim(); if(term.length<2) fail(400,'Enter at least two searchable characters.'); const db=c.get('db'), pattern=`%${term.replace(/[%_\\]/g,'\\$&')}%`;
    const [matches,projects,posts,requests,events,communities]=await Promise.all([
      db.rpc('discover_people',{p_q:term.replace(/^@/,''),p_role:'',p_page:1}),
      db.from('projects').select('id,owner_id,title,tagline,description,visibility').or(`title.ilike.${pattern},tagline.ilike.${pattern}`).limit(8),
      db.from('posts').select('id,author_id,body,kind').is('deleted_at',null).ilike('body',pattern).limit(8),
      db.from('collaboration_requests').select('id,title,kind,owner_id,idea').eq('status','open').or(`title.ilike.${pattern},idea.ilike.${pattern}`).limit(8),
      db.from('events').select('id,title,event_type,starts_at,description').eq('status','published').or(`title.ilike.${pattern},description.ilike.${pattern}`).limit(8),
      db.from('communities').select('id,name,slug,description').or(`name.ilike.${pattern},description.ilike.${pattern},domain_tag.ilike.${pattern}`).limit(8)
    ]); if([matches,projects,posts,requests,events,communities].some(result=>result.error)) fail(503,'Search could not load. Try again.');
    const rows=(matches.data?.people||[]) as Row[], ids=rows.map(row=>row.id);
    const followed=ids.length?checked(await db.from('follows').select('followed_id').eq('follower_id',user.id).in('followed_id',ids))||[]:[];
    const following=new Set(followed.map((row:Row)=>row.followed_id));
    const people=await Promise.all(rows.map(async row=>({...await publicProfile(row,db),matchScore:row.match_score,matchReasons:row.match_reasons,following:following.has(row.id)})));
    return c.json({query:term,people,projects:(projects.data||[]).filter((p:Row)=>p.owner_id!==user.id||p.visibility!=='private'),posts:posts.data||[],requests:requests.data||[],events:events.data||[],communities:communities.data||[]});
  });
  app.get('/api/members/:id/followers/:direction', async c => {
    await member(c); const id=z.string().uuid().safeParse(c.req.param('id')), direction=z.enum(['followers','following']).safeParse(c.req.param('direction'));
    if(!id.success||!direction.success) fail(400,'Invalid follow list.');
    const db=c.get('db'), followers=direction.data==='followers', rows=checked(await db.from('follows').select('follower_id,followed_id').eq(followers?'followed_id':'follower_id',id.data).limit(100))||[];
    const ids=rows.map((r:Row)=>followers?r.follower_id:r.followed_id), people=ids.length?checked(await db.from('member_profiles').select('*').in('id',ids))||[]:[];
    return c.json({people:await Promise.all(people.map((p:Row)=>publicProfile(p,db)))});
  });
  app.post('/api/follows', async c => {
    const {user}=await member(c), {targetId}=await body(c,z.object({targetId:z.string().uuid()})), db=c.get('db');
    if(targetId===user.id) fail(400,'You can’t follow yourself.','SELF_FOLLOW');
    const target=checked(await db.from('member_profiles').select('id').eq('id',targetId).maybeSingle());
    if(!target) fail(404,'That profile is not available to follow.','NOT_FOUND');
    checked(await db.from('follows').upsert({follower_id:user.id,followed_id:targetId},{onConflict:'follower_id,followed_id',ignoreDuplicates:true}));
    return c.json({following:true});
  });
  app.delete('/api/follows/:targetId', async c => {
    const {user}=await member(c), targetId=z.string().uuid().safeParse(c.req.param('targetId'));
    if(!targetId.success) fail(400,'Choose a valid member.','INVALID_INPUT');
    if(targetId.data===user.id) fail(400,'You can’t follow yourself.','SELF_FOLLOW');
    checked(await c.get('db').from('follows').delete().eq('follower_id',user.id).eq('followed_id',targetId.data));
    return c.json({following:false});
  });
  app.get('/api/members/:username', async c => {
    const {user}=await member(c), db=c.get('db'), username=c.req.param('username').toLowerCase();
    const profile=checked(await db.from('member_profiles').select('*').eq('username',username).maybeSingle());
    if(!profile) fail(404,'Profile not found.');
    const [follow,connection,projects]=await Promise.all([
      db.from('follows').select('follower_id').eq('follower_id',user.id).eq('followed_id',profile!.id).maybeSingle(),
      db.from('connections').select('id,status,sender_id,recipient_id,note').or(`and(sender_id.eq.${user.id},recipient_id.eq.${profile!.id}),and(sender_id.eq.${profile!.id},recipient_id.eq.${user.id})`).maybeSingle(),
      db.from('projects').select('id,title,tagline,description,tags,live_url,github_url,role').eq('owner_id',profile!.id).limit(50)
    ]);
    if(follow.error||connection.error||projects.error) fail(503,'Could not load this profile.');
    const row=connection.data;
    return c.json({profile:await publicProfile(profile!,db),following:!!follow.data,
      connection:row&&['pending','accepted'].includes(row.status)?{id:row.id,status:row.status,direction:row.sender_id===user.id?'outgoing':'incoming',note:row.note}:null,
      projects:projects.data||[],isSelf:profile!.id===user.id});
  });
  app.get('/api/connections', async c => {
    const { user } = await member(c), db = c.get('db');
    const tab = z.enum(['incoming', 'sent', 'accepted']).safeParse(c.req.query('tab') || 'incoming');
    if (!tab.success) fail(400, 'Choose a valid connection tab.');
    const parsedPage = z.coerce.number().int().min(1).max(10000).safeParse(c.req.query('page') || '1');
    if (!parsedPage.success) fail(400, 'Choose a valid page.');
    const page = parsedPage.data!;
    let query = db.from('connections').select('*').eq('status', tab.data === 'accepted' ? 'accepted' : 'pending').order('created_at', { ascending: false }).order('id').range((page - 1) * 20, page * 20);
    if (tab.data !== 'accepted') query = query.eq(tab.data === 'sent' ? 'sender_id' : 'recipient_id', user.id);
    const allRows = checked(await query) || [], rows = allRows.slice(0, 20), ids = rows.map(row => row.sender_id === user.id ? row.recipient_id : row.sender_id);
    const people = ids.length ? checked(await db.from('member_profiles').select('*').in('id', ids)) || [] : [];
    const profiles = new Map(people.map(row => [row.id, row]));
    const followRows=ids.length?checked(await db.from('follows').select('followed_id').eq('follower_id',user.id).in('followed_id',ids))||[]:[];
    const following=new Set(followRows.map((row:Row)=>row.followed_id));
    const connections = await Promise.all(rows.filter(row => profiles.has(row.sender_id === user.id ? row.recipient_id : row.sender_id)).map(async row => {
      const personId=row.sender_id===user.id?row.recipient_id:row.sender_id;
      return {id:row.id,status:row.status,createdAt:row.created_at,note:row.note,person:{...await publicProfile(profiles.get(personId)!,db),following:following.has(personId)}};
    }));
    return c.json({ connections, page, hasMore: allRows.length > 20 });
  });
  app.post('/api/connections', async c => {
    const {user}=await member(c), db=c.get('db');
    const {recipientId,note}=await body(c,z.object({recipientId:z.string().uuid(),note:z.string().trim().max(200).default('')}));
    const previous=checked(await db.from('connections').select('id,status').or(`and(sender_id.eq.${user.id},recipient_id.eq.${recipientId}),and(sender_id.eq.${recipientId},recipient_id.eq.${user.id})`).maybeSingle());
    const result=rpcResult(checked(await db.rpc('send_connection',{p_recipient:recipientId})));
    if((!previous||!['pending','accepted'].includes(previous.status))&&result.connection?.status==='pending') {
      if(note) checked(await c.get('admin').from('connections').update({note}).eq('id',result.connection.id));
      await c.get('admin').from('notifications').insert({recipient_id:recipientId,actor_id:user.id,kind:'connection',entity_type:'connection',entity_id:result.connection.id,body:'Sent you a connection request.'});
    }
    return c.json({connection:result.connection});
  });
  app.patch('/api/connections/:id', async c => {
    const {user}=await member(c);
    const id=z.string().uuid().safeParse(c.req.param('id'));
    if(!id.success) fail(400,'Invalid connection.');
    const {action}=await body(c,z.object({action:z.enum(['accept','decline','cancel','remove'])}));
    const result=rpcResult(checked(await c.get('db').rpc('update_connection',{p_connection_id:id.data,p_action:action})));
    if(action==='accept'&&result.connection?.sender_id) {
      await c.get('admin').from('notifications').insert({recipient_id:result.connection.sender_id,actor_id:user.id,kind:'connection',entity_type:'connection',entity_id:id.data,body:'Accepted your connection request.'});
    }
    return c.json({ok:true});
  });
  app.post('/api/blocks', async c => {
    await member(c);
    const { userId } = await body(c, z.object({ userId: z.string().uuid() }));
    rpcResult(checked(await c.get('db').rpc('block_member', { p_target: userId })));
    return c.json({ ok: true });
  });
  app.delete('/api/blocks/:id', async c => {
    await member(c);
    const parsed = z.string().uuid().safeParse(c.req.param('id'));
    if (!parsed.success) fail(400, 'Invalid member.');
    rpcResult(checked(await c.get('db').rpc('unblock_member', { p_target: parsed.data })));
    return c.json({ ok: true });
  });
  app.get('/api/blocks', async c => { const {user}=await member(c); const db=c.get('db'), rows=checked(await db.from('blocks').select('blocked_id,created_at').eq('blocker_id',user.id).order('created_at',{ascending:false}))||[], ids=rows.map((r:Row)=>r.blocked_id), profiles=ids.length?checked(await db.from('member_profiles').select('*').in('id',ids))||[]:[], index=new Map(profiles.map((p:Row)=>[p.id,p])); return c.json({blocked:await Promise.all(rows.map(async(r:Row)=>({id:r.blocked_id,profile:index.has(r.blocked_id)?await publicProfile(index.get(r.blocked_id)!,db):null})))}); });
  app.get('/api/account/connected-accounts', async c => { const user=await getUser(c); return c.json({accounts:(user.identities||[]).map(identity=>({provider:identity.provider,createdAt:identity.created_at,identityId:identity.id})),currentProvider:user.app_metadata?.provider||null}); });
  app.get('/api/public/profile/:username', async c => { const username=c.req.param('username').toLowerCase(); if(!/^[a-z0-9_]{3,24}$/.test(username)) fail(404,'Profile not found.'); const db=c.get('admin'), row=checked(await db.from('member_profiles').select('*').eq('username',username).eq('visibility','public').eq('discoverable',true).maybeSingle()); if(!row) fail(404,'Profile not found.'); return c.json({profile:await publicProfile(row,db),projects:checked(await db.from('projects').select('id,title,tagline,description,tags,live_url,github_url,role').eq('owner_id',row.id).eq('visibility','public').limit(50))||[]}); });
  app.notFound(c => c.json({ error: 'This endpoint does not exist.' }, 404));
  app.onError((error, c) => {
    if (error instanceof HttpError) return c.json({ error: error.message, code: error.code }, error.status as 400);
    const requestId = randomUUID();
    console.error(JSON.stringify({ event: 'api_error', requestId, path: new URL(c.req.url).pathname }));
    return c.json({ error: 'Something went wrong. Please try again.', requestId }, 500);
  });
  return app;
}

export const app = createApp();
