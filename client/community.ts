import { authClient as auth } from './auth-client';

type Profile = {
  id: string; name: string; role: string; headline: string; bio: string;
  skills: string[]; interests: string[]; lookingFor: string[];
  availability: number; discoverable: boolean; institutionName: string; avatarUrl?: string;
};
type Person = Profile & {
  matchScore?: number; matchReasons?: string[];
  connection?: { id: string; status: 'pending' | 'accepted'; direction: 'incoming' | 'outgoing' } | null;
};
type Me = {
  user: { id: string; name: string; email: string };
  membership: { institutionName: string; institutionEmail: string; verifiedAt: string } | null;
  profile: Profile | null; complete: boolean;
};
type Config = { ready: boolean; googleEnabled: boolean; universityEmailRule: string };
type Connection = { id: string; status: string; createdAt: string; person: Profile };
const route = location.pathname.replace(/\/+$/, '') || '/';
const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document) => root.querySelector<T>(selector);
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const roles = [['developer', 'Developer'], ['designer', 'Designer'], ['marketer', 'Marketer'], ['entrepreneur', 'Aspiring entrepreneur'], ['exploring', 'Still exploring']];
const interestOptions = ['AI & ML', 'Web development', 'Design', 'Cybersecurity', 'Cloud computing', 'Entrepreneurship', 'Open source', 'Mobile apps'];
let config: Config;
let me: Me;
let page = 1;
let connectionPage = 1;
let tab = 'incoming';
let search = '';
let roleFilter = '';
let renderVersion = 0;
let retryTimer: ReturnType<typeof setInterval> | undefined;

class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}
async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch('/api' + path, {
    ...options, credentials: 'same-origin',
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(data.error || 'That didn’t go through. Please try again.', response.status, data.code);
  return data as T;
}
function message(target: Element | null, text: string, error = false) {
  if (!target) return;
  target.textContent = text;
  target.classList.toggle('is-error', error);
  target.setAttribute('role', error ? 'alert' : 'status');
}
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
function guardedError(error: unknown, target: Element | null) {
  if (error instanceof ApiError && error.status === 401) { location.assign('/login/'); return; }
  if (error instanceof ApiError && ['INSTITUTION_REQUIRED', 'PROFILE_REQUIRED'].includes(error.code || '')) { location.assign('/verify/'); return; }
  message(target, errorText(error), true);
}
async function busy(button: HTMLButtonElement, action: () => Promise<void>, label = 'One moment…') {
  const previous = button.textContent;
  button.disabled = true; button.textContent = label; button.setAttribute('aria-busy', 'true');
  try { await action(); } finally {
    button.disabled = false; button.textContent = previous; button.removeAttribute('aria-busy');
  }
}
const windowBar = (title: string) => `<div class="cc-window-bar"><span class="cc-lights" aria-hidden="true"><i></i><i></i><i></i></span><span>${esc(title)}</span><span aria-hidden="true">✳</span></div>`;
const field = (label: string, content: string, help = '') => `<label class="cc-field"><span>${label}</span>${content}${help ? `<small>${help}</small>` : ''}</label>`;
const initials = (name: string) => esc(name.trim().split(/\s+/).slice(0, 2).map(s => s[0]).join('').toUpperCase() || '✳');
const palette = (id: string) => ['peach', 'lilac', 'sage', 'blue'][Array.from(id).reduce((sum, c) => sum + c.charCodeAt(0), 0) % 4];
const roleLabel = (role: string) => roles.find(([key]) => key === role)?.[1] || role;
const tokens = (value: FormDataEntryValue | null) => [...new Set(String(value || '').split(',').map(v => v.trim()).filter(Boolean))].slice(0, 10);

function bindPassword(root: ParentNode = document) {
  root.querySelectorAll<HTMLButtonElement>('[data-password]').forEach(button => button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.password!) as HTMLInputElement;
    const show = input.type === 'password'; input.type = show ? 'text' : 'password';
    button.textContent = show ? 'hide' : 'show'; button.setAttribute('aria-pressed', String(show));
  }));
}
function updateNav() {
  const account = $<HTMLAnchorElement>('.nav-right > a');
  if (account) { account.href = me.complete ? '/community/' : '/verify/'; account.textContent = me.complete ? 'your club' : 'finish joining'; }
}
function readyNotice() {
  return `<div class="cc-empty cc-unavailable"><span class="cc-empty-icon" aria-hidden="true">✉</span><h2>getting the club ready.</h2><p>Accounts aren’t open just yet. Come back soon for your first hello.</p><a class="cc-button" href="/">back to the dream</a></div>`;
}

async function initAuth() {
  const form = $<HTMLFormElement>('#auth-form');
  if (!form) return;
  const status = $('.form-message', form);
  const submit = $<HTMLButtonElement>('[type=submit]', form)!;
  const google = $<HTMLButtonElement>('#google-signin');
  const signup = route === '/signup';
  const reset = route === '/reset';
  const resetToken = new URLSearchParams(location.search).get('token');
  const recovery = new URLSearchParams(location.search).get('recovery') === '1';
  const changingPassword = Boolean(resetToken || recovery);
  if (reset && changingPassword) {
    $('.auth-body h2')!.textContent = 'a fresh start.';
    $('.auth-body > p')!.textContent = 'Choose a new password for your next chapter.';
    const email = $('.field', form);
    if (email) email.outerHTML = `<label class="field"><span>new password</span><div class="password-wrap"><input type="password" id="new-password" name="password" autocomplete="new-password" minlength="12" maxlength="128" required placeholder="at least 12 characters"><button type="button" class="password-toggle" data-password="new-password" aria-controls="new-password" aria-pressed="false">show</button></div><small class="field-help">Use a unique password you don’t use anywhere else.</small></label>`;
    submit.textContent = 'save new password';
  }
  bindPassword(form);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!config?.ready || !form.reportValidity()) return;
    message(status, '');
    const data = new FormData(form);
    await busy(submit, async () => {
      try {
        const email = String(data.get('email') || '').trim().toLowerCase();
        if (reset) {
          const result = changingPassword
            ? await auth.resetPassword({ newPassword: String(data.get('password')), token: resetToken || undefined })
            : await auth.requestPasswordReset({ email, redirectTo: location.origin + '/reset/' });
          if (result.error) throw new Error(result.error.message || 'We couldn’t complete that request.');
          if (changingPassword) {
            form.reset(); message(status, 'Password updated. You can log in with your new password.');
            const link = document.createElement('a'); link.href = '/login/'; link.textContent = 'Back to login'; link.className = 'cc-inline-link'; status?.append(' ', link);
            history.replaceState(null, '', '/reset/');
          } else message(status, 'If an account uses this email, a reset link is on its way. Check your inbox and spam folder.');
          return;
        }
        const result = signup
          ? await auth.signUp.email({ email, password: String(data.get('password')), name: String(data.get('name')).trim(), callbackURL: '/verify/' })
          : await auth.signIn.email({ email, password: String(data.get('password')), callbackURL: '/verify/' });
        if (result.error) throw new Error(signup ? (result.error.message || 'We couldn’t create your account.') : 'The email or password isn’t right. Please try again.');
        form.reset(); location.assign(signup ? '/verify/?email=' + encodeURIComponent(email) : '/verify/');
      } catch (error) { message(status, errorText(error), true); }
    });
  });
  google?.addEventListener('click', async () => {
    if (!config?.ready || !config.googleEnabled) return;
    await busy(google, async () => {
      try {
        const result = await auth.signIn.social({ provider: 'google', callbackURL: '/verify/', errorCallbackURL: '/login/?error=google' });
        if (result.error) throw new Error('Google sign-in couldn’t start. Please try again.');
      } catch (error) { message(status, errorText(error), true); }
    }, 'Opening Google…');
  });
  if (!config.ready) {
    message(status, 'Accounts are opening soon. Please check back a little later.');
    return;
  }
  submit.disabled = false;
  if (google) { google.disabled = !config.googleEnabled; google.hidden = !config.googleEnabled; }
  const divider = $('.cc-auth-divider'); if (divider) (divider as HTMLElement).hidden = !config.googleEnabled;
  if (signup) {
    const institutions = $('#institution-list');
    if (institutions) institutions.innerHTML = '<p>Any valid university email ending in <strong>.edu</strong> or a country variant such as <strong>.edu.pk</strong> works. We’ll send a code to that inbox.</p>';
  }
  if (new URLSearchParams(location.search).has('error')) message(status, reset ? 'That reset link has expired or has already been used. Request a fresh link below.' : 'Google sign-in wasn’t completed. Please try again, or use your email and password.', true);
  if (!reset) {
    try { me = await api<Me>('/me'); updateNav(); location.replace(me.complete ? '/community/' : '/verify/'); } catch { /* A signed-out visitor is expected here. */ }
  }
}

function steps(current: number) {
  return `<ol class="cc-steps" aria-label="Account completion">${['your email', 'a quick check', 'your corner'].map((label, i) => `<li class="${i === current ? 'current' : i < current ? 'done' : ''}" ${i === current ? 'aria-current="step"' : ''}><span>${i < current ? '✓' : i + 1}</span>${label}</li>`).join('')}</ol>`;
}
function onboardingShell(step: number, content: string) {
  const root = $('#community-root')!;
  root.innerHTML = `<main class="cc-onboarding"><section class="cc-onboarding-story"><span class="cc-kicker">your membership, made personal</span><h1>one small step.<br><em>a whole new circle.</em></h1><p>A real community starts with real people. Verify your Pakistani university or organization email, then tell us a little about yourself.</p><div class="cc-membership-card">${windowBar('campus-club.membership')}<div class="cc-membership-inner"><span class="cc-membership-symbol" aria-hidden="true">✳</span><span class="cc-kicker">reserved for</span><strong>${esc(me.user.name)}</strong><span>${step === 2 ? esc(me.membership?.institutionName || 'your community') : 'your next chapter'}</span><div class="cc-membership-footer"><span>${step === 2 ? '✓ email verified' : 'a hello is the beginning'}</span><span aria-hidden="true">(˶ᵔ ᵕ ᵔ˶)</span></div></div></div><p class="cc-private-note">Your email stays private. Other members see your name, institution, and the profile you choose to share.</p></section><section class="cc-onboarding-panel">${steps(step)}<div class="cc-window">${windowBar(step === 2 ? 'make-yourself-at-home.profile' : 'a-little-trust.goes-a-long-way')}<div class="cc-panel-body">${content}</div></div>${me.user.id ? '<button class="cc-quiet-button cc-onboarding-signout" data-signout>log out</button>' : '<a class="cc-quiet-button cc-onboarding-signout" href="/login/">back to login</a>'}</section></main>`;
  $('[data-signout]')?.addEventListener('click', signOut);
}
function verificationEmail() {
  onboardingShell(0, `<span class="cc-label">first, a quick introduction</span><h2>is this your campus?</h2><p>Use any university email ending in .edu or a country variant such as .edu.pk. We’ll send a verification code there.</p><form id="institution-form" method="post" action="/api/verification/send">${field('institutional email', `<input name="email" type="email" autocomplete="email" value="${esc(me.user.email)}" maxlength="254" required placeholder="you@your-university.edu">`)}<button class="cc-button cc-primary" type="submit">send my code</button><div class="cc-message" role="status" aria-live="polite"></div></form><p class="cc-footnote">A personal Gmail or Outlook address can’t complete this step. Verifying an email confirms access to that inbox, not someone’s identity or qualifications.</p>`);
  const form = $<HTMLFormElement>('#institution-form')!;
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (!form.reportValidity()) return;
    const email = String(new FormData(form).get('email')).trim().toLowerCase();
    await busy($<HTMLButtonElement>('[type=submit]', form)!, async () => {
      try { await api('/verification/send', { method: 'POST', body: JSON.stringify({ email }) }); verificationCode(email); }
      catch (error) { guardedError(error, $('.cc-message', form)); }
    }, 'Sending your code…');
  });
}
function verificationCode(email: string, signupPending = false) {
  onboardingShell(1, `<span class="cc-label">you’ve got mail</span><h2>check your inbox.</h2><p>A verification code was sent to <strong class="cc-email">${esc(email)}</strong>.</p><form id="code-form" method="post" action="/api/verification/confirm">${field('verification code', '<input class="cc-otp-input" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" minlength="6" maxlength="8" required placeholder="000000">', 'The code expires in 10 minutes.')}<button class="cc-button cc-primary" type="submit">verify my email</button><div class="cc-message" role="status" aria-live="polite"></div></form><div class="cc-resend"><span>Nothing yet? Check your spam folder.</span><button id="resend-code" class="cc-quiet-button" disabled>resend in 60s</button></div><button class="cc-quiet-button" id="change-email">use a different email</button>`);
  const form = $<HTMLFormElement>('#code-form')!;
  const resend = $<HTMLButtonElement>('#resend-code')!;
  const countdown = () => {
    if (retryTimer) clearInterval(retryTimer);
    let seconds = 60; resend.disabled = true; resend.textContent = 'resend in 60s';
    retryTimer = setInterval(() => { seconds--; resend.textContent = seconds > 0 ? `resend in ${seconds}s` : 'send a new code'; if (seconds <= 0) { clearInterval(retryTimer); resend.disabled = false; } }, 1000);
  };
  countdown();
  $<HTMLInputElement>('input[name=code]', form)?.focus();
  $('#change-email')?.addEventListener('click', () => { clearInterval(retryTimer); if (signupPending) location.assign('/signup/'); else verificationEmail(); });
  resend.addEventListener('click', async () => {
    await busy(resend, async () => {
      try { await api('/verification/send', { method: 'POST', body: JSON.stringify({ email }) }); message($('.cc-message', form), 'A new code is on its way. The previous code will no longer work.'); }
      catch (error) { guardedError(error, $('.cc-message', form)); }
    }, 'Sending…'); countdown();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (!form.reportValidity()) return;
    await busy($<HTMLButtonElement>('[type=submit]', form)!, async () => {
      try {
        await api('/verification/confirm', { method: 'POST', body: JSON.stringify({ code: String(new FormData(form).get('code')), ...(signupPending ? { email } : {}) }) });
        if (signupPending) history.replaceState(null, '', '/verify/');
        clearInterval(retryTimer); me = await api<Me>('/me'); onboardingProfile();
      } catch (error) { guardedError(error, $('.cc-message', form)); }
    }, 'Checking your code…');
  });
}
function pendingSignupConfirmation(email: string) {
  onboardingShell(0, `<span class="cc-label">one last hello</span><h2>confirm your inbox.</h2><p>Supabase sent a confirmation <strong>link</strong> to <strong class="cc-email">${esc(email)}</strong>. Open that email and click “Confirm email address.” This first link confirms your Campus Club login; the university verification code comes next.</p><div class="cc-message" id="signup-confirm-message" role="status" aria-live="polite"></div><div class="cc-resend"><span>Can’t find it? Check spam and junk.</span><button id="resend-confirmation" class="cc-quiet-button" disabled>resend in 60s</button></div><button class="cc-quiet-button" id="change-email">use a different email</button>`);
  const resend = $<HTMLButtonElement>('#resend-confirmation')!;
  const countdown = () => {
    if (retryTimer) clearInterval(retryTimer);
    let seconds = 60; resend.disabled = true; resend.textContent = 'resend in 60s';
    retryTimer = setInterval(() => { seconds--; resend.textContent = seconds > 0 ? `resend in ${seconds}s` : 'send a fresh confirmation link'; if (seconds <= 0) { clearInterval(retryTimer); resend.disabled = false; } }, 1000);
  };
  countdown();
  resend.addEventListener('click', async () => {
    await busy(resend, async () => {
      try {
        await api('/verification/send', { method: 'POST', body: JSON.stringify({ email }) });
        message($('#signup-confirm-message'), 'If this account can receive a confirmation email, a fresh link is on its way.');
      } catch (error) { guardedError(error, $('#signup-confirm-message')); }
    }, 'Sending…');
    countdown();
  });
  $('#change-email')?.addEventListener('click', () => { clearInterval(retryTimer); location.assign('/signup/'); });
}
function profileForm(profile: Profile | null, onboarding: boolean) {
  const value = (key: keyof Profile, fallback = '') => esc(profile?.[key] ?? fallback);
  return `<form id="profile-form" method="post" action="/api/profile"><div class="cc-form-columns">${field('your name', `<input name="name" required maxlength="80" autocomplete="name" value="${value('name', me.user.name)}" placeholder="what should we call you?">`)}${field('your corner of tech', `<select name="role" required><option value="">choose your corner</option>${roles.map(([key, title]) => `<option value="${key}" ${profile?.role === key ? 'selected' : ''}>${title}</option>`).join('')}</select>`)}</div>${field('a little introduction', `<input name="headline" maxlength="100" value="${value('headline')}" placeholder="building thoughtful things for the web">`, 'A sentence people can say hello to.')}${field('about you', `<textarea name="bio" rows="3" maxlength="600" placeholder="What are you learning, making, or excited to explore?">${value('bio')}</textarea>`)}<div class="cc-form-columns">${field('skills you bring', `<input name="skills" maxlength="400" value="${esc(profile?.skills?.join(', ') || '')}" placeholder="React, Figma, storytelling">`, 'Separate with commas. Up to 10 skills.')}${field('skills you’d love to team up with', `<input name="lookingFor" maxlength="400" value="${esc(profile?.lookingFor?.join(', ') || '')}" placeholder="UI design, Python, marketing">`, 'These help us suggest complementary people.')}</div><fieldset class="cc-interests"><legend>what sparks your curiosity?</legend><div class="cc-interest-chips">${[...new Set([...interestOptions, ...(profile?.interests || [])])].map(interest => `<label><input type="checkbox" name="interest" value="${esc(interest)}" ${profile?.interests?.includes(interest) ? 'checked' : ''}><span>${esc(interest)}</span></label>`).join('')}</div></fieldset>${field('time you could make for a project', `<select name="availability">${[0, 2, 5, 10, 20, 40].map(hours => `<option value="${hours}" ${Number(profile?.availability ?? 5) === hours ? 'selected' : ''}>${hours === 0 ? 'just exploring for now' : `around ${hours} hours / week`}</option>`).join('')}</select>`)}<label class="cc-check"><input type="checkbox" name="discoverable" ${profile?.discoverable === false ? '' : 'checked'}><span>Let other verified members discover my profile.<small>You can change this any time. Your email is never shown.</small></span></label>${onboarding ? '<p class="cc-footnote">By joining, you agree to our <a href="/trust/" target="_blank" rel="noopener">community principles</a>. Be thoughtful, give credit, and respect a “no.”</p>' : ''}<div class="cc-profile-form-bottom"><button class="cc-button cc-primary" type="submit">${onboarding ? 'make myself at home' : 'save my profile'}</button><div class="cc-message" role="status" aria-live="polite"></div></div></form>`;
}
function bindProfile(onboarding: boolean) {
  const form = $<HTMLFormElement>('#profile-form')!;
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (!form.reportValidity()) return;
    const data = new FormData(form);
    const profile = { name: String(data.get('name')).trim(), role: String(data.get('role')), headline: String(data.get('headline')).trim(), bio: String(data.get('bio')).trim(), skills: tokens(data.get('skills')), interests: data.getAll('interest').map(String), lookingFor: tokens(data.get('lookingFor')), availability: Number(data.get('availability')), discoverable: data.has('discoverable') };
    await busy($<HTMLButtonElement>('[type=submit]', form)!, async () => {
      try {
        await api('/profile', { method: 'PUT', body: JSON.stringify(profile) });
        me = await api<Me>('/me');
        if (onboarding) location.assign('/community/');
        else { message($('.cc-message', form), 'Saved. Your corner is up to date.'); updateMemberIdentity(); }
      } catch (error) { guardedError(error, $('.cc-message', form)); }
    }, 'Saving your corner…');
  });
}
function onboardingProfile() {
  onboardingShell(2, `<span class="cc-label">the best part: being yourself</span><h2>make your little corner.</h2><p>You don’t need a perfect résumé. Share what you’re curious about and what you’d like to make.</p>${profileForm(me.profile, true)}`);
  bindProfile(true);
}
async function signOut(event?: Event) {
  const button = event?.currentTarget as HTMLButtonElement | undefined;
  if (button) button.disabled = true;
  try {
    const result = await auth.signOut(); if (result.error) throw new Error('Couldn’t log out. Please try again.');
    location.assign('/login/');
  } catch (error) { message($('#cc-global-message') || $('.cc-message'), errorText(error), true); if (button) button.disabled = false; }
}
function updateMemberIdentity() {
  document.querySelectorAll('[data-member-name]').forEach(element => element.textContent = me.profile?.name || me.user.name);
  document.querySelectorAll('[data-member-initials]').forEach(element => element.innerHTML = initials(me.profile?.name || me.user.name));
}
function communityShell() {
  document.body.classList.add('cc-app-page');
  $('#community-root')!.innerHTML = `<main class="cc-workspace"><aside class="cc-sidebar"><a class="cc-desk-label" href="/community/"><img src="/club-icon.svg" alt=""><span>your little corner<br><small>of the internet.</small></span></a><nav class="cc-side-nav" aria-label="Community navigation"><a href="#discover" data-view="discover"><span aria-hidden="true">☻</span>find your people</a><a href="#connections" data-view="connections"><span aria-hidden="true">✉</span>your connections</a><a href="#profile" data-view="profile"><span aria-hidden="true">✎</span>your profile</a></nav><div class="cc-sidebar-note"><span aria-hidden="true">✳</span><p>good things start<br>with a small hello.</p><small>No perfect pitch needed.</small></div><div class="cc-member-menu"><div class="cc-avatar sage" data-member-initials>${initials(me.profile?.name || me.user.name)}</div><div><strong data-member-name>${esc(me.profile?.name || me.user.name)}</strong><small>your club membership</small></div><button class="cc-quiet-button" data-signout>log out</button></div></aside><section class="cc-workarea"><div class="cc-desktop-status"><span>campus club / community</span><span class="cc-verified">✓ institution verified</span></div><div id="cc-global-message" class="cc-message cc-global-message" role="status" aria-live="polite"></div><div id="cc-view"></div></section></main><dialog id="cc-confirm" class="cc-confirm"><form method="dialog"><h2 id="cc-confirm-title"></h2><p id="cc-confirm-description"></p><div class="cc-dialog-actions"><button class="cc-button" value="cancel">keep it as is</button><button class="cc-button cc-danger" value="confirm">confirm</button></div></form></dialog>`;
  $('[data-signout]')?.addEventListener('click', signOut);
  window.addEventListener('hashchange', renderView);
  void renderView();
}
function currentView() { return ['discover', 'connections', 'profile'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'discover'; }
async function renderView() {
  const view = currentView();
  document.querySelectorAll<HTMLAnchorElement>('[data-view]').forEach(link => { link.classList.toggle('active', link.dataset.view === view); if (link.dataset.view === view) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); });
  message($('#cc-global-message'), '');
  if (view === 'profile') { renderVersion++; profileView(); }
  else if (view === 'connections') await connectionsView();
  else await discoverView();
}
function header(eyebrow: string, title: string, description: string) { return `<header class="cc-page-heading"><span class="cc-kicker">${eyebrow}</span><h1>${title}</h1><p>${description}</p></header>`; }
const loading = '<div class="cc-loading" role="status"><span class="cc-loading-flower" aria-hidden="true">✳</span>finding your corner…</div>';
function empty(title: string, description: string, symbol = '☻') { return `<div class="cc-empty"><span class="cc-empty-icon" aria-hidden="true">${symbol}</span><h2>${title}</h2><p>${description}</p></div>`; }
function profileCard(person: Person, connection?: Connection, connectionTab?: string) {
  let actions = '';
  if (connection && connectionTab === 'incoming') actions = `<button class="cc-button cc-primary" data-action="accept" data-connection="${esc(connection.id)}">accept hello</button><button class="cc-quiet-button" data-action="decline" data-connection="${esc(connection.id)}">decline</button>`;
  else if (connection && connectionTab === 'sent') actions = `<span class="cc-connection-label">✉ hello sent</span><button class="cc-quiet-button" data-action="cancel" data-connection="${esc(connection.id)}">cancel request</button>`;
  else if (connection && connectionTab === 'accepted') actions = `<span class="cc-connection-label">✓ connected</span><button class="cc-quiet-button" data-action="remove" data-connection="${esc(connection.id)}">disconnect</button>`;
  else if (person.connection?.status === 'accepted') actions = '<a class="cc-button cc-connected" href="#connections">✓ connected</a>';
  else if (person.connection?.direction === 'incoming') actions = `<button class="cc-button cc-primary" data-action="accept" data-connection="${esc(person.connection.id)}">accept hello</button>`;
  else if (person.connection) actions = `<button class="cc-button" data-action="cancel" data-connection="${esc(person.connection.id)}">hello sent · cancel</button>`;
  else actions = `<button class="cc-button cc-primary" data-connect="${esc(person.id)}">say hello <span aria-hidden="true">✳</span></button>`;
  return `<article class="cc-person-card"><div class="cc-card-top"><div class="cc-avatar ${palette(person.id)}">${person.avatarUrl ? '<img class="cc-avatar-photo" alt="" src="'+esc(person.avatarUrl)+'">' : initials(person.name)}</div><span class="cc-role">${esc(roleLabel(person.role))}</span><details class="cc-card-menu"><summary aria-label="Options for ${esc(person.name)}">···</summary><button class="cc-quiet-button" data-block="${esc(person.id)}" data-person-name="${esc(person.name)}">block member</button></details></div><h2>${esc(person.name)}</h2><div class="cc-institution">⌂ ${esc(person.institutionName)}</div><p class="cc-person-headline">${esc(person.headline || 'Curious about what we could build together.')}</p>${person.bio ? `<details class="cc-bio"><summary>a little more about me</summary><p>${esc(person.bio)}</p></details>` : ''}<div class="cc-tags">${(person.skills || []).slice(0, 5).map(skill => `<span>${esc(skill)}</span>`).join('')}</div><div class="cc-card-meta"><span>◷ ${person.availability ? `${Number(person.availability)} hrs / week` : 'just exploring'}</span></div>${person.matchReasons?.length ? `<div class="cc-match"><span aria-hidden="true">✧</span><span>${esc(person.matchReasons.slice(0, 2).join(' · '))}</span></div>` : ''}<div class="cc-card-actions">${actions}</div></article>`;
}
async function discoverView() {
  const version = ++renderVersion;
  $('#cc-view')!.innerHTML = `${header('different campuses. shared curiosity.', 'your people are out there.', 'Find a complementary skill, a shared obsession, or the person who says “let’s try it.”')}<div class="cc-welcome-strip"><div><span class="cc-strip-symbol" aria-hidden="true">✳</span><span><strong>a good team has different strengths.</strong><small>Suggestions consider interests, skills, and time to build.</small></span></div><a href="#profile">fine-tune your profile</a></div><section aria-label="Discover members"><form id="people-search" class="cc-discovery-controls" role="search"><label class="cc-search"><span aria-hidden="true">⌕</span><span class="sr-only">Search people, skills, or interests</span><input name="q" maxlength="80" placeholder="a name, a skill, a spark of curiosity…" value="${esc(search)}"><button type="submit" class="cc-button">search</button></label><label class="cc-role-filter"><span class="sr-only">Filter by role</span><select name="role"><option value="">every kind of curious</option>${roles.map(([key, label]) => `<option value="${key}" ${roleFilter === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label></form><div class="cc-results-heading"><h2>people worth a hello</h2><span>your community, beyond your campus</span></div><div id="cc-people-results">${loading}</div></section>`;
  const form = $<HTMLFormElement>('#people-search')!;
  form.addEventListener('submit', event => { event.preventDefault(); const data = new FormData(form); search = String(data.get('q')).trim(); roleFilter = String(data.get('role')); page = 1; void discoverView(); });
  $<HTMLSelectElement>('[name=role]', form)!.addEventListener('change', () => form.requestSubmit());
  try {
    const result = await api<{ people: Person[]; page: number; hasMore: boolean }>(`/people?${new URLSearchParams({ q: search, role: roleFilter, page: String(page) })}`);
    if (version !== renderVersion) return;
    $('#cc-people-results')!.innerHTML = result.people.length ? `<div class="cc-people-grid">${result.people.map(person => profileCard(person)).join('')}</div><nav class="cc-pagination" aria-label="People results pages"><button class="cc-button" id="previous-page" ${page <= 1 ? 'disabled' : ''}>previous</button><span>page ${page}</span><button class="cc-button" id="next-page" ${!result.hasMore ? 'disabled' : ''}>next</button></nav>` : empty(search || roleFilter ? 'no one here just yet.' : 'the first hellos are still ahead.', search || roleFilter ? 'Try another skill, or make a little more room by clearing your filters.' : 'As verified members join and share their profiles, you’ll find them here. Make your own corner feel like you in the meantime.');
    $('#previous-page')?.addEventListener('click', () => { page--; void discoverView(); });
    $('#next-page')?.addEventListener('click', () => { page++; void discoverView(); });
    bindCardActions();
  } catch (error) {
    if (version !== renderVersion) return;
    $('#cc-people-results')!.innerHTML = empty('a little connection hiccup.', 'We couldn’t load the community. Please try again in a moment.', '☁') + '<button class="cc-button cc-retry" id="retry-discovery">try again</button>';
    $('#retry-discovery')?.addEventListener('click', () => void discoverView()); guardedError(error, $('#cc-global-message'));
  }
}
async function connectionsView() {
  const version = ++renderVersion;
  $('#cc-view')!.innerHTML = `${header('every connection starts somewhere.', 'your circle, taking shape.', 'A thoughtful hello. A shared idea. A few people who get what you’re making.')}<div class="cc-connection-tabs" role="tablist" aria-label="Connection requests">${[['incoming', 'hellos for you'], ['sent', 'hellos you sent'], ['accepted', 'your people']].map(([key, label]) => `<button id="tab-${key}" role="tab" data-tab="${key}" aria-controls="cc-connections-results" aria-selected="${tab === key}" tabindex="${tab === key ? 0 : -1}" class="${tab === key ? 'active' : ''}">${label}</button>`).join('')}</div><div id="cc-connections-results" role="tabpanel" aria-labelledby="tab-${tab}">${loading}</div>`;
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  tabs.forEach((button, index) => {
    button.addEventListener('click', () => { tab = button.dataset.tab!; connectionPage = 1; void connectionsView(); });
    button.addEventListener('keydown', event => { if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const target = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length; tabs[target].focus(); tabs[target].click(); } });
  });
  try {
    const result = await api<{ connections: Connection[]; hasMore: boolean }>('/connections?tab=' + tab + '&page=' + connectionPage);
    if (version !== renderVersion) return;
    $('#cc-connections-results')!.innerHTML = result.connections.length ? `<div class="cc-people-grid">${result.connections.map(connection => profileCard(connection.person, connection, tab)).join('')}</div>` : empty(tab === 'incoming' ? 'a quiet inbox, for now.' : tab === 'sent' ? 'your first hello is waiting.' : 'good people take a little finding.', tab === 'incoming' ? 'New connection requests will land here. You decide who becomes part of your circle.' : tab === 'sent' ? 'See someone with a shared interest? Send a connection request from the people page.' : 'When a request is accepted, your new connection will appear here.', '✉') + '<a class="cc-button cc-retry" href="#discover">find your people</a>';
    const panel = $('#cc-connections-results')!;
    if (connectionPage > 1 || result.hasMore) {
      const nav = document.createElement('nav'); nav.className = 'cc-pagination';
      for (const [label, delta, enabled] of [['previous', -1, connectionPage > 1], ['next', 1, result.hasMore]] as const) {
        const button = document.createElement('button'); button.className = 'cc-button'; button.textContent = label; button.disabled = !enabled;
        button.onclick = () => { connectionPage += delta; void connectionsView(); }; nav.append(button);
      }
      panel.append(nav);
    }
    bindCardActions();
  } catch (error) { if (version !== renderVersion) return; $('#cc-connections-results')!.innerHTML = empty('couldn’t open your inbox.', 'Please try loading your connections again.', '☁') + '<button id="retry-connections" class="cc-button cc-retry">try again</button>'; $('#retry-connections')?.addEventListener('click', () => void connectionsView()); guardedError(error, $('#cc-global-message')); }
}
function profileView() {
  $('#cc-view')!.innerHTML = `${header('a little more you.', 'make yourself easy to find.', 'Your skills and interests help good people find a reason to say hello.')}<div class="cc-profile-layout"><div class="cc-window">${windowBar('your-corner.profile')}<div class="cc-panel-body">${profileForm(me.profile, false)}</div></div><aside class="cc-profile-aside"><div class="cc-profile-pass"><div class="cc-avatar ${palette(me.user.id)}" data-member-initials>${initials(me.profile?.name || me.user.name)}</div><h2 data-member-name>${esc(me.profile?.name || me.user.name)}</h2><p>${esc(me.membership?.institutionName)}</p><span class="cc-verified">✓ institutional email verified</span></div><div class="cc-profile-tip"><span aria-hidden="true">✧</span><h3>a profile is an invitation.</h3><p>Be specific about what you love doing, what you want to learn, and the kind of teammate you’re looking for.</p><p>You can keep your profile out of discovery with the checkbox below the form.</p></div></aside></div>`;
  bindProfile(false);
  const aside = $('.cc-profile-aside')!;
  const photo = document.createElement('label'); photo.className = 'cc-field'; photo.textContent = 'Update profile photo (PNG, JPEG or WebP, up to 2 MB)';
  const input = document.createElement('input'); input.type='file'; input.accept='image/png,image/jpeg,image/webp'; photo.append(input); aside.prepend(photo);
  input.onchange = async () => {
    const file = input.files?.[0]; if (!file) return;
    input.disabled=true;
    try {
      const form=new FormData(); form.append('file', file);
      const res=await fetch('/api/profile/avatar',{method:'POST',body:form}); const data=await res.json();
      if(!res.ok) throw new Error(data.error || 'Could not upload photo.');
      if(me.profile) me.profile.avatarUrl=data.avatarUrl;
      profileView(); message($('#cc-global-message'),'Profile photo updated.');
    } catch(error) { message($('#cc-global-message'),errorText(error),true); } finally { input.disabled=false; }
  };
  if (me.profile?.avatarUrl) { const img=document.createElement('img'); img.src=me.profile.avatarUrl; img.alt='Your profile photo'; img.className='cc-avatar'; $('.cc-profile-pass .cc-avatar')?.replaceWith(img); }

}
function confirmAction(title: string, description: string, label: string): Promise<boolean> {
  const dialog = $<HTMLDialogElement>('#cc-confirm')!;
  $('#cc-confirm-title')!.textContent = title; $('#cc-confirm-description')!.textContent = description;
  $<HTMLButtonElement>('[value=confirm]', dialog)!.textContent = label;
  dialog.returnValue = ''; dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }));
}
function bindCardActions() {
  document.querySelectorAll<HTMLButtonElement>('[data-connect]').forEach(button => button.addEventListener('click', async () => {
    await busy(button, async () => {
      try { await api('/connections', { method: 'POST', body: JSON.stringify({ recipientId: button.dataset.connect }) }); await renderView(); message($('#cc-global-message'), 'Hello sent. They can accept when they’re ready.'); }
      catch (error) { guardedError(error, $('#cc-global-message')); }
    }, 'Sending hello…');
  }));
  document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => button.addEventListener('click', async () => {
    const action = button.dataset.action!;
    if (action === 'remove' && !await confirmAction('leave this connection?', 'This person will be removed from your connections.', 'disconnect')) return;
    await busy(button, async () => {
      try { await api('/connections/' + encodeURIComponent(button.dataset.connection!), { method: 'PATCH', body: JSON.stringify({ action }) }); await renderView(); message($('#cc-global-message'), action === 'accept' ? 'A new connection. Good things start here.' : action === 'decline' ? 'Request declined.' : action === 'cancel' ? 'Request cancelled.' : 'Connection removed.'); }
      catch (error) { guardedError(error, $('#cc-global-message')); }
    });
  }));
  document.querySelectorAll<HTMLButtonElement>('[data-block]').forEach(button => button.addEventListener('click', async () => {
    if (!await confirmAction(`block ${button.dataset.personName}?`, 'This removes your connection and hides both profiles from each other. They won’t be able to send you connection requests.', 'block member')) return;
    await busy(button, async () => {
      try { await api('/blocks', { method: 'POST', body: JSON.stringify({ userId: button.dataset.block }) }); await renderView(); message($('#cc-global-message'), 'Member blocked. Your space is yours to shape.'); }
      catch (error) { guardedError(error, $('#cc-global-message')); }
    });
  }));
}

async function init() {
  try { config = await api<Config>('/config'); }
  catch {
    config = { ready: false, googleEnabled: false, universityEmailRule: '.edu or .edu.<country>' };
  }
  if (['/login', '/signup', '/reset'].includes(route)) { await initAuth(); return; }
  if (!['/verify', '/community'].includes(route)) {
    if (config.ready) try { me = await api<Me>('/me'); updateNav(); } catch { /* Public pages also support signed-out visitors. */ }
    return;
  }
  if (!config.ready) { $('#community-root')!.innerHTML = readyNotice(); return; }
  try {
    me = await api<Me>('/me'); updateNav();
    if (route === '/verify') {
      if (me.complete) { location.replace('/community/'); return; }
      if (me.membership) onboardingProfile(); else verificationEmail();
    } else {
      if (!me.complete) { location.replace('/verify/'); return; }
      communityShell();
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      const pendingEmail = new URLSearchParams(location.search).get('email');
      if (route === '/verify' && pendingEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pendingEmail) && pendingEmail.length <= 254) {
        me = { user: { id: '', name: 'a future club member', email: pendingEmail }, membership: null, profile: null, complete: false };
        pendingSignupConfirmation(pendingEmail); return;
      }
      location.replace('/login/'); return;
    }
    $('#community-root')!.innerHTML = empty('a little connection hiccup.', 'We couldn’t open your account. Please refresh to try again.', '☁');
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void init()); else void init();
