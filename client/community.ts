import { authClient as auth } from './auth-client';
import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import { renderProductTour } from './product-tour';
import { workspaceNavigation, workspaceViewLabel } from './workspace-navigation';
import { friendlyTime, memberProfileHref, searchResultDetails, notificationDestination, optimisticChange, groupThreadComments, pollPercentages } from './workspace-presentation';

type Profile = {
  id: string; name: string; role: string; headline: string; bio: string;
  skills: string[]; interests: string[]; lookingFor: string[];
  availability: number; discoverable: boolean; institutionName: string; avatarUrl?: string; avatarKey?: string | null;
  username?: string; university?: string; degree?: string; graduationYear?: number | null; city?: string;
  visibility?: 'members'|'connections'|'private'|'public';
  socialLinks?: { github?: string; linkedin?: string; website?: string };
};
type Person = Profile & {
  matchScore?: number; matchReasons?: string[];
  following?: boolean;
  connection?: { id: string; status: 'pending' | 'accepted'; direction: 'incoming' | 'outgoing' } | null;
};
type Me = {
  user: { id: string; name: string; email: string; isAdmin?: boolean };
  membership: { institutionName: string; institutionEmail: string; verifiedAt: string } | null;
  profile: Profile | null; complete: boolean;
};
type Config = { ready: boolean; googleEnabled: boolean; githubEnabled: boolean; universityEmailRule: string; supabaseUrl?: string; supabasePublishableKey?: string };
type Connection = { id: string; status: string; createdAt: string; note?: string; person: Profile };
type FeedPost = { why?:string[]|null; id:string; kind:string; body:string; imageData?:string|null; imageAlt?:string; linkUrl?:string|null; pollOptions?:string[]|null; pollCounts?:Record<string,number>; selectedOption?:string|null; saved?:boolean; reposted?:boolean; repostBy?:{name:string;username?:string}|null; repostComment?:string|null; createdAt:string; author:Profile|null; likeCount:number; commentCount:number; liked:boolean };
const route = location.pathname.replace(/\/+$/, '') || '/';
const publicUsername = location.pathname.match(/^\/u\/([a-z0-9_]{3,24})\/?$/i)?.[1]?.toLowerCase() || null;
const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document) => root.querySelector<T>(selector);
function beginView(): HTMLElement {
  const previous = document.querySelector<HTMLElement>('#cc-view')!;
  const next = previous.cloneNode(false) as HTMLElement;
  previous.replaceWith(next);
  return next;
}
function scopedViewQuery(view: HTMLElement) {
  return <T extends Element = HTMLElement>(selector: string, root: ParentNode = view): T | null => {
    if (root === view && selector === '#cc-view') return view as unknown as T;
    if (root === view && (selector === '#cc-global-message' || selector.startsWith('#cc-workspace-search'))) {
      return view.isConnected ? document.querySelector<T>(selector) : null;
    }
    return root.querySelector<T>(selector);
  };
}
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const roles = [['developer', 'Developer'], ['designer', 'Designer'], ['marketer', 'Marketer'], ['entrepreneur', 'Aspiring entrepreneur'], ['exploring', 'Still exploring']];
const interestOptions = ['AI & ML', 'Web development', 'Design', 'Cybersecurity', 'Cloud computing', 'Entrepreneurship', 'Open source', 'Mobile apps'];
let config: Config;
let me: Me;
let connectionPage = 1;
let tab = 'incoming';
let renderVersion = 0;
let retryTimer: ReturnType<typeof setInterval> | undefined;
let chatClient: ReturnType<typeof createClient> | null = null;
let chatChannel: RealtimeChannel | null = null;
let chatPollTimer: ReturnType<typeof setInterval> | undefined;
let chatTokenTimer: ReturnType<typeof setTimeout> | undefined;
let activeChatId: string | null = null;
let globalSearchTerm = '';
let globalSearchCategory = 'people';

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
  if (!target?.isConnected) return;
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
function moderationMenu(kind:'post'|'comment'|'profile'|'message', id:string, authorId?:string) {
  return `<details class="cc-card-menu"><summary aria-label="Options for this ${kind}">${iconMarkup('more')}</summary><button type="button" class="cc-quiet-button" data-report-kind="${kind}" data-report-id="${esc(id)}">report ${kind}</button>${authorId&&authorId!==me.user.id?`<button type="button" class="cc-quiet-button" data-block-author="${esc(authorId)}">block member</button>`:''}</details>`;
}
function postMenu(post:FeedPost) {
 const own=post.author?.id===me.user.id;
 return `<details class="cc-card-menu"><summary aria-label="Post options">${iconMarkup('more')}</summary>
 <button class="cc-quiet-button" data-save-post="${esc(post.id)}" data-saved="${!!post.saved}">${post.saved?'remove from saved':'save post'}</button>
 <button class="cc-quiet-button" data-copy-post="${esc(post.id)}">copy link</button>
 ${own?`<button class="cc-quiet-button" data-edit-post="${esc(post.id)}" data-post-body="${esc(post.body)}" data-post-link="${esc(post.linkUrl||'')}">edit post</button><button class="cc-quiet-button" data-remove-post="${esc(post.id)}">delete post</button>`:`<button class="cc-quiet-button" data-report-kind="post" data-report-id="${esc(post.id)}">report post</button>${post.author?`<button class="cc-quiet-button" data-block-author="${esc(post.author.id)}">block member</button>`:''}`}</details>`;
}
function bindPostMenus() {
 document.addEventListener('click',async event=>{
   const button=(event.target as Element).closest<HTMLButtonElement>('[data-save-post],[data-copy-post],[data-edit-post],[data-remove-post]');if(!button)return;
   try {
     if(button.dataset.savePost) {
       const saved=button.dataset.saved==='true';
       await optimisticChange(()=>{button.dataset.saved=String(!saved);button.textContent=saved?'save post':'remove from saved';},()=>api('/posts/'+button.dataset.savePost+'/bookmark',{method:'POST'}),()=>{button.dataset.saved=String(saved);button.textContent=saved?'remove from saved':'save post';});
     } else if(button.dataset.copyPost) {
       await navigator.clipboard.writeText(location.origin+'/community/#post:'+button.dataset.copyPost);message($('#cc-global-message'),'Post link copied.');
     } else if(button.dataset.editPost) {
       const text=window.prompt('Edit your post',button.dataset.postBody||'')?.trim();if(!text)return;
       await api('/posts/'+button.dataset.editPost,{method:'PATCH',body:JSON.stringify({body:text,linkUrl:button.dataset.postLink||null})});
       button.dataset.postBody=text;const body=button.closest('article')?.querySelector<HTMLElement>('[data-post-body-text]');if(body)body.textContent=text;
     } else if(button.dataset.removePost) {
       if(!await confirmAction('delete this post?','Your post will be removed.','delete post'))return;
       await api('/posts/'+button.dataset.removePost,{method:'DELETE'});const article=button.closest('article');if(article)article.remove();
       if(currentView().startsWith('post:'))location.hash='#home';
     }
   }catch(error){guardedError(error,$('#cc-global-message'));}
 });
}
function bindModeration() {
  document.addEventListener('click',async event=>{
    const target=(event.target as Element).closest<HTMLButtonElement>('[data-report-kind],[data-block-author]');
    if(!target)return;
    if(target.dataset.reportKind) {
      const reason=window.prompt('What should the team review?');if(!reason||reason.trim().length<5)return;
      const fields:Record<string,string>={post:'postId',comment:'commentId',profile:'targetUserId',message:'messageId'};
      try{await api('/reports',{method:'POST',body:JSON.stringify({[fields[target.dataset.reportKind]]:target.dataset.reportId,reason:reason.trim()})});message($('#cc-global-message'),'Report sent for review.');}
      catch(error){guardedError(error,$('#cc-global-message'));}
    } else if(target.dataset.blockAuthor) {
      if(!await confirmAction('block this member?','Their profile and content will be hidden from you.','block member'))return;
      try{await api('/blocks',{method:'POST',body:JSON.stringify({userId:target.dataset.blockAuthor})});await renderView();message($('#cc-global-message'),'Member blocked.');}
      catch(error){guardedError(error,$('#cc-global-message'));}
    }
  });
}
function collapseWorkspaceForm(form:HTMLFormElement|null,label:string,after?:Element|null) {
 if(!form)return;
 const details=document.createElement('details');details.className='cc-form-disclosure';
 const summary=document.createElement('summary');summary.textContent=label;details.append(summary);
 form.before(details);details.append(form);
 if(after)after.after(details);
}
async function readPostImage(value:FormDataEntryValue|null):Promise<string|undefined>{
 if(!(value instanceof File)||!value.size)return undefined;
 if(value.size>1024*1024||!['image/png','image/jpeg','image/webp','image/gif'].includes(value.type))throw new Error('Choose a PNG, JPEG, WebP or GIF under 1 MB.');
 return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Could not read the image.'));reader.readAsDataURL(value);});
}
function postImageMarkup(p:FeedPost){return p.imageData?`<img class="cc-post-image" src="${esc(p.imageData)}" alt="${esc(p.imageAlt)}" loading="lazy">`:'';}
function linkPreview(url?:string|null){if(!url)return '';try{const link=new URL(url);return `<a class="cc-link-preview" href="${esc(url)}" target="_blank" rel="noopener noreferrer"><strong>${esc(link.hostname)}</strong><small>${esc(url)}</small></a>`;}catch{return '';}}
function preparePostComposer(form:HTMLFormElement) {
 collapseWorkspaceForm(form,'write a post');
 const kind=form.querySelector<HTMLSelectElement>('[name="kind"]')!, poll=form.querySelector<HTMLInputElement>('[name="pollOptions"]')!;
 const sync=()=>{const active=kind.value==='poll';poll.disabled=!active;poll.closest<HTMLElement>('.cc-field')!.hidden=!active;};
  const image=form.querySelector<HTMLInputElement>('[name="image"]')!,alt=form.querySelector<HTMLInputElement>('[name="imageAlt"]')!;
  const syncImage=()=>{const selected=!!image.files?.length;alt.required=selected;alt.disabled=!selected;alt.closest<HTMLElement>('.cc-field')!.hidden=!selected;};
  image.addEventListener('change',syncImage);kind.addEventListener('change',sync);sync();syncImage();form.addEventListener('reset',()=>queueMicrotask(()=>{sync();syncImage();}));
}
function authorByline(person: Profile | null, createdAt: string) {
  const name = person?.name || 'Club member';
  const href = memberProfileHref(person?.username);
  const avatar = `<span class="cc-avatar ${palette(person?.id || name)}">${person?.avatarUrl ? `<img class="cc-avatar-photo" alt="" src="${esc(person.avatarUrl)}">` : initials(name)}</span>`;
  const identity = `${avatar}<span class="cc-byline-details"><strong>${esc(name)}</strong><small>${esc([person?.institutionName, person?.role && roleLabel(person.role)].filter(Boolean).join(' · '))}</small></span>`;
  return `<div class="cc-byline">${href ? `<a href="${esc(href)}">${identity}</a>` : `<span>${identity}</span>`}<time datetime="${esc(createdAt)}">${esc(friendlyTime(createdAt))}</time></div>`;
}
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
  const resetQuery = new URLSearchParams(location.search);
  let recovery = new URLSearchParams(location.search).get('recovery') === '1';
  let pendingRecovery: { tokenHash: string } | { code: string } | { accessToken: string; refreshToken: string } | null = null;
  const callbackCode = resetQuery.get('code');
  const callbackToken = resetQuery.get('token_hash') || resetQuery.get('token');
  if (reset && callbackToken && (!resetQuery.has('type') || resetQuery.get('type') === 'recovery')) {
    pendingRecovery = { tokenHash: callbackToken };
    history.replaceState(null, '', '/reset/');
  } else if (reset && callbackCode) {
    pendingRecovery = { code: callbackCode };
    history.replaceState(null, '', '/reset/');
  }
  const recoveryFragment = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (reset && recoveryFragment.get('type') === 'recovery') {
    const tokenHash = recoveryFragment.get('token_hash');
    const accessToken = recoveryFragment.get('access_token'), refreshToken = recoveryFragment.get('refresh_token');
    history.replaceState(null, '', location.pathname + location.search);
    if (tokenHash) pendingRecovery = { tokenHash };
    else if (accessToken && refreshToken) pendingRecovery = { accessToken, refreshToken };
    else message(status, 'That reset link is incomplete. Request a fresh link below.', true);
  }
  let changingPassword = recovery;
  const showRecoveryPasswordForm = () => {
    $('.auth-body h2')!.textContent = 'a fresh start.';
    $('.auth-body > p')!.textContent = 'Choose a new password for your next chapter.';
    const email = $('.field', form);
    const confirm = $('.reset-confirm-copy', form);
    const markup = `<label class="field"><span>new password</span><div class="password-wrap"><input type="password" id="new-password" name="password" autocomplete="new-password" minlength="12" maxlength="128" required placeholder="at least 12 characters"><button type="button" class="password-toggle" data-password="new-password" aria-controls="new-password" aria-pressed="false">show</button></div><small class="field-help">Use a unique password you don’t use anywhere else.</small></label>`;
    if (email) email.outerHTML = markup;
    else if (confirm) confirm.outerHTML = markup;
    submit.textContent = 'save new password';
    changingPassword = true;
    bindPassword(form);
  };
  const showRecoveryConfirmation = () => {
    $('.auth-body h2')!.textContent = 'a fresh start.';
    $('.auth-body > p')!.textContent = 'Your reset link is ready. Continue to confirm it and choose a new password.';
    const field = $('.field', form);
    if (field) field.outerHTML = '<p class="reset-confirm-copy">This link can be used once. Continue only if you requested a password reset.</p>';
    submit.textContent = 'continue to reset';
  };
  const showRequestRecoveryForm = () => {
    $('.auth-body h2')!.textContent = 'forgot your password?';
    $('.auth-body > p')!.textContent = 'We’ll help you find your way back to the club.';
    const markup = `<label class="field"><span>email address</span><input type="email" name="email" autocomplete="email" maxlength="254" placeholder="you@example.com" required></label>`;
    const field = $('.field', form), confirm = $('.reset-confirm-copy', form);
    if (field) field.outerHTML = markup;
    else if (confirm) confirm.outerHTML = markup;
    submit.textContent = 'send reset link';
    changingPassword = false;
  };
  if (reset && pendingRecovery) showRecoveryConfirmation();
  else if (reset && changingPassword) showRecoveryPasswordForm();
  else bindPassword(form);
  let github: HTMLButtonElement | null = null;
  if(!reset&&google){github=document.createElement('button');github.type='button';github.id='github-signin';github.className=google.className;github.textContent='continue with GitHub';github.hidden=true;google.insertAdjacentElement('afterend',github);}
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!config?.ready || !form.reportValidity()) return;
    message(status, '');
    const data = new FormData(form);
    await busy(submit, async () => {
      try {
        const email = String(data.get('email') || '').trim().toLowerCase();
        if (reset) {
          if (pendingRecovery) {
            const accepted = await auth.acceptRecovery(pendingRecovery);
            if (accepted.error) {
              pendingRecovery = null;
              history.replaceState(null, '', '/reset/?error=expired');
              showRequestRecoveryForm();
              throw new Error('That reset link has expired or was already used. Request a fresh link below.');
            }
            pendingRecovery = null;
            history.replaceState(null, '', '/reset/?recovery=1');
            showRecoveryPasswordForm();
            message(status, 'Reset link confirmed. Choose a new password.');
            return;
          }
          const result = changingPassword
            ? await auth.resetPassword({ newPassword: String(data.get('password')) })
            : await auth.requestPasswordReset({ email, redirectTo: location.origin + '/reset/' });
          if (result.error?.code === 'RECOVERY_REQUIRED') {
            showRequestRecoveryForm();
            history.replaceState(null, '', '/reset/?error=expired');
            throw new Error('That reset link has expired or was already used. Request a fresh link below.');
          }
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
        if (result.error) throw new Error('Google sign in couldn’t start. Please try again.');
      } catch (error) { message(status, errorText(error), true); }
    }, 'Opening Google…');
  });
  github?.addEventListener('click',async()=>{if(!config?.ready||!config.githubEnabled)return;await busy(github!,async()=>{try{const result=await auth.signIn.social({provider:'github',callbackURL:'/verify/',errorCallbackURL:'/login/?error=github'});if(result.error)throw new Error('GitHub sign in could not start. Please try again.');}catch(error){message(status,errorText(error),true);}},'Opening GitHub…');});
  if (!config.ready) {
    message(status, 'Accounts are opening soon. Please check back a little later.');
    return;
  }
  submit.disabled = false;
  if (google) { google.disabled = !config.googleEnabled; google.hidden = !config.googleEnabled; }
  if(github){github.hidden=!config.githubEnabled;github.disabled=!config.githubEnabled;}
  const divider = $('.cc-auth-divider'); if (divider) (divider as HTMLElement).hidden = !(config.googleEnabled||config.githubEnabled);
  if (signup) {
    const institutions = $('#institution-list');
    if (institutions) institutions.innerHTML = '<p>Any valid university email ending in <strong>.edu</strong> or a country variant such as <strong>.edu.pk</strong> works. We’ll send a code to that inbox.</p>';
  }
  if (new URLSearchParams(location.search).has('error')) message(status, reset ? 'That reset link has expired or has already been used. Request a fresh link below.' : 'Google sign in wasn’t completed. Please try again, or use your email and password.', true);
  if (!reset) {
    try { me = await api<Me>('/me'); updateNav(); location.replace(me.complete ? '/community/' : '/verify/'); } catch { /* A signed-out visitor is expected here. */ }
  }
}

function steps(current: number) {
  return `<ol class="cc-steps" aria-label="Account completion">${['your email', 'a quick check', 'your corner'].map((label, i) => `<li class="${i === current ? 'current' : i < current ? 'done' : ''}" ${i === current ? 'aria-current="step"' : ''}><span>${i < current ? '✓' : i + 1}</span>${label}</li>`).join('')}</ol>`;
}
function onboardingShell(step: number, content: string) {
  document.body.classList.add('cc-app-page');
  const root = $('#community-root')!;
  root.innerHTML = `<main class="cc-onboarding"><section class="cc-onboarding-story"><span class="cc-kicker">one last step to join</span><h1>join the club.<br><em>complete your account.</em></h1><p>Verify your university email and finish your profile to join Campus Club and meet people who are ready to build together.</p><div class="cc-membership-card">${windowBar('campus club membership')}<div class="cc-membership-inner"><span class="cc-membership-symbol" aria-hidden="true">✳</span><span class="cc-kicker">reserved for</span><strong>${esc(me.user.name)}</strong><span>${step === 2 ? esc(me.membership?.institutionName || 'your community') : 'your next chapter'}</span><div class="cc-membership-footer"><span>${step === 2 ? '✓ email verified' : 'a hello is the beginning'}</span><span aria-hidden="true">(˶ᵔ ᵕ ᵔ˶)</span></div></div></div><p class="cc-private-note">Your email stays private. Other members see your name, institution, and the profile you choose to share.</p></section><section class="cc-onboarding-panel">${steps(step)}<div class="cc-window">${windowBar(step === 2 ? 'complete your profile' : 'verify your membership')}<div class="cc-panel-body">${content}</div></div>${me.user.id ? '<button class="cc-quiet-button cc-onboarding-signout" data-signout>log out</button>' : '<a class="cc-quiet-button cc-onboarding-signout" href="/login/">back to login</a>'}</section></main>`;
  $('[data-signout]')?.addEventListener('click', signOut);
}
function verificationEmail() {
  onboardingShell(0, `<span class="cc-label">first, a quick introduction</span><h2>is this your campus?</h2><p>Use any university email ending in .edu or a country variant such as .edu.pk. We’ll send a verification code there.</p><form id="institution-form" method="post" action="/api/verification/send">${field('institutional email', `<input name="email" type="email" autocomplete="email" value="${esc(me.user.email)}" maxlength="254" required placeholder="you@university.edu">`)}<button class="cc-button cc-primary" type="submit">send my code</button><div class="cc-message" role="status" aria-live="polite"></div></form><p class="cc-footnote">A personal Gmail or Outlook address can’t complete this step. Verifying an email confirms access to that inbox, not someone’s identity or qualifications.</p>`);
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
  onboardingShell(1, `<span class="cc-label">you’ve got mail</span><h2>check your inbox.</h2><p>${signupPending ? 'If this signup can be completed, a code is on its way to' : 'A verification code was sent to'} <strong class="cc-email">${esc(email)}</strong>.</p>${signupPending ? '<p class="cc-footnote">If your email contains a confirmation link instead, open it and we’ll continue setup. Already have an account? <a href="/login/">Log in</a> or request a password reset.</p>' : ''}<form id="code-form" method="post" action="/api/verification/confirm">${field('verification code', '<input class="cc-otp-input" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" minlength="6" maxlength="8" required placeholder="000000">', 'The code expires in 10 minutes.')}<button class="cc-button cc-primary" type="submit">verify my email</button><div class="cc-message" role="status" aria-live="polite"></div></form><div class="cc-resend"><span>Nothing yet? Check your spam folder.</span><button id="resend-code" class="cc-quiet-button" disabled>resend in 60s</button></div><button class="cc-quiet-button" id="change-email">use a different email</button>`);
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
function profileForm(profile: Profile | null, onboarding: boolean) {
  const value = (key: keyof Profile, fallback = '') => esc(profile?.[key] ?? fallback);
  const selectedAvatar = profile?.avatarKey || (onboarding ? 'Memoji-01.png' : '');
  const avatarPicker = `<fieldset class="cc-memoji-picker"><legend>choose your little face</legend><p>Pick any avatar that feels like you. You can change it any time.</p><div class="cc-memoji-grid">${Array.from({ length: 26 }, (_, index) => { const key = `Memoji-${String(index + 1).padStart(2, '0')}.png`; return `<label class="cc-memoji-choice ${selectedAvatar === key ? 'is-selected' : ''}" title="Choose avatar ${index + 1}"><input type="radio" name="avatarKey" value="${key}" aria-label="Choose avatar ${index + 1}" ${selectedAvatar === key ? 'checked' : ''}><img src="/assets/memoji/${key}" alt=""></label>`; }).join('')}</div></fieldset>`;
  return `<form id="profile-form" method="post" action="/api/profile">
    ${avatarPicker}
    <div class="cc-form-columns">${field('your name', `<input name="name" required maxlength="80" autocomplete="name" value="${value('name', me.user.name)}" placeholder="what should we call you?">`)}${field('username', `<input name="username" required minlength="3" maxlength="24" pattern="[A-Za-z0-9_]{3,24}" value="${value('username')}" placeholder="your_name">`, 'Letters, numbers, and underscores.')}</div>
    <div class="cc-form-columns">${field('university', `<input name="university" maxlength="180" value="${value('university', me.membership?.institutionName || '')}" placeholder="your university">`)}${field('degree or program', `<input name="degree" maxlength="120" value="${value('degree')}" placeholder="BS Computer Science">`)}</div>
    <div class="cc-form-columns">${field('graduation year', `<input name="graduationYear" type="number" min="1950" max="2120" value="${profile?.graduationYear ?? ''}" placeholder="2028">`)}${field('city', `<input name="city" maxlength="100" value="${value('city')}" placeholder="Karachi">`)}</div>
    <div class="cc-form-columns">${field('your corner of tech', `<select name="role" required><option value="">choose your corner</option>${roles.map(([key, title]) => `<option value="${key}" ${profile?.role === key ? 'selected' : ''}>${title}</option>`).join('')}</select>`)}${field('a little introduction', `<input name="headline" maxlength="100" value="${value('headline')}" placeholder="building thoughtful things for the web">`, 'A sentence people can say hello to.')}</div>
    ${field('about you', `<textarea name="bio" rows="3" maxlength="600" placeholder="What are you learning, making, or excited to explore?">${value('bio')}</textarea>`)}
    <div class="cc-form-columns">${field('skills you bring', `<input name="skills" maxlength="400" value="${esc(profile?.skills?.join(', ') || '')}" placeholder="React, Figma, storytelling">`, 'Separate with commas. Up to 10 skills.')}${field('skills you’d love to team up with', `<input name="lookingFor" maxlength="400" value="${esc(profile?.lookingFor?.join(', ') || '')}" placeholder="UI design, Python, marketing">`, 'These help us suggest complementary people.')}</div>
    <fieldset class="cc-interests"><legend>what sparks your curiosity?</legend><div class="cc-interest-chips">${[...new Set([...interestOptions, ...(profile?.interests || [])])].map(interest => `<label><input type="checkbox" name="interest" value="${esc(interest)}" ${profile?.interests?.includes(interest) ? 'checked' : ''}><span>${esc(interest)}</span></label>`).join('')}</div></fieldset>
    <div class="cc-form-columns">${field('GitHub profile', `<input name="github" type="url" value="${esc(profile?.socialLinks?.github || '')}" placeholder="https://github.com/you">`)}${field('LinkedIn profile', `<input name="linkedin" type="url" value="${esc(profile?.socialLinks?.linkedin || '')}" placeholder="https://linkedin.com/in/you">`)}</div>
    ${field('personal site', `<input name="website" type="url" value="${esc(profile?.socialLinks?.website || '')}" placeholder="https://your.site">`)}
    ${field('time you could make for a project', `<select name="availability">${[0, 2, 5, 10, 20, 40].map(hours => `<option value="${hours}" ${Number(profile?.availability ?? 5) === hours ? 'selected' : ''}>${hours === 0 ? 'just exploring for now' : `around ${hours} hours / week`}</option>`).join('')}</select>`)}
    <label class="cc-check"><input type="checkbox" name="discoverable" ${profile?.discoverable === false ? '' : 'checked'}><span>Let other verified members discover my profile.<small>You can change this any time. Your email is never shown.</small></span></label>${onboarding ? '<label class="cc-check"><input type="checkbox" name="acceptLegal" required><span>I agree to the current draft <a href="/terms/" target="_blank" rel="noopener">Terms</a>, <a href="/privacy/" target="_blank" rel="noopener">Privacy</a>, and <a href="/trust/" target="_blank" rel="noopener">Community principles</a>.<small>These documents are marked draft and need team legal review before launch.</small></span></label>' : ''}<div class="cc-profile-form-bottom"><button class="cc-button cc-primary" type="submit">${onboarding ? 'complete sign-in' : 'save my profile'}</button><div class="cc-message" role="status" aria-live="polite"></div></div></form>`;
}
function bindProfile(onboarding: boolean) {
  const form = $<HTMLFormElement>('#profile-form')!;
  form.querySelectorAll<HTMLInputElement>('input[name="avatarKey"]').forEach(input => input.addEventListener('change', () => form.querySelectorAll('.cc-memoji-choice').forEach(choice => choice.classList.toggle('is-selected', Boolean(choice.querySelector<HTMLInputElement>('input')?.checked)))));
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (!form.reportValidity()) return;
    const data = new FormData(form);
    const year=String(data.get('graduationYear')||'').trim();
    const profile = { avatarKey: String(data.get('avatarKey') || me.profile?.avatarKey || '') || undefined, name: String(data.get('name')).trim(), username: String(data.get('username')).trim(), university: String(data.get('university')).trim(), degree: String(data.get('degree')).trim(), graduationYear: year ? Number(year) : null, city: String(data.get('city')).trim(), socialLinks: { github: String(data.get('github')).trim(), linkedin: String(data.get('linkedin')).trim(), website: String(data.get('website')).trim() }, role: String(data.get('role')), headline: String(data.get('headline')).trim(), bio: String(data.get('bio')).trim(), skills: tokens(data.get('skills')), interests: data.getAll('interest').map(String), lookingFor: tokens(data.get('lookingFor')), availability: Number(data.get('availability')), discoverable: data.has('discoverable') };
    await busy($<HTMLButtonElement>('[type=submit]', form)!, async () => {
      try {
        if (onboarding) await api('/legal/accept', { method: 'POST', body: JSON.stringify({ accepted: data.has('acceptLegal') }) });
        await api('/profile', { method: 'PUT', body: JSON.stringify(profile) });
        me = await api<Me>('/me');
        if (onboarding) location.assign('/community/');
        else { profileView(); message($('.cc-global-message'), 'Saved. Your corner is up to date.'); }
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
  document.querySelectorAll('[data-member-initials]').forEach(element => { element.innerHTML = me.profile?.avatarUrl ? `<img class="cc-avatar-photo" alt="" src="${esc(me.profile.avatarUrl)}">` : initials(me.profile?.name || me.user.name); });
}
const workspaceIcons: Record<string, string> = {
  home: '<path d="m3 10 9-7 9 7v10H3z"/><path d="M9 20v-7h6v7"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  collaborate: '<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/>',
  projects: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  spaces: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>',
  events: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 3"/>',
  messages: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  connections: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v1"/>',
  teams: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M8 6V4h8v2M3 12h18"/>',
  mentorship: '<path d="m2 9 10-5 10 5-10 5zM6 11v5c4 3 8 3 12 0v-5M22 9v7"/>',
  admin: '<path d="M12 3v17M5 7h14M5 7l-3 7h6zM19 7l-3 7h6zM7 21h10"/>',
  activity: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 20h4"/>',
  settings: '<path d="m9 3 1 3h4l1-3 3 2-1 3 3 2 2-1v6l-3-1-2 3 1 3-4 2-1-3h-3l-1 3-4-2 1-3-2-3-3 1V9l3 1 2-3-1-2z"/><circle cx="12" cy="12" r="3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9a7 7 0 0 1 12-3L20 12M4 12l2.5 6a7 7 0 0 0 12-3"/>',
  institution: '<path d="m3 9 9-6 9 6H3zm3 3v6m6-6v6m6-6v6M3 21h18"/>',
  heart: '<path d="M20.5 8.5c0 4-4 7-8.5 10.5C7.5 15.5 3.5 12.5 3.5 8.5a4.5 4.5 0 0 1 8.5-2 4.5 4.5 0 0 1 8.5 2z"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'
};
function iconMarkup(name: string) {
  return `<svg class="cc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${workspaceIcons[name] || ''}</svg>`;
}
function communityShell() {
  document.body.classList.add('cc-app-page', 'cc-member-page');
  const nav = [...workspaceNavigation, ...(me.user.isAdmin ? [['admin', 'admin', 'Administration'] as const] : [])];
  const navLinks = nav.map(([key,icon,label])=>`<a href="#${key}" data-view="${key}"><span>${workspaceIcons[icon] ? iconMarkup(icon) : ''}</span>${label}</a>`).join('');
  $('#community-root')!.innerHTML = `<main class="cc-workspace cc-member-workspace"><aside class="cc-sidebar"><a class="cc-desk-label" href="/community/"><img src="/club-icon.svg" alt=""><span>Campus Club</span></a><nav class="cc-side-nav" aria-label="Community navigation">${navLinks}</nav><details class="cc-mobile-nav"><summary><span>Workspace navigation</span><strong data-mobile-view-label>Home</strong></summary><nav aria-label="Community navigation">${navLinks}</nav></details><a class="cc-app-create" href="#collaborate"><span>${iconMarkup('plus')}</span> start something</a><div class="cc-sidebar-bottom"><a href="#profile" data-view="profile"><span class="cc-sidebar-avatar">${me.profile?.avatarUrl?`<img class="cc-avatar-photo" src="${esc(me.profile.avatarUrl)}" alt="">`:`<span class="cc-avatar sage">${initials(me.profile?.name || me.user.name)}</span>`}</span><span><strong data-member-name>${esc(me.profile?.name || me.user.name)}</strong><small>${esc(me.membership?.institutionName || 'verified member')}</small></span><span class="cc-sidebar-more">${iconMarkup('more')}</span></a><button class="cc-quiet-button" data-signout>log out</button></div></aside><section class="cc-workarea"><header class="cc-app-topbar"><div class="cc-app-topbar-label"><span>YOUR WORKSPACE</span><strong data-app-view-label>Home</strong></div><form id="cc-workspace-search" role="search"><span>${iconMarkup('search')}</span><input name="q" type="search" maxlength="80" placeholder="Search by name, @username, skill…" aria-label="Search by name, username, or skill"><button type="submit" aria-label="Search Campus Club">search</button></form><div class="cc-app-topbar-actions"><a href="#collaborate" class="cc-app-primary-action"><span>${iconMarkup('plus')}</span> create</a></div></header><div id="cc-global-message" class="cc-message cc-global-message" role="status" aria-live="polite"></div><div id="cc-view"></div></section><aside class="cc-context-rail"><section class="cc-context-card cc-profile-health"><div class="cc-context-heading"><h2>your profile</h2><a href="#profile">edit</a></div><div class="cc-context-person">${me.profile?.avatarUrl?`<img class="cc-avatar-photo" src="${esc(me.profile.avatarUrl)}" alt="">`:`<span class="cc-avatar sage">${initials(me.profile?.name || me.user.name)}</span>`}<div><strong>${esc(me.profile?.name || me.user.name)}</strong><small>${esc(me.profile?.role ? roleLabel(me.profile.role) : 'club member')}</small></div></div><div class="cc-profile-strength"><span>Profile strength</span><strong>${Math.min(100,Math.max(35,(me.profile?.skills?.length||0)*6+(me.profile?.interests?.length||0)*5+35))}%</strong></div><div class="cc-progress-track"><i style="width:${Math.min(100,Math.max(35,(me.profile?.skills?.length||0)*6+(me.profile?.interests?.length||0)*5+35))}%"></i></div><a class="cc-context-link" href="#profile">add a little more about you <span>${iconMarkup('arrow')}</span></a></section><section class="cc-context-card"><div class="cc-context-heading"><h2>pick up a thread</h2></div><a class="cc-context-row" href="#collaborate"><span class="cc-context-icon cc-icon-blue">${iconMarkup('collaborate')}</span><span><strong>find a project team</strong><small>post an idea or pitch in</small></span><b>${iconMarkup('arrow')}</b></a><a class="cc-context-row" href="#communities"><span class="cc-context-icon cc-icon-lilac">${iconMarkup('spaces')}</span><span><strong>explore your spaces</strong><small>learn with people like you</small></span><b>${iconMarkup('arrow')}</b></a><a class="cc-context-row" href="#events"><span class="cc-context-icon cc-icon-yellow">${iconMarkup('events')}</span><span><strong>see what’s happening</strong><small>meet beyond your campus</small></span><b>${iconMarkup('arrow')}</b></a></section><section class="cc-context-card"><div class="cc-context-heading"><h2>people to meet</h2><button class="cc-context-refresh" type="button" data-refresh-people aria-label="Refresh people suggestions">${iconMarkup('refresh')}</button></div><div id="cc-context-people"><div class="cc-context-loading">Finding your people…</div></div></section><div class="cc-context-footer"><span>Stay curious. Be kind.</span><a href="/trust/">Community principles</a></div></aside></main><dialog id="cc-confirm" class="cc-confirm"><form method="dialog"><h2 id="cc-confirm-title"></h2><p id="cc-confirm-description"></p><div class="cc-dialog-actions"><button class="cc-button" value="cancel">keep it as is</button><button class="cc-button cc-danger" value="confirm">confirm</button></div></form></dialog>`;
  updateMemberIdentity();
  const mobileNav=$<HTMLDetailsElement>('.cc-mobile-nav');
  mobileNav?.querySelectorAll('a').forEach(link=>link.addEventListener('click',()=>{mobileNav.open=false;}));
  $('[data-signout]')?.addEventListener('click', signOut);
  const searchForm=$<HTMLFormElement>('#cc-workspace-search')!;
  searchForm.onsubmit=event=>{event.preventDefault();globalSearchTerm=String(new FormData(searchForm).get('q')||'').trim();if(currentView()==='search')void renderView();else location.hash='#search';};
  $('[data-refresh-people]')?.addEventListener('click',()=>void loadWorkspacePeople());
  window.addEventListener('hashchange', renderView);
  void renderView();
  void loadWorkspacePeople();
  void refreshActivityBadge();
  bindModeration();
  bindPostMenus();
}
async function loadWorkspacePeople() {
  const target=$('#cc-context-people');if(!target)return;
  try {
    const {people}=await api<{people:Person[]}>('/people?page=1');
    target.innerHTML=people.length?people.slice(0,3).map(person=>followSuggestionCard(person,true)).join('')+`<a class="cc-context-link" href="#search">search members <span>${iconMarkup('arrow')}</span></a>`:empty('More people are on the way.','Try a username or skill in search.','✳');
    bindFollowButtons(target);
  } catch { target.innerHTML=`<a class="cc-context-link" href="#search">search members <span>${iconMarkup('arrow')}</span></a>`; }
}
function currentView() {
  const hash=location.hash.slice(1);
  if(hash.startsWith('member:')||hash.startsWith('post:')||hash.startsWith('space:')||hash.startsWith('follow-list:')) return hash;
  if(hash.startsWith('messages:')) return 'messages';
  if(hash.startsWith('teams:')) return 'teams';
  if(hash.startsWith('collaborate:')) return 'collaborate';
  if(hash.startsWith('settings/')) return 'settings';
  return ['home','discover','collaborate','events','communities','messages','notifications','connections','profile','projects','saved','experience','settings','admin','teams','mentorship','search'].includes(hash) ? hash : 'home';
}
async function renderView() {
  const view = currentView();
  const title=$('[data-app-view-label]');if(title)title.textContent=workspaceViewLabel(view);
  const mobileTitle=$('[data-mobile-view-label]');if(mobileTitle)mobileTitle.textContent=workspaceViewLabel(view);
  const mobileNav=$<HTMLDetailsElement>('.cc-mobile-nav');if(mobileNav)mobileNav.open=false;
  if(view!=='messages') void stopChatRealtime();
  document.querySelectorAll<HTMLAnchorElement>('[data-view]').forEach(link => { link.classList.toggle('active', link.dataset.view === (view.startsWith('space:')?'communities':view)); if (link.dataset.view === (view.startsWith('space:')?'communities':view)) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); });
  message($('#cc-global-message'), '');
  if (view === 'profile') { renderVersion++; profileView(); }
  else if (view === 'projects') await projectsView();
  else if (view === 'saved') await savedView();
  else if (view === 'experience') await experienceView();
  else if (view === 'admin' && me.user.isAdmin) await adminView();
  else if (view === 'teams') { await teamsView(); const id=location.hash.match(/^#teams:([a-f0-9-]+)$/i)?.[1]; if(id) document.getElementById('team-'+id)?.scrollIntoView({block:'start'}); }
  else if (view === 'mentorship') await mentorshipView();
  else if (view === 'search') await searchView();
  else if (view === 'discover') await discoverView();
  else if (view.startsWith('member:')) await publicProfileView(view.slice(7));
  else if (view.startsWith('post:')) await singlePostView(view.slice(5));
  else if (view.startsWith('space:')) await spaceView(view.slice(6));
  else if (view.startsWith('follow-list:')) await followListView(view.slice(12));
  else if (view === 'connections') await connectionsView();
  else if (view === 'home') await feedView();
  else if (view === 'collaborate') { await collaborateView(); const target=location.hash.match(/^#collaborate:([a-f0-9-]+)$/i)?.[1]; if(target) document.getElementById('request-'+target)?.scrollIntoView({block:'start'}); }
  else if (view === 'events') await eventsView();
  else if (view === 'communities') await communitiesView();
  else if (view === 'messages') { await messagesView(); const target=location.hash.match(/^#messages:([a-f0-9-]+)$/i)?.[1]; if(target) await openConversation(target); }
  else if (view === 'notifications') await notificationsView();
  else await settingsView();
}
function header(eyebrow: string, title: string, description: string) { return `<header class="cc-page-heading"><span class="cc-kicker">${eyebrow}</span><h1>${title}</h1><p>${description}</p></header>`; }
const loading = '';
function empty(title: string, description: string, _symbol = '☻') { return `<div class="cc-empty"><h2>${title}</h2>${description ? `<p>${description}</p>` : ''}</div>`; }
function followSuggestionCard(person:Person,compact=false){const profileHref=person.username?`#member:${encodeURIComponent(person.username)}`:'#search';const why=(person.matchReasons||[]).slice(0,2).join(' · ')||'A good person to know';return `<article class="cc-follow-suggestion ${compact?'is-compact':''}"><a class="cc-follow-avatar" href="${esc(profileHref)}">${person.avatarUrl?`<img class="cc-avatar-photo" src="${esc(person.avatarUrl)}" alt="">`:`<span class="cc-avatar ${palette(person.id)}">${initials(person.name)}</span>`}</a><div class="cc-follow-copy"><a href="${esc(profileHref)}"><strong>${esc(person.name)}</strong></a><small>${person.username?`@${esc(person.username)} · `:''}${esc(roleLabel(person.role))} · ${esc(person.institutionName)}</small>${compact?'':`<p>${esc(why)}</p>`}</div><button type="button" class="cc-follow-button ${person.following?'is-following':''}" data-follow-id="${esc(person.id)}" data-following="${person.following?'true':'false'}" aria-pressed="${person.following?'true':'false'}">${person.following?'following':'follow'}</button></article>`;}
function bindFollowButtons(root:ParentNode=document) {
 root.querySelectorAll<HTMLButtonElement>('[data-follow-id]').forEach(button=>button.onclick=async()=>{
   const targetId=button.dataset.followId!,following=button.dataset.following==='true';
   const paint=(value:boolean)=>{button.dataset.following=String(value);button.setAttribute('aria-pressed',String(value));button.classList.toggle('is-following',value);button.textContent=value?'following':'follow';};
   button.disabled=true;
   try{await optimisticChange(()=>paint(!following),()=>api(following?`/follows/${encodeURIComponent(targetId)}`:'/follows',{method:following?'DELETE':'POST',...(following?{}:{body:JSON.stringify({targetId})})}),()=>paint(following));}
   catch(error){guardedError(error,$('#cc-global-message'));}finally{button.disabled=false;}
 });
}
function profileCard(person: Person, connection?: Connection, connectionTab?: string) {
  let actions = '';
  if (connection && connectionTab === 'incoming') actions = `<button class="cc-button cc-primary" data-action="accept" data-connection="${esc(connection.id)}">accept hello</button><button class="cc-quiet-button" data-action="decline" data-connection="${esc(connection.id)}">decline</button>`;
  else if (connection && connectionTab === 'sent') actions = `<span class="cc-connection-label">${iconMarkup('messages')} hello sent</span><button class="cc-quiet-button" data-action="cancel" data-connection="${esc(connection.id)}">cancel request</button>`;
  else if (connection && connectionTab === 'accepted') actions = `<span class="cc-connection-label">${iconMarkup('check')} connected</span><button class="cc-button" data-open-chat="${esc(person.id)}">message</button><button class="cc-quiet-button" data-action="remove" data-connection="${esc(connection.id)}">disconnect</button>`;
  else if (person.connection?.status === 'accepted') actions = `<button class="cc-button cc-connected" data-open-chat="${esc(person.id)}">${iconMarkup('check')} connected · message</button>`;
  else if (person.connection?.direction === 'incoming') actions = `<button class="cc-button cc-primary" data-action="accept" data-connection="${esc(person.connection.id)}">accept hello</button>`;
  else if (person.connection) actions = `<button class="cc-button" data-action="cancel" data-connection="${esc(person.connection.id)}">hello sent · cancel</button>`;
  else actions = `<button class="cc-button cc-primary" data-connect="${esc(person.id)}">connect <span>${iconMarkup('collaborate')}</span></button>`;
  return `<article class="cc-person-card"><div class="cc-card-top"><div class="cc-avatar ${palette(person.id)}">${person.avatarUrl ? '<img class="cc-avatar-photo" alt="" src="'+esc(person.avatarUrl)+'">' : initials(person.name)}</div><span class="cc-role">${esc(roleLabel(person.role))}</span><details class="cc-card-menu"><summary aria-label="Options for ${esc(person.name)}">${iconMarkup('more')}</summary><button class="cc-quiet-button" data-block="${esc(person.id)}" data-person-name="${esc(person.name)}">block member</button></details></div><h2>${person.username?`<a href="#member:${esc(person.username)}">${esc(person.name)}</a>`:esc(person.name)}</h2><div class="cc-institution">${iconMarkup('institution')} ${esc(person.institutionName)}</div><p class="cc-person-headline">${esc(person.headline || 'Curious about what we could build together.')}</p>${person.bio ? `<details class="cc-bio"><summary>a little more about me</summary><p>${esc(person.bio)}</p></details>` : ''}<div class="cc-tags">${(person.skills || []).slice(0, 5).map(skill => `<span>${esc(skill)}</span>`).join('')}</div><div class="cc-card-meta"><span>${iconMarkup('events')} ${person.availability ? `${Number(person.availability)} hrs / week` : 'just exploring'}</span></div>${person.matchReasons?.length ? `<div class="cc-match"><span>${iconMarkup('collaborate')}</span><span>${esc(person.matchReasons.slice(0, 2).join(' · '))}</span></div>` : ''}${connection?.note&&connectionTab==='incoming'?`<p class="cc-profile-help">Request note: ${esc(connection.note)}</p>`:''}<div class="cc-card-actions"><button class="cc-follow-button ${person.following?'is-following':''}" data-follow-id="${esc(person.id)}" data-following="${!!person.following}" aria-pressed="${!!person.following}">${person.following?'following':'follow'}</button>${actions}</div><p class="cc-profile-help">Follow to see updates. Connect to start a conversation.</p></article>`;
}
function followListLinks(id:string){return `<div class="cc-card-actions"><a class="cc-button" href="#follow-list:${esc(id)}:followers">followers</a><a class="cc-button" href="#follow-list:${esc(id)}:following">following</a></div>`;}
async function followListView(target:string){
 const viewRoot=beginView();const $=scopedViewQuery(viewRoot);const [id,direction]=target.split(':');
 if(!/^[a-f0-9-]{36}$/i.test(id||'')||!['followers','following'].includes(direction)){location.hash='#connections';return;}
 $('#cc-view')!.innerHTML=`<a class="cc-button" href="#connections">back to connections</a>${header('your network.',direction+'.','Members in this list can be opened from their profiles.')}<div id="follow-list"></div>`;
 const root=$('#follow-list')!;
 try{const {people}=await api<{people:Profile[]}>(`/members/${id}/followers/${direction}`);if(!root.isConnected)return;root.innerHTML=people.length?people.map(p=>`<article class="cc-person-card">${p.username?`<a href="#member:${esc(p.username)}">${esc(p.name)}</a>`:esc(p.name)} <small>${esc(p.institutionName)}</small></article>`).join(''):empty(`no ${direction} yet.`,'Members will appear here as your network grows.');}catch(error){root.textContent='This list could not be loaded. Please try again.';guardedError(error,$('#cc-global-message'));}
}
async function publicProfileView(username:string){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 if(!/^[a-z0-9_]{3,24}$/.test(username)){location.hash='#search';return;}
 $('#cc-view')!.innerHTML=`${header('member profile.','member profile.','See what this member is working on.')}<div id="public-profile"></div>`;
 try {
   const {profile,projects,following,connection,isSelf}=await api<{profile:Profile;projects:Record<string,unknown>[];following:boolean;connection:Person['connection'];isSelf:boolean}>('/members/'+encodeURIComponent(username));
   const root=$('#public-profile')!;
   root.innerHTML=`<article class="cc-window"><div class="cc-panel-body"><div class="cc-card-top">${profile.avatarUrl?`<img class="cc-avatar-photo" src="${esc(profile.avatarUrl)}" alt="">`:`<span class="cc-avatar ${palette(profile.id)}">${initials(profile.name)}</span>`}<span class="cc-role">${esc(roleLabel(profile.role))}</span></div><h2>${esc(profile.name)}</h2>${isSelf?'':moderationMenu('profile',profile.id,profile.id)}<p>${esc(profile.headline||'')}</p><p>${esc(profile.institutionName)}</p>${followListLinks(profile.id)}<p>${esc(profile.bio||'')}</p><div class="cc-tags">${[...(profile.skills||[]),...(profile.interests||[])].map(tag=>`<span>${esc(tag)}</span>`).join('')}</div>
   ${isSelf?'<a class="cc-button" href="#profile">edit your profile</a>':`<div class="cc-card-actions"><button class="cc-follow-button ${following?'is-following':''}" data-follow-id="${esc(profile.id)}" data-following="${following}" aria-pressed="${following}">${following?'following':'follow'}</button>
   ${connection?.status==='accepted'?`<button class="cc-button cc-primary" data-open-chat="${esc(profile.id)}">message</button>`:connection?.direction==='incoming'?`<button class="cc-button cc-primary" data-action="accept" data-connection="${esc(connection.id)}">accept connection</button>`:connection?`<span>connection request sent</span>`:`<button class="cc-button cc-primary" data-connect="${esc(profile.id)}">connect</button>`}</div><p class="cc-profile-help">Follow to see updates. Connect to start a conversation.</p>`}</div></article>
   <section><h2>projects</h2>${projects.length?projects.map(project=>`<article class="cc-person-card"><h3>${esc(project.title)}</h3><p>${esc(project.tagline)}</p><p>${esc(project.description)}</p></article>`).join(''):empty('no projects yet.','They may add a project later.')}</section>`;
   bindFollowButtons(root);bindCardActions();
 } catch(error){$('#public-profile')!.innerHTML=empty('profile unavailable.','This profile may no longer be visible.');guardedError(error,$('#cc-global-message'));}
}
async function connectionsView() {
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
  const version = ++renderVersion;
  $('#cc-view')!.innerHTML = `${header('every connection starts somewhere.', 'your circle, taking shape.', 'A thoughtful hello. A shared idea. A few people who get what you’re making.')}<div class="cc-connection-tabs" role="tablist" aria-label="Connection requests">${[['incoming', 'hellos for you'], ['sent', 'hellos you sent'], ['accepted', 'your people']].map(([key, label]) => `<button id="tab-${key}" role="tab" data-tab="${key}" aria-controls="cc-connections-results" aria-selected="${tab === key}" tabindex="${tab === key ? 0 : -1}" class="${tab === key ? 'active' : ''}">${label}</button>`).join('')}</div><div id="cc-connections-results" role="tabpanel" aria-labelledby="tab-${tab}">${loading}</div>`;
  const tabs = [...viewRoot.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  tabs.forEach((button, index) => {
    button.addEventListener('click', () => { tab = button.dataset.tab!; connectionPage = 1; void connectionsView(); });
    button.addEventListener('keydown', event => { if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const target = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length; tabs[target].focus(); tabs[target].click(); } });
  });
  try {
    const result = await api<{ connections: Connection[]; hasMore: boolean }>('/connections?tab=' + tab + '&page=' + connectionPage);
    if (version !== renderVersion) return;
    $('#cc-connections-results')!.innerHTML = result.connections.length ? `<div class="cc-people-grid">${result.connections.map(connection => profileCard(connection.person, connection, tab)).join('')}</div>` : empty(tab === 'incoming' ? 'a quiet inbox, for now.' : tab === 'sent' ? 'your first hello is waiting.' : 'good people take a little finding.', tab === 'incoming' ? 'New connection requests will land here. You decide who becomes part of your circle.' : tab === 'sent' ? 'Search by username or skill to find someone to connect with.' : 'When a request is accepted, your new connection will appear here.', '✉') + '<a class="cc-button cc-retry" href="#search">search members</a>';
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
    bindFollowButtons($('#cc-connections-results')!);
  } catch (error) { if (version !== renderVersion) return; $('#cc-connections-results')!.innerHTML = empty('couldn’t open your inbox.', 'Please try loading your connections again.', '☁') + '<button id="retry-connections" class="cc-button cc-retry">try again</button>'; $('#retry-connections')?.addEventListener('click', () => void connectionsView()); guardedError(error, $('#cc-global-message')); }
}
function profileView() {
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
  $('#cc-view')!.innerHTML = `${header('a little more you.', 'make yourself easy to find.', 'Your skills and interests help good people find a reason to say hello.')}<div class="cc-profile-layout"><div class="cc-window">${windowBar('your corner profile')}<div class="cc-panel-body">${profileForm(me.profile, false)}</div></div><aside class="cc-profile-aside"><div class="cc-profile-pass"><div class="cc-avatar ${palette(me.user.id)}" data-member-initials>${initials(me.profile?.name || me.user.name)}</div><h2 data-member-name>${esc(me.profile?.name || me.user.name)}</h2><p>${esc(me.membership?.institutionName)}</p><span class="cc-verified">${iconMarkup('check')} institutional email verified</span></div><div class="cc-profile-tip"><span>${iconMarkup('collaborate')}</span><h3>a profile is an invitation.</h3><p>Be specific about what you love doing, what you want to learn, and the kind of teammate you’re looking for.</p><p>You can keep your profile out of search and suggestions with the checkbox below the form.</p>${me.profile?followListLinks(me.profile.id):""}<div class="cc-card-actions"><a class="cc-button" href="#projects">your projects</a><a class="cc-button" href="#experience">experience &amp; education</a></div></div></aside></div>`;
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
      if(me.profile) { me.profile.avatarUrl=data.avatarUrl; me.profile.avatarKey=null; }
      if(viewRoot.isConnected) profileView(); message($('#cc-global-message'),'Profile photo updated.');
    } catch(error) { message($('#cc-global-message'),errorText(error),true); } finally { input.disabled=false; }
  };
  if (me.profile?.avatarUrl) { const img=document.createElement('img'); img.src=me.profile.avatarUrl; img.alt='Your chosen profile avatar'; img.className='cc-avatar'; $('.cc-profile-pass .cc-avatar')?.replaceWith(img); }
  if (me.profile?.visibility === 'public' && me.profile.discoverable && me.profile.username) { const link=document.createElement('a'); link.className='cc-button'; link.href=`/u/${encodeURIComponent(me.profile.username)}`; link.textContent='view my public profile'; aside.append(link); }

}
type TeammateCall={id:string;title:string;idea:string;skillsNeeded:string[];openSpots:number;hoursPerWeek:number;deadline?:string|null;teamId?:string|null;isMine:boolean};
function teamCallWidget(call:TeammateCall){return `<article class="cc-team-call-widget"><span class="cc-team-call-eyebrow">LOOKING FOR TEAMMATES</span><h3>${esc(call.title)}</h3><p>${esc(call.idea)}</p><div class="cc-team-call-bottom"><div class="cc-team-call-meta"><div class="cc-tags">${call.skillsNeeded.slice(0,4).map(skill=>`<span>${esc(skill)}</span>`).join('')}</div><small>${esc(call.openSpots)} open spot${call.openSpots===1?'':'s'} · ${esc(call.hoursPerWeek)} hrs / week${call.deadline?` · until ${esc(call.deadline)}`:""}</small></div>${call.teamId?`<a class="cc-button" href="#teams:${esc(call.teamId)}">open team room</a>`:call.isMine?'<span class="cc-team-call-yours">your invitation</span>':`<button type="button" class="cc-button cc-team-call-action" data-open-team-call="${esc(call.id)}">pitch in ${iconMarkup('arrow')}</button>`}</div><form class="cc-team-call-pitch" data-team-call-form="${esc(call.id)}" hidden><label><span class="sr-only">How could you help?</span><input name="pitch" maxlength="200" required placeholder="One line about how you’d help…"></label><button class="cc-button cc-primary" type="submit">send a pitch</button></form></article>`;}
function bindTeamCallWidgets(root:ParentNode){root.querySelectorAll<HTMLButtonElement>('[data-open-team-call]').forEach(button=>button.onclick=()=>{const form=root.querySelector<HTMLFormElement>(`[data-team-call-form="${CSS.escape(button.dataset.openTeamCall!)}"]`);if(!form)return;form.hidden=!form.hidden;if(!form.hidden)$<HTMLInputElement>('input',form)?.focus();});root.querySelectorAll<HTMLFormElement>('[data-team-call-form]').forEach(form=>form.onsubmit=async event=>{event.preventDefault();const button=$<HTMLButtonElement>('[type=submit]',form)!;await busy(button,async()=>{try{await api(`/collaboration/${form.dataset.teamCallForm}/pitches`,{method:'POST',body:JSON.stringify({pitch:String(new FormData(form).get('pitch')).trim()})});form.innerHTML='<p class="cc-team-call-sent">Pitch sent to the project owner. Nice first step.</p>';}catch(error){guardedError(error,$('#cc-global-message'));}},'Sending…');});}
async function singlePostView(id:string) {
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('community conversation.','post.','Read the full update and its replies.')}<div id="single-post"></div>`;
 const root=$('#single-post')!;
 try {
   const [{post:p},{comments}]=await Promise.all([
     api<{post:FeedPost}>('/posts/'+encodeURIComponent(id)),
     api<{comments:{id:string;body:string;createdAt:string;author:Profile|null}[]}>('/posts/'+encodeURIComponent(id)+'/comments')
   ]);
   if(!root.isConnected)return;
   root.innerHTML=`<article class="cc-person-card cc-feed-card">${authorByline(p.author,p.createdAt)}${postMenu(p)}<p data-post-body-text>${esc(p.body)}</p>${postImageMarkup(p)}${linkPreview(p.linkUrl)}${pollMarkup(p)}<section><h2>comments</h2>${'<div data-comment-list>'+commentTreeMarkup(comments)+'</div>'}||'<p>No comments yet.</p>'}<form class="cc-pitch-form"><input name="body" required maxlength="1200" aria-label="Comment" placeholder="add a comment"><button class="cc-button cc-primary">reply</button></form></section></article>`;
   bindThreadActions(root.querySelector<HTMLElement>('[data-comment-list]')!,id);
   bindPolls(root);
   root.querySelector('form')!.onsubmit=async e=>{
     e.preventDefault();const form=e.currentTarget as HTMLFormElement,input=form.querySelector('input')!,body=input.value.trim();if(!body)return;
     const item=document.createElement('div');item.innerHTML=commentMarkup({id:'',body,createdAt:new Date().toISOString(),author:me.profile});
     try{await optimisticChange(()=>{form.before(item);input.value='';},async()=>{
       const {comment}=await api<{comment:{id:string;createdAt:string}}>('/posts/'+encodeURIComponent(id)+'/comments',{method:'POST',body:JSON.stringify({body})});
       item.innerHTML=commentTreeMarkup([{...comment,body,author:me.profile}]);
     },()=>{item.remove();if(!input.value)input.value=body;});}catch(error){guardedError(error,$('#cc-global-message'));}
   };
 } catch(error){root.innerHTML=empty('post unavailable.','This post may have been removed.');guardedError(error,$('#cc-global-message'));}
}
type ThreadComment = {id:string;body:string;createdAt:string;author:Profile|null;parentId?:string|null};
function commentMarkup(c:ThreadComment) {
 return `<div class="cc-comment" data-comment-id="${esc(c.id)}">${authorByline(c.author,c.createdAt)}${c.id?moderationMenu('comment',c.id,c.author?.id):''}<p data-comment-body>${esc(c.body)}</p>${c.id?`<div class="cc-card-actions">${!c.parentId?`<button class="cc-quiet-button" data-reply-comment="${esc(c.id)}">reply</button>`:''}${c.author?.id===me.user.id?`<button class="cc-quiet-button" data-edit-comment="${esc(c.id)}">edit</button><button class="cc-quiet-button" data-delete-comment="${esc(c.id)}">delete</button>`:''}</div>`:''}</div>`;
}
function commentTreeMarkup(comments:ThreadComment[]) {
 return groupThreadComments(comments).map(({comment,replies})=>`<div class="cc-comment-group">${commentMarkup(comment)}<div class="cc-comment-replies">${replies.map(commentMarkup).join('')}</div></div>`).join('');
}
function bindThreadActions(root:HTMLElement,postId:string) {
 if(root.dataset.threadBound)return;root.dataset.threadBound='true';
 root.addEventListener('click',async event=>{
   const button=(event.target as Element).closest<HTMLButtonElement>('[data-reply-comment],[data-edit-comment],[data-delete-comment]');
   if(!button)return;
   const comment=button.closest<HTMLElement>('.cc-comment')!, body=comment.querySelector<HTMLElement>('[data-comment-body]')!;
   if(button.dataset.replyComment) {
     if(comment.querySelector('form'))return;
     const form=document.createElement('form');form.className='cc-pitch-form';form.innerHTML='<input name="body" required maxlength="1200" aria-label="Reply" placeholder="write a reply"><button class="cc-button cc-primary">reply</button>';comment.append(form);form.querySelector('input')!.focus();
     form.onsubmit=async e=>{e.preventDefault();const input=form.querySelector('input')!,text=input.value.trim();if(!text)return;
       try{const {comment:created}=await api<{comment:{id:string;createdAt:string}}>(`/posts/${postId}/comments`,{method:'POST',body:JSON.stringify({body:text,parentId:button.dataset.replyComment})});
         const replies=comment.parentElement?.querySelector('.cc-comment-replies');replies?.insertAdjacentHTML('beforeend',commentMarkup({...created,body:text,author:me.profile,parentId:button.dataset.replyComment}));form.remove();
       }catch(error){guardedError(error,$('#cc-global-message'));}};
   } else if(button.dataset.editComment) {
     const text=window.prompt('Edit your comment',body.textContent||'')?.trim();if(!text)return;const previous=body.textContent;
     try{await optimisticChange(()=>{body.textContent=text;},()=>api('/comments/'+button.dataset.editComment,{method:'PATCH',body:JSON.stringify({body:text})}),()=>{body.textContent=previous;});}catch(error){guardedError(error,$('#cc-global-message'));}
   } else if(button.dataset.deleteComment) {
     if(!await confirmAction('delete this comment?','Your comment will be removed.','delete comment'))return;
     try{await optimisticChange(()=>{comment.hidden=true;},()=>api('/comments/'+button.dataset.deleteComment,{method:'DELETE'}),()=>{comment.hidden=false;});comment.remove();}catch(error){guardedError(error,$('#cc-global-message'));}
   }
 });
}
async function openThread(box:HTMLElement,postId:string, countButton:HTMLButtonElement) {
 box.hidden=!box.hidden;
 if(box.hidden||box.dataset.loaded==='true')return;
 try {
   const {comments}=await api<{comments:ThreadComment[]}>('/posts/'+postId+'/comments');
   box.innerHTML=`<div data-comment-list>${commentTreeMarkup(comments)}</div><form class="cc-pitch-form"><input name="body" required maxlength="1200" aria-label="Comment" placeholder="add a comment"><button class="cc-button cc-primary">reply</button></form>`;
   box.dataset.loaded='true';
   const list=box.querySelector<HTMLElement>('[data-comment-list]')!, form=box.querySelector('form')!, input=form.querySelector('input')!;
   bindThreadActions(list,postId);
   form.onsubmit=async event=>{
     event.preventDefault();const body=input.value.trim();if(!body)return;
     const item=document.createElement('div');item.innerHTML=commentMarkup({id:'',body,createdAt:new Date().toISOString(),author:me.profile});
     const previous=countButton.textContent||'', count=Number.parseInt(previous)||0;
     try {
       await optimisticChange(()=>{
         list.append(item);input.value='';countButton.textContent=`${count+1} ${count+1===1?'comment':'comments'}`;
       },async()=>{
         const {comment}=await api<{comment:{id:string;createdAt:string}}>('/posts/'+postId+'/comments',{method:'POST',body:JSON.stringify({body})});
       item.innerHTML=commentTreeMarkup([{...comment,body,author:me.profile}]);
       },()=>{item.remove();if(!input.value)input.value=body;countButton.textContent=previous;});
     } catch(error){guardedError(error,$('#cc-global-message'));}
   };
 } catch(error){box.dataset.loaded='false';guardedError(error,$('#cc-global-message'));}
}
function repostByline(post:FeedPost) {
 if(!post.repostBy)return '';
 const person=post.repostBy,href=memberProfileHref(person.username);
 return `<div class="cc-repost-byline">${href?`<a href="${esc(href)}">${esc(person.name)}</a>`:esc(person.name)} reposted${post.repostComment?`<p>${esc(post.repostComment)}</p>`:''}</div>`;
}
function pollChoices(options:string[],counts:Record<string,number>,selected:string|null) {
 return pollPercentages(options,counts).map(({option,percent})=>`<button type="button" class="cc-poll-choice" data-option="${esc(option)}" aria-pressed="${selected===option}"><span>${esc(option)}</span><strong>${percent}%</strong><progress max="100" value="${percent}" aria-label="${esc(option)}"></progress></button>`).join('');
}
function bindPolls(root:ParentNode) {
 root.querySelectorAll<HTMLElement>('[data-poll]').forEach(poll=>{
   const options=JSON.parse(poll.dataset.options||'[]') as string[];
   let counts=JSON.parse(poll.dataset.counts||'{}') as Record<string,number>,selected=poll.dataset.selected||null;
   const paint=()=>{poll.innerHTML=pollChoices(options,counts,selected);};
   poll.onclick=async event=>{
     const button=(event.target as Element).closest<HTMLButtonElement>('[data-option]');if(!button||poll.dataset.busy)return;
     const option=button.dataset.option!;if(option===selected)return;
     const oldCounts={...counts},oldSelected=selected;
     try{poll.dataset.busy='true';await optimisticChange(()=>{
       counts={...counts};if(selected)counts[selected]=Math.max(0,(counts[selected]||0)-1);counts[option]=(counts[option]||0)+1;selected=option;paint();
     },async()=>{
       const result=await api<{results:Record<string,number>;selectedOption:string}>('/posts/'+poll.dataset.poll+'/vote',{method:'POST',body:JSON.stringify({option})});
       counts=result.results;selected=result.selectedOption;paint();
     },()=>{counts=oldCounts;selected=oldSelected;paint();});}catch(error){guardedError(error,$('#cc-global-message'));}finally{delete poll.dataset.busy;}
   };
 });
}
function pollMarkup(post:FeedPost) {
 const options=post.pollOptions||[],counts=post.pollCounts||{},selected=post.selectedOption||null;
 return options.length?`<div class="cc-poll-options" data-poll="${esc(post.id)}" data-options="${esc(JSON.stringify(options))}" data-counts="${esc(JSON.stringify(counts))}" data-selected="${esc(selected||'')}">${pollChoices(options,counts,selected)}</div>`:'';
}
async function savedView() {
 const viewRoot=beginView();const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('your reading list.','saved posts.','Posts you save are collected here.')}<div id="saved-posts"></div>`;
 const root=$('#saved-posts')!;
 try{
   const {posts}=await api<{posts:FeedPost[]}>('/feed?tab=saved&page=1');
   if(!root.isConnected)return;
   root.innerHTML=posts.length?posts.map(p=>`<article class="cc-person-card cc-feed-card">${authorByline(p.author,p.createdAt)}${postMenu(p)}<p data-post-body-text>${esc(p.body)}</p><a class="cc-button" href="#post:${esc(p.id)}">open post</a></article>`).join(''):empty('no saved posts yet.','Save a post from its menu to find it here.');
 }catch(error){root.innerHTML=empty('saved posts unavailable.','Please try again.');guardedError(error,$('#cc-global-message'));}
}
function feedPostMarkup(p:FeedPost){return `<article class="cc-person-card cc-feed-card">${repostByline(p)}<div class="cc-card-top">${authorByline(p.author,p.createdAt)}${postMenu(p)}<span class="cc-role">${esc(p.kind)}</span></div><p data-post-body-text>${esc(p.body)}</p>${feedTab==='for-you'&&p.why?.length?`<small class="cc-feed-reason">why you see this · ${esc(p.why.join(", "))}</small>`:""}${postImageMarkup(p)}${pollMarkup(p)}${linkPreview(p.linkUrl)}<div class="cc-card-actions"><button class="cc-button cc-like-button" aria-label="${p.liked ? 'Unlike' : 'Like'} post" aria-pressed="${p.liked}" data-like-post="${esc(p.id)}">${iconMarkup('heart')} ${p.likeCount}</button><button class="cc-quiet-button" data-show-comments="${esc(p.id)}">${p.commentCount} ${p.commentCount === 1 ? 'comment' : 'comments'}</button><button class="cc-quiet-button" data-repost="${esc(p.id)}" data-reposted="${!!p.reposted}">${p.reposted?'undo repost':'repost'}</button></div><div data-comments-for="${esc(p.id)}" hidden></div></article>`;}
function bindFeedPosts(root:HTMLElement){
    root.querySelectorAll<HTMLButtonElement>('[data-like-post]').forEach(button=>button.onclick=async()=>{
      const liked=button.getAttribute('aria-pressed')==='true', previous=button.innerHTML, count=Number.parseInt(button.textContent||'0')||0;
      const paint=()=>{button.setAttribute('aria-pressed',String(!liked));button.setAttribute('aria-label',`${liked?'Like':'Unlike'} post`);button.innerHTML=iconMarkup('heart')+' '+Math.max(0,count+(liked?-1:1));};
      try{button.disabled=true;await optimisticChange(paint,()=>api('/posts/'+button.dataset.likePost+'/like',{method:'POST'}),()=>{button.innerHTML=previous;button.setAttribute('aria-pressed',String(liked));button.setAttribute('aria-label',`${liked?'Unlike':'Like'} post`);});}
      catch(error){guardedError(error,$('#cc-global-message'));}finally{button.disabled=false;}
    });
    bindPolls(root);
    root.querySelectorAll<HTMLButtonElement>('[data-repost]').forEach(button=>button.onclick=async()=>{
      const reposted=button.dataset.reposted==='true';
      const commentary=reposted?'':window.prompt('Add a comment to your repost (optional).','');if(commentary===null)return;
      const paint=(value:boolean)=>{button.dataset.reposted=String(value);button.textContent=value?'undo repost':'repost';};
      try{button.disabled=true;await optimisticChange(()=>paint(!reposted),()=>api('/posts/'+button.dataset.repost+'/repost',{method:reposted?'DELETE':'POST',...(reposted?{}:{body:JSON.stringify({commentary:commentary.slice(0,600)})})}),()=>paint(reposted));}
      catch(error){guardedError(error,$('#cc-global-message'));}finally{button.disabled=false;}
    });
    root.querySelectorAll<HTMLButtonElement>('[data-delete-post]').forEach(b=>b.onclick=async()=>{if(!await confirmAction('remove this post?','The post will be removed from the club feed.','remove post'))return;try{await api('/posts/'+b.dataset.deletePost,{method:'DELETE'});if(root.isConnected) await feedView();}catch(error){guardedError(error,$('#cc-global-message'));}});
    root.querySelectorAll<HTMLButtonElement>('[data-show-comments]').forEach(button=>button.onclick=()=>{const box=root.querySelector<HTMLElement>(`[data-comments-for="${CSS.escape(button.dataset.showComments!)}"]`)!;void openThread(box,button.dataset.showComments!,button);});
}
async function loadFirstRunChecklist(root:HTMLElement){
 try{
  const state=await api<{followed:boolean;introduced:boolean;joined:boolean}>('/workspace/checklist');
  if(!root.isConnected)return;
  const items=[{done:state.followed,label:'follow a member',href:'#search'},{done:state.introduced,label:'introduce yourself in your profile',href:'#profile'},{done:state.joined,label:'join a space',href:'#communities'}];
  if(items.every(item=>item.done)){root.remove();return;}
  root.innerHTML=`<section class="cc-first-run"><h2>get started</h2><p>${items.filter(item=>item.done).length} of 3 complete</p><ul>${items.map(item=>`<li>${item.done?`<span>✓ ${item.label}</span>`:`<a href="${item.href}">${item.label} →</a>`}</li>`).join('')}</ul></section>`;
 }catch{root.remove();}
}
async function feedView() {
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
  $('#cc-view')!.innerHTML=`${header('from your corner to the wider circle.','the work is better shared.','Post a build update, a small win, or the idea you cannot stop thinking about.')}<div class="cc-connection-tabs"><button data-feed-tab="latest" class="${feedTab==='latest'?'active':''}">latest</button><button data-feed-tab="for-you" class="${feedTab==='for-you'?'active':''}">for you</button><button data-feed-tab="following" class="${feedTab==='following'?'active':''}">following</button></div><form id="post-form" class="cc-window"><div class="cc-panel-body">${field('what are you making?', '<textarea name="body" required maxlength="3000" rows="4" placeholder="A project update, something you learned, or a question for the club…"></textarea>')}<div class="cc-form-columns">${field('post type','<select name="kind"><option value="update">update</option><option value="achievement">achievement</option><option value="project">project</option><option value="poll">poll</option></select>')}${field('a useful link (optional)','<input name="linkUrl" type="url" placeholder="https://…">')}</div>${field('image (optional, up to 1 MB)','<input name="image" type="file" accept="image/png,image/jpeg,image/webp,image/gif">')}${field('image description','<input name="imageAlt" maxlength="300" placeholder="Describe the image for readers">')}${field('poll choices (for a poll; separate with commas)','<input name="pollOptions" maxlength="480" placeholder="Choice one, Choice two">')}<button class="cc-button cc-primary" type="submit">share with the club</button><div class="cc-message" role="status"></div></div></form><div id="feed-posts">${loading}</div><button id="feed-more" class="cc-button" type="button" hidden>load older posts</button>`;
  viewRoot.querySelectorAll<HTMLButtonElement>('[data-feed-tab]').forEach(b=>b.onclick=()=>{feedTab=b.dataset.feedTab as 'latest'|'for-you'|'following';void feedView();});
  const checklist=document.createElement('div');$('#cc-view')!.querySelector('.cc-page-heading')?.after(checklist);void loadFirstRunChecklist(checklist);
  preparePostComposer($<HTMLFormElement>('#post-form')!);
  const form=$<HTMLFormElement>('#post-form')!; form.onsubmit=async e=>{e.preventDefault();if(!form.reportValidity())return;const d=new FormData(form);const kind=String(d.get('kind'));const pollOptions=String(d.get('pollOptions')).split(',').map(x=>x.trim()).filter(Boolean);if(kind==='poll'&&pollOptions.length<2){message($('.cc-message',form),'Add at least two poll choices, separated by commas.',true);return;}const button=$<HTMLButtonElement>('[type=submit]',form)!;await busy(button,async()=>{try{const imageData=await readPostImage(d.get('image'));await api('/posts',{method:'POST',body:JSON.stringify({body:String(d.get('body')).trim(),kind,...(imageData?{imageData,imageAlt:String(d.get('imageAlt')).trim()}:{}),linkUrl:String(d.get('linkUrl')).trim()||null,...(kind==='poll'?{pollOptions}:{})})});form.reset();if(viewRoot.isConnected) await feedView();message($('#cc-global-message'),'Your post is up.');}catch(error){guardedError(error,$('.cc-message',form));}},'Sharing…');};
  try {const data=await api<{posts:FeedPost[];hasMore:boolean}>('/feed?tab='+feedTab+'&page=1');const root=$('#feed-posts')!;root.innerHTML=data.posts.length?data.posts.map(feedPostMarkup).join(''):empty('your feed is still waking up.','Share your first update or find your people to bring the circle together.','✳');
    if(feedTab==='latest'||feedTab==='for-you'){
      const [suggested,calls]=await Promise.all([
        api<{people:Person[]}>('/people?page=1').catch(()=>({people:[]})),
        api<{requests:{id:string;title:string;idea:string;skillsNeeded:string[];openSpots:number;hoursPerWeek:number;deadline?:string|null;teamId?:string|null;isMine:boolean}[]}>('/collaboration').catch(()=>({requests:[]})),
      ]);
      const people=suggested.people.slice(0,3), openCalls=calls.requests.filter(call=>!call.isMine).slice(0,2);
      const widgets=[people.length?`<section class="cc-feed-people-widget"><div class="cc-feed-widget-heading"><div><span>PEOPLE YOU MIGHT CLICK WITH</span><h2>good teammates, one hello away.</h2></div><a href="#search">search people ${iconMarkup('arrow')}</a></div><div class="cc-feed-suggestion-list">${people.map(person=>followSuggestionCard(person)).join('')}</div></section>`:'',openCalls.length?`<section class="cc-feed-calls-widget"><div class="cc-feed-widget-heading"><div><span>OPEN TEAMMATE CALLS</span><h2>build something together.</h2></div><a href="#collaborate">see all ${iconMarkup('arrow')}</a></div>${openCalls.map(call=>teamCallWidget(call)).join('')}</section>`:''].join('');
      if(widgets){const midpoint=Math.min(Math.max(0,Math.floor(root.children.length/2)),Math.max(0,root.children.length-1));const anchor=root.children.item(midpoint);if(anchor)anchor.insertAdjacentHTML('beforebegin',widgets);else root.insertAdjacentHTML('beforeend',widgets);bindFollowButtons(root);bindTeamCallWidgets(root);}
    }
    bindFeedPosts(root);
    const more=$<HTMLButtonElement>('#feed-more')!;
    let page=1; more.hidden=!data.hasMore;
    more.onclick=async()=>{more.disabled=true;try{const next=await api<{posts:FeedPost[];hasMore:boolean}>('/feed?tab='+feedTab+'&page='+(page+1));if(!viewRoot.isConnected)return;root.insertAdjacentHTML('beforeend',next.posts.map(feedPostMarkup).join(''));page++;more.hidden=!next.hasMore;bindFeedPosts(root);}catch(error){guardedError(error,$('#cc-global-message'));}finally{more.disabled=false;}};

  }catch(error){$('#feed-posts')!.innerHTML=empty('the feed could not load.','Refresh and try again.','☁');guardedError(error,$('#cc-global-message'));}
}
let feedTab:'latest'|'for-you'|'following'='latest';
async function projectsView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('a collection of things you made.','your portfolio, in progress.','Add projects and the kinds of roles you played.')}<a class="cc-button" href="#profile">back to my profile</a><form id="project-form" class="cc-window"><div class="cc-panel-body"><h2>add a project</h2>${field('title','<input name="title" required maxlength="120" placeholder="a name people remember">')}${field('tagline','<input name="tagline" maxlength="180" placeholder="one line about the idea">')}${field('description','<textarea name="description" maxlength="5000" rows="3"></textarea>')}${field('skills and tools','<input name="tags" maxlength="400" placeholder="React, Figma, research">')}<div class="cc-form-columns">${field('live project','<input name="liveUrl" type="url" placeholder="https://…">')}${field('GitHub','<input name="githubUrl" type="url" placeholder="https://github.com/…">')}</div>${field('your role','<input name="role" maxlength="80" placeholder="design, frontend, research">')}${field('who can see this','<select name="visibility"><option value="members">verified members</option><option value="public">public profile visitors</option><option value="private">only me and accepted collaborators</option></select>')}<button class="cc-button cc-primary" type="submit">add project</button><div class="cc-message"></div></div></form><form id="github-import" class="cc-window"><div class="cc-panel-body"><h2>start from a public GitHub repo</h2>${field('repository URL','<input name="url" type="url" required placeholder="https://github.com/you/project">')}<button class="cc-button" type="submit">import repo details into the form</button><div class="cc-message"></div></div></form><div id="project-list">${loading}</div>`;
 collapseWorkspaceForm($<HTMLFormElement>('#project-form'),'add a project',$('#project-list'));
 collapseWorkspaceForm($<HTMLFormElement>('#github-import'),'import a GitHub project',$('#project-form')?.parentElement);
 const f=$<HTMLFormElement>('#project-form')!;f.onsubmit=async e=>{e.preventDefault();const d=new FormData(f);try{await api('/projects',{method:'POST',body:JSON.stringify({title:d.get('title'),tagline:d.get('tagline'),description:d.get('description'),tags:String(d.get('tags')).split(',').map(x=>x.trim()).filter(Boolean),liveUrl:String(d.get('liveUrl')).trim()||null,githubUrl:String(d.get('githubUrl')).trim()||null,role:d.get('role'),visibility:d.get('visibility')})});if(viewRoot.isConnected) await projectsView();message($('#cc-global-message'),'Project added.');}catch(error){guardedError(error,$('.cc-message',f));}};
 const importForm=$<HTMLFormElement>('#github-import')!;importForm.onsubmit=async e=>{e.preventDefault();try{const {project}=await api<{project:{title:string;description:string;githubUrl:string;tags:string[]}}>('/projects/import-github',{method:'POST',body:JSON.stringify({url:new FormData(importForm).get('url')})});for(const key of ['title','description','githubUrl','tags'] as const){const input=$<HTMLInputElement|HTMLTextAreaElement>(`[name=${key}]`,f);if(input)input.value=key==='tags'?project.tags.join(', '):project[key];}message($('.cc-message',importForm),'Public repository details added to the project form. Review and save when ready.');}catch(error){guardedError(error,$('.cc-message',importForm));}};
 try{const {projects}=await api<{projects:Record<string,unknown>[]}>("/projects");$('#project-list')!.innerHTML=projects.length?projects.map(p=>`<article class="cc-person-card"><h2>${esc(p.title)}</h2><p>${esc(p.tagline)}</p><p>${esc(p.description)}</p><div class="cc-tags">${((p.tags as string[])||[]).map(t=>`<span>${esc(t)}</span>`).join('')}</div><div class="cc-card-actions">${p.live_url?`<a class="cc-button" target="_blank" rel="noopener" href="${esc(p.live_url)}">view project</a>`:''}${p.github_url?`<a class="cc-button" target="_blank" rel="noopener" href="${esc(p.github_url)}">GitHub</a>`:''}${p.owner_id===me.user.id?`<button class="cc-quiet-button" data-remove-project="${esc(p.id)}">remove</button><button class="cc-button" data-invite-project="${esc(p.id)}">invite a collaborator</button>`:''}</div><div data-project-invite-for="${esc(p.id)}"></div></article>`).join(''):empty('your portfolio starts with one project.','Add something you built, designed, organized, or helped bring to life.','✎');viewRoot.querySelectorAll<HTMLButtonElement>('[data-remove-project]').forEach(b=>b.onclick=async()=>{try{await api('/projects/'+b.dataset.removeProject,{method:'DELETE'});if(viewRoot.isConnected) await projectsView();}catch(error){guardedError(error,$('#cc-global-message'));}});viewRoot.querySelectorAll<HTMLButtonElement>('[data-invite-project]').forEach(button=>button.onclick=async()=>{const box=viewRoot.querySelector<HTMLElement>(`[data-project-invite-for="${CSS.escape(button.dataset.inviteProject!)}"]`)!;try{const {people}=await api<{people:Person[]}>('/people?page=1');box.innerHTML=people.length?`<label class="cc-field"><span>invite</span><select>${people.map(person=>`<option value="${esc(person.id)}">${esc(person.name)} · ${esc(person.institutionName)}</option>`).join('')}</select></label><button class="cc-button cc-primary" data-send-project-invite="${esc(button.dataset.inviteProject)}">send invitation</button>`:empty('no one to invite yet.','Find and connect with more members first.','☻');box.querySelector<HTMLButtonElement>('[data-send-project-invite]')?.addEventListener('click',async()=>{const userId=$<HTMLSelectElement>('select',box)?.value;if(!userId)return;try{await api(`/projects/${button.dataset.inviteProject}/collaborators`,{method:'POST',body:JSON.stringify({userId})});message($('#cc-global-message'),'Collaborator invitation sent.');box.textContent='Invitation sent. It will appear on their profile after they accept.';}catch(error){guardedError(error,$('#cc-global-message'));}});}catch(error){guardedError(error,$('#cc-global-message'));}});}catch(error){guardedError(error,$('#cc-global-message'));}
}
async function experienceView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('the path you’ve taken.', 'experience & education.', 'Give people more context about how you learned, helped, and made things happen.')}<a class="cc-button" href="#profile">back to my profile</a><form id="experience-form" class="cc-window"><div class="cc-panel-body">${field('kind','<select name="kind"><option value="education">education</option><option value="work">work</option><option value="volunteering">volunteering</option><option value="achievement">achievement</option><option value="certificate">certificate</option></select>')}${field('title','<input name="title" required minlength="2" maxlength="140" placeholder="degree, role, award, or certificate">')}${field('school or organization','<input name="organization" maxlength="160">')}${field('details','<textarea name="description" maxlength="1600" rows="3"></textarea>')}<div class="cc-form-columns">${field('started on','<input name="startedOn" type="date">')}${field('ended on','<input name="endedOn" type="date">')}</div>${field('credential link (optional)','<input name="credentialUrl" type="url" placeholder="https://…">')}<button class="cc-button cc-primary">add to my profile</button><div class="cc-message"></div></div></form><div id="experience-list">${loading}</div>`;
 const form=$<HTMLFormElement>('#experience-form')!;form.onsubmit=async event=>{event.preventDefault();const data=new FormData(form);try{await api('/experiences',{method:'POST',body:JSON.stringify({kind:data.get('kind'),title:data.get('title'),organization:data.get('organization'),description:data.get('description'),startedOn:data.get('startedOn')||null,endedOn:data.get('endedOn')||null,credentialUrl:String(data.get('credentialUrl')).trim()||null})});if(viewRoot.isConnected) await experienceView();message($('#cc-global-message'),'Added to your experience.');}catch(error){guardedError(error,$('.cc-message',form));}};
 try{const {experiences}=await api<{experiences:Record<string,unknown>[]}>(`/experiences`);$('#experience-list')!.innerHTML=experiences.length?experiences.map(item=>`<article class="cc-person-card"><span class="cc-role">${esc(item.kind)}</span><h2>${esc(item.title)}</h2><p>${esc(item.organization||'')}</p><p>${esc(item.description||'')}</p>${item.credential_url?`<a class="cc-button" href="${esc(item.credential_url)}" target="_blank" rel="noopener noreferrer">view credential</a>`:''}<button class="cc-quiet-button" data-remove-experience="${esc(item.id)}">remove</button></article>`).join(''):empty('the story is yours to write.','Add school, work, volunteering, achievements, or certificates.','✎');viewRoot.querySelectorAll<HTMLButtonElement>('[data-remove-experience]').forEach(button=>button.onclick=async()=>{try{await api('/experiences/'+button.dataset.removeExperience,{method:'DELETE'});if(viewRoot.isConnected) await experienceView();}catch(error){guardedError(error,$('#cc-global-message'));}});}catch(error){guardedError(error,$('#cc-global-message'));}
}
async function collaborateView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('find the missing piece of your team.','ideas looking for people.','Pitch in on a project, a hackathon team, or a new company.')}<form id="request-form" class="cc-window"><div class="cc-panel-body"><h2>post an invitation</h2>${field('type','<select name="kind"><option value="project">project</option><option value="hackathon">hackathon team</option><option value="cofounder">cofounder</option></select>')}${field('title','<input name="title" required minlength="4" maxlength="140" placeholder="the idea in a few words">')}${field('idea','<textarea name="idea" required minlength="10" maxlength="3000" rows="4" placeholder="What are you trying to make, and why?"></textarea>')}${field('skills or roles needed','<input name="skillsNeeded" maxlength="400" placeholder="Design, marketing, mobile development">')}<div class="cc-form-columns">${field('open spots','<input name="openSpots" type="number" min="1" max="50" value="1">')}${field('hours per week','<input name="hoursPerWeek" type="number" min="0" max="60" value="5">')}${field('deadline (optional)','<input name="deadline" type="date">')}</div><button class="cc-button cc-primary" type="submit">post invitation</button><div class="cc-message"></div></div></form><div id="request-list">${loading}</div>`;
 collapseWorkspaceForm($<HTMLFormElement>('#request-form'),'post an invitation',$('#request-list'));
 const f=$<HTMLFormElement>('#request-form')!;f.onsubmit=async e=>{e.preventDefault();const d=new FormData(f);try{await api('/collaboration',{method:'POST',body:JSON.stringify({kind:d.get('kind'),title:d.get('title'),idea:d.get('idea'),skillsNeeded:String(d.get('skillsNeeded')).split(',').map(x=>x.trim()).filter(Boolean),openSpots:Number(d.get('openSpots')),hoursPerWeek:Number(d.get('hoursPerWeek')),deadline:d.get('deadline')||null})});if(viewRoot.isConnected) await collaborateView();message($('#cc-global-message'),'Your invitation is live.');}catch(error){guardedError(error,$('.cc-message',f));}};
 try{const {requests}=await api<{requests:Record<string,unknown>[]}>("/collaboration");$('#request-list')!.innerHTML=requests.length?requests.map(r=>`<article class="cc-person-card" id="request-${esc(r.id)}"><span class="cc-role">${esc(r.kind)}</span><h2>${esc(r.title)}</h2><p>${esc(r.idea)}</p><p>Looking for ${((r.skillsNeeded as string[])||[]).map(esc).join(', ')||'teammates'} · ${esc(r.openSpots)} spot(s) · ${esc(r.hoursPerWeek)} hrs/week</p><small>from ${esc((r.owner as Record<string,unknown>|null)?.name||'a club member')}</small>${r.isMine?`<p>your request · pitches stay visible only to you and each applicant.</p><button class="cc-button" data-show-pitches="${esc(r.id)}">review pitches</button><div data-pitches-for="${esc(r.id)}"></div>`:`<form class="cc-pitch-form" data-pitch="${esc(r.id)}"><input aria-label="Your pitch" name="pitch" required maxlength="200" placeholder="one line about how you can help"><button class="cc-button cc-primary" type="submit">send pitch</button></form>`}</article>`).join(''):empty('no open invitations yet.','','');viewRoot.querySelectorAll<HTMLFormElement>('[data-pitch]').forEach(f=>f.onsubmit=async e=>{e.preventDefault();try{await api(`/collaboration/${f.dataset.pitch}/pitches`,{method:'POST',body:JSON.stringify({pitch:new FormData(f).get('pitch')})});message($('#cc-global-message'),'Pitch sent privately to the project owner.');f.reset();}catch(error){guardedError(error,$('#cc-global-message'));}});viewRoot.querySelectorAll<HTMLButtonElement>('[data-show-pitches]').forEach(button=>button.onclick=async()=>{const list=viewRoot.querySelector<HTMLElement>(`[data-pitches-for="${CSS.escape(button.dataset.showPitches!)}"]`)!;try{const {pitches}=await api<{pitches:{id:string;pitch:string;status:string;applicant:{name:string;headline:string;institution_name:string}|null}[]}>(`/collaboration/${button.dataset.showPitches}/pitches`);list.innerHTML=pitches.length?pitches.map(p=>`<article class="cc-window"><div class="cc-panel-body"><span class="cc-role">${esc(p.status)}</span><h3>${esc(p.applicant?.name||'applicant')}</h3><p>${esc(p.applicant?.headline||p.applicant?.institution_name||'')}</p><p>${esc(p.pitch)}</p>${p.status==='pending'?`<div class="cc-card-actions"><button class="cc-button" data-pitch-action="${esc(p.id)}" data-action="shortlist">shortlist</button><button class="cc-button cc-primary" data-pitch-action="${esc(p.id)}" data-action="accept">accept</button><button class="cc-quiet-button" data-pitch-action="${esc(p.id)}" data-action="decline">decline</button></div>`:''}</div></article>`).join(''):empty('no pitches yet.','Applications will be private here.','✉');list.querySelectorAll<HTMLButtonElement>('[data-pitch-action]').forEach(action=>action.onclick=async()=>{try{await api('/pitches/'+action.dataset.pitchAction,{method:'PATCH',body:JSON.stringify({action:action.dataset.action})});button.click();}catch(error){guardedError(error,$('#cc-global-message'));}});}catch(error){guardedError(error,$('#cc-global-message'));}});}catch(error){guardedError(error,$('#cc-global-message'));}
}
async function spaceView(id:string){
 const viewRoot=beginView();const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`<a class="cc-button" href="#communities">back to spaces</a><div id="space-content" aria-live="polite">${loading}</div>`;
 const root=$('#space-content')!;
 try{
  const {communities}=await api<{communities:{id:string;name:string;description:string;domainTag:string;joined:boolean}[]}>('/communities');
  const space=communities.find(g=>g.id===id);if(!space){root.textContent='This space could not be found.';return;}
  const [postData,memberData]=space.joined?await Promise.all([api<{posts:{id:string;author_id:string;body:string;created_at:string;resource_url?:string;pinned?:boolean}[]}>(`/communities/${id}/posts`),api<{members:Profile[]}>(`/communities/${id}/members`)]):[{posts:[]},{members:[]}];
  if(!viewRoot.isConnected)return;
  const people=new Map(memberData.members.map(p=>[p.id,p]));
  const posts=postData.posts;
  root.innerHTML=`${header(space.domainTag,esc(space.name),esc(space.description))}<button type="button" class="cc-button cc-primary" id="space-join">${space.joined?'leave space':'join space'}</button>${space.joined?`<nav class="cc-connection-tabs" aria-label="Space sections"><a href="#space:${esc(id)}" data-space-tab="posts" class="active">posts</a><a href="#space:${esc(id)}" data-space-tab="members">members</a><a href="#space:${esc(id)}" data-space-tab="resources">pinned resources</a></nav><section data-space-panel="posts"><form id="space-post-form" class="cc-window"><div class="cc-panel-body">${field('share with the space','<textarea name="body" required maxlength="3000" rows="3"></textarea>')}${field('resource link (optional)','<input name="resourceUrl" type="url" placeholder="https://…">')}<label><input type="checkbox" name="pinned"> pin this resource</label><button class="cc-button cc-primary" type="submit">post to space</button><div class="cc-message" role="status"></div></div></form>${posts.map(p=>`<article class="cc-person-card">${authorByline(people.get(p.author_id)||null,p.created_at)}<p>${esc(p.body)}</p>${p.resource_url?`<a href="${esc(p.resource_url)}" target="_blank" rel="noopener noreferrer">open resource</a>`:''}</article>`).join('')||empty('no posts yet.','Start a conversation in this space.')}</section><section data-space-panel="members" hidden>${memberData.members.map(p=>followSuggestionCard(p,true)).join('')||empty('no members yet.','Members will appear here.')}</section><section data-space-panel="resources" hidden>${posts.filter(p=>p.pinned&&p.resource_url).map(p=>`<article class="cc-person-card"><p>${esc(p.body)}</p><a href="${esc(p.resource_url)}" target="_blank" rel="noopener noreferrer">open resource</a></article>`).join('')||empty('no pinned resources yet.','Pinned links will appear here.')}</section>`:'<p>Join this space to see its posts and members.</p>'}`;
  const join=$<HTMLButtonElement>('#space-join')!;join.onclick=async()=>{join.disabled=true;try{await api(`/communities/${id}/join`,{method:space.joined?'DELETE':'POST'});if(viewRoot.isConnected)await spaceView(id);}catch(error){guardedError(error,$('#cc-global-message'));}finally{join.disabled=false;}};
  root.querySelectorAll<HTMLAnchorElement>('[data-space-tab]').forEach(tab=>tab.onclick=e=>{e.preventDefault();root.querySelectorAll<HTMLElement>('[data-space-panel]').forEach(panel=>panel.hidden=panel.dataset.spacePanel!==tab.dataset.spaceTab);root.querySelectorAll('[data-space-tab]').forEach(t=>t.classList.toggle('active',t===tab));});
  const form=$<HTMLFormElement>('#space-post-form');if(form)form.onsubmit=async e=>{e.preventDefault();const data=new FormData(form);try{await api(`/communities/${id}/posts`,{method:'POST',body:JSON.stringify({body:data.get('body'),resourceUrl:String(data.get('resourceUrl')||'').trim()||undefined,pinned:data.has('pinned')})});if(viewRoot.isConnected)await spaceView(id);}catch(error){guardedError(error,$('.cc-message',form));}};
 }catch(error){root.textContent='This space could not be loaded. Please try again.';guardedError(error,$('#cc-global-message'));}
}
async function communitiesView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('find your people by the things you love.','spaces.','Join a space to share resources, ask questions, and find collaborators.')}<div id="community-list">${loading}</div>`;
 try{const {communities}=await api<{communities:{id:string;name:string;description:string;domainTag:string;joined:boolean}[]}>('/communities');$('#community-list')!.innerHTML=communities.map(g=>`<article class="cc-person-card"><span class="cc-role">${esc(g.domainTag)}</span><h2><a href="#space:${esc(g.id)}">${esc(g.name)}</a></h2><p>${esc(g.description)}</p><button class="cc-button ${g.joined?'':'cc-primary'}" data-community="${esc(g.id)}" data-joined="${g.joined}">${g.joined?'leave space':'join space'}</button></article>`).join('')||empty('spaces are getting ready.','Check back soon for your first community.','◉');viewRoot.querySelectorAll<HTMLButtonElement>('[data-community]').forEach(button=>button.onclick=async()=>{
 const joined=button.dataset.joined==='true';
 const paint=(value:boolean)=>{button.dataset.joined=String(value);button.textContent=value?'leave space':'join space';button.classList.toggle('cc-primary',!value);};
 try{button.disabled=true;await optimisticChange(()=>paint(!joined),()=>api('/communities/'+button.dataset.community+'/join',{method:joined?'DELETE':'POST'}),()=>paint(joined));}
 catch(error){guardedError(error,$('#cc-global-message'));}finally{button.disabled=false;}
 });}catch(error){guardedError(error,$('#cc-global-message'));}
}
async function discoverView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 const root=$('#cc-view')!;
 root.innerHTML=`${header('good things start with a little curiosity.','discover.','Find a project to join, a new space to learn in, or someone whose skills complement yours.')}<div class="cc-discover-actions"><a class="cc-button" href="#search">${iconMarkup('search')} search people & ideas</a><a class="cc-button cc-primary" href="#collaborate">${iconMarkup('plus')} share a project idea</a></div><section class="cc-search-result-section"><div class="cc-discover-heading"><div><span class="cc-kicker">MEET YOUR NEXT COLLABORATOR</span><h2>people you might click with</h2></div><a href="#search">search by username ${iconMarkup('arrow')}</a></div><div id="discover-people">${loading}</div></section><section class="cc-search-result-section"><div class="cc-discover-heading"><div><span class="cc-kicker">OPEN TEAMMATE CALLS</span><h2>ideas looking for their people</h2></div><a href="#collaborate">explore projects ${iconMarkup('arrow')}</a></div><div id="discover-calls">${loading}</div></section><section class="cc-search-result-section"><div class="cc-discover-heading"><div><span class="cc-kicker">LEARN TOGETHER</span><h2>spaces worth a visit</h2></div><a href="#communities">all spaces ${iconMarkup('arrow')}</a></div><div id="discover-spaces">${loading}</div></section>`;
 const [peopleResult,callsResult,spacesResult]=await Promise.allSettled([
  api<{people:Person[]}>('/people?page=1'),
  api<{requests:TeammateCall[]}>('/collaboration'),
  api<{communities:{id:string;name:string;description:string;domainTag:string;joined:boolean}[]}>('/communities')
 ]);
 const peopleRoot=$('#discover-people',root)!;
 if(peopleResult.status==='fulfilled'){
  const people=peopleResult.value.people.filter(person=>person.id!==me.user.id).slice(0,4);
  peopleRoot.innerHTML=people.length?`<div class="cc-search-member-results">${people.map(person=>followSuggestionCard(person)).join('')}</div>`:empty('Your next teammate is still joining.','Search a name, username, or skill to find someone specific.','✳');
  bindFollowButtons(peopleRoot);
 }else peopleRoot.innerHTML=empty('People are taking a moment to load.','Try again in a little while.','☁');
 const callsRoot=$('#discover-calls',root)!;
 if(callsResult.status==='fulfilled'){
  const calls=callsResult.value.requests.filter(call=>!call.isMine).slice(0,3);
  callsRoot.innerHTML=calls.length?calls.map(call=>teamCallWidget(call)).join(''):empty('No open teammate calls yet.','Share your idea and invite people with the skills you need.','✳');
  bindTeamCallWidgets(callsRoot);
 }else callsRoot.innerHTML=empty('Project calls are taking a moment to load.','Try again in a little while.','☁');
 const spacesRoot=$('#discover-spaces',root)!;
 if(spacesResult.status==='fulfilled'){
  const spaces=spacesResult.value.communities.slice(0,3);
  spacesRoot.innerHTML=spaces.length?`<div class="cc-discover-space-grid">${spaces.map(space=>`<article class="cc-person-card"><span class="cc-role">${esc(space.domainTag)}</span><h3><a href="#space:${esc(space.id)}">${esc(space.name)}</a></h3><p>${esc(space.description)}</p><button class="cc-button ${space.joined?'':'cc-primary'}" data-discover-community="${esc(space.id)}" data-joined="${space.joined}">${space.joined?'leave space':'join space'}</button></article>`).join('')}</div>`:empty('New spaces are on the way.','Check back soon for a space around something you love.','◉');
  spacesRoot.querySelectorAll<HTMLButtonElement>('[data-discover-community]').forEach(button=>button.onclick=async()=>{try{const joined=button.dataset.joined==='true';await api(`/communities/${button.dataset.discoverCommunity}/join`,{method:joined?'DELETE':'POST'});if(viewRoot.isConnected) await discoverView();}catch(error){guardedError(error,$('#cc-global-message'));}});
 }else spacesRoot.innerHTML=empty('Spaces are taking a moment to load.','Try again in a little while.','☁');
}
async function teamsView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('the work is a team sport.', 'your team rooms.', 'Keep next steps close to the people building beside you. Team chat is available in Messages.')}<p><a class="cc-button" href="#messages">open team conversations</a></p><div id="team-list">${loading}</div>`;
 try{const {teams}=await api<{teams:{id:string;name:string;role:string;tasks:{id:string;title:string;done:boolean}[]}[]}>('/teams');const root=$('#team-list')!;root.innerHTML=teams.length?teams.map(team=>`<section class="cc-window" id="team-${esc(team.id)}"><div class="cc-panel-body"><span class="cc-role">${esc(team.role)}</span><h2>${esc(team.name)}</h2><form data-task-form="${esc(team.id)}" class="cc-card-actions"><label class="cc-field"><span>add a task</span><input name="title" required minlength="2" maxlength="180" placeholder="first small next step"></label><button class="cc-button">add task</button></form><ul class="cc-team-tasks">${team.tasks.map(task=>`<li><label><input type="checkbox" data-task-done="${esc(task.id)}" ${task.done?'checked':''}> ${esc(task.title)}</label></li>`).join('')||'<li>No tasks yet. Add the first one above.</li>'}</ul></div></section>`).join(''):empty('your next team starts with a yes.','When a project owner accepts your pitch, the team room appears here.','▦');root.querySelectorAll<HTMLFormElement>('[data-task-form]').forEach(form=>form.onsubmit=async e=>{e.preventDefault();try{await api(`/teams/${form.dataset.taskForm}/tasks`,{method:'POST',body:JSON.stringify({title:new FormData(form).get('title')})});if(viewRoot.isConnected) await teamsView();}catch(error){guardedError(error,$('#cc-global-message'));}});root.querySelectorAll<HTMLInputElement>('[data-task-done]').forEach(input=>input.onchange=async()=>{try{await api('/tasks/'+input.dataset.taskDone,{method:'PATCH',body:JSON.stringify({done:input.checked})});}catch(error){input.checked=!input.checked;guardedError(error,$('#cc-global-message'));}});}catch(error){$('#team-list')!.innerHTML=empty('team rooms are taking a breather.','Try reloading the page.','☁');guardedError(error,$('#cc-global-message'));}
}
async function searchView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 const initial=globalSearchTerm;globalSearchTerm='';
 const categories = [['people','people'],['communities','spaces'],['projects','projects'],['posts','posts'],['requests','team calls'],['events','events']] as const;
 type Category = typeof categories[number][0];
 type Results = {people:Person[];projects:Record<string,unknown>[];posts:Record<string,unknown>[];requests:Record<string,unknown>[];events:Record<string,unknown>[];communities:Record<string,unknown>[]};
 let category:Category=categories.find(([key])=>key===globalSearchCategory)?.[0]||'people', results:Results|null=null, query='';
 $('#cc-view')!.innerHTML=`${header('find your people and projects.','search.','Search members, spaces, projects, posts, team calls, and events.')}<section class="cc-search-results"><nav class="cc-search-filters" aria-label="Search categories">${categories.map(([key,label])=>`<button type="button" data-search-category="${key}" aria-pressed="${key===category}">${label}</button>`).join('')}</nav><div id="global-search-results" aria-live="polite"></div></section>`;
 const root=$('#global-search-results')!, filters=$('.cc-search-filters')!;
 const render=()=>{
   filters.querySelectorAll<HTMLButtonElement>('button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.searchCategory===category)));
   if(!results||!query){root.innerHTML='';return;}
   const label=categories.find(([key])=>key===category)![1];
   const items=results[category];
   if(!items.length){root.innerHTML=`<p class="cc-search-empty">No ${label.toLowerCase()} found for <strong>${esc(query)}</strong>. Try another search or choose a different filter.</p>`;return;}
   if(category==='people'){root.innerHTML=`<div class="cc-search-member-results">${results.people.map(person=>followSuggestionCard(person)).join('')}</div>`;bindFollowButtons(root);return;}
   root.innerHTML=`<div class="cc-search-list">${(items as Record<string,unknown>[]).map((item,index)=>{const detail=searchResultDetails(category,item);return `<article class="cc-search-item"><button class="cc-search-result-link" type="button" data-result-index="${index}">${esc(detail.title)}</button>${detail.description? `<p>${esc(detail.description)}</p>`:''}</article>`;}).join('')}</div>`;
   root.querySelectorAll<HTMLButtonElement>('[data-result-index]').forEach(button=>button.onclick=()=>{
     const detail=searchResultDetails(category,(items as Record<string,unknown>[])[Number(button.dataset.resultIndex)]);
     const dialog=document.createElement('dialog');
     dialog.className='cc-result-dialog';
     dialog.innerHTML=`<h2>${esc(detail.title)}</h2><p>${esc(detail.description||'No additional details yet.')}</p><div class="cc-card-actions"><a class="cc-button cc-primary" href="${detail.destination}">open ${esc(label)}</a><button type="button" class="cc-quiet-button">close</button></div>`;
     dialog.querySelector('button')!.onclick=()=>dialog.close();
     dialog.querySelector('a')!.addEventListener('click',()=>dialog.close());
     dialog.addEventListener('close',()=>dialog.remove(),{once:true});
     viewRoot.append(dialog);dialog.showModal();
   });
 };
 filters.querySelectorAll<HTMLButtonElement>('button').forEach(button=>button.onclick=()=>{category=button.dataset.searchCategory as Category;globalSearchCategory=category;render();});
 const searchInput=$<HTMLInputElement>('#cc-workspace-search input')!; if(initial)searchInput.value=initial;
 if(initial.length<2)return;
 query=initial;
 try{const data=await api<Results>(`/search?q=${encodeURIComponent(initial)}`);if(!root.isConnected)return;results=data;render();}catch(error){if(!root.isConnected)return;root.innerHTML='<p class="cc-search-empty">Search could not load. Please try again.</p>';guardedError(error,$('#cc-global-message'));}
}
async function mentorshipView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('share a little of what you know.', 'mentorship.', 'Offer a short slot or ask someone experienced for guidance.')}<form id="mentor-slot-form" class="cc-window"><div class="cc-panel-body"><h2>offer a time slot</h2>${field('when','<input name="startsAt" type="datetime-local" required>')}${field('minutes','<input name="minutes" type="number" min="15" max="120" step="15" value="30" required>')}${field('topic','<input name="topic" maxlength="180" placeholder="portfolio reviews, getting started with cloud…">')}<button class="cc-button cc-primary">offer this slot</button><div class="cc-message"></div></div></form><div id="mentorship-slots">${loading}</div>`;
 const form=$<HTMLFormElement>('#mentor-slot-form')!;form.onsubmit=async event=>{event.preventDefault();const data=new FormData(form);try{await api('/mentorship/slots',{method:'POST',body:JSON.stringify({startsAt:new Date(String(data.get('startsAt'))).toISOString(),minutes:Number(data.get('minutes')),topic:data.get('topic')})});if(viewRoot.isConnected) await mentorshipView();message($('#cc-global-message'),'Your time slot is listed.');}catch(error){guardedError(error,$('.cc-message',form));}};
 try{const {slots}=await api<{slots:{id:string;starts_at:string;minutes:number;topic:string;mentor:{name:string;headline:string;institution_name:string}|null}[]}>('/mentorship');$('#mentorship-slots')!.innerHTML=slots.length?slots.map(slot=>`<article class="cc-person-card"><span class="cc-role">${new Date(slot.starts_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · ${esc(slot.minutes)} min</span><h2>${esc(slot.topic||'open conversation')}</h2><p>${esc(slot.mentor?.name||'club mentor')} · ${esc(slot.mentor?.headline||slot.mentor?.institution_name||'')}</p><button class="cc-button cc-primary" data-book-slot="${esc(slot.id)}">request this slot</button></article>`).join(''):empty('no open slots just yet.','Come back soon, or offer a time for someone else.','◷');viewRoot.querySelectorAll<HTMLButtonElement>('[data-book-slot]').forEach(button=>button.onclick=async()=>{try{await api('/mentorship/'+button.dataset.bookSlot+'/book',{method:'POST',body:JSON.stringify({note:''})});if(viewRoot.isConnected) await mentorshipView();message($('#cc-global-message'),'Booking request sent.');}catch(error){guardedError(error,$('#cc-global-message'));}});}catch(error){$('#mentorship-slots')!.innerHTML=empty('mentorship is unavailable right now.','Try again after the connection settles.','☁');guardedError(error,$('#cc-global-message'));}
}
async function eventsView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('put the next good thing on your calendar.','meet, make, and learn.','Find workshops, hackathons, talks, and community meetups.')}<div id="organizer-tools">${loading}</div><div id="event-list">${loading}</div>`;
 $('#event-list')?.after($('#organizer-tools')!);
 void organizerToolsView();
 try{const {events}=await api<{events:Record<string,unknown>[]}>("/events");$('#event-list')!.innerHTML=events.length?events.map(e=>`<article class="cc-person-card"><span class="cc-role">${e.sponsored?'Sponsored · ':''}${esc(e.event_type)}</span><h2>${esc(e.title)}</h2><p>${esc(e.description)}</p><p>${new Date(String(e.starts_at)).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · ${esc(e.venue||e.city||'online')}</p>${e.prize?`<p>Prize: ${esc(e.prize)}</p>`:''}<div class="cc-card-actions"><button class="cc-button" data-save-event="${esc(e.id)}">${e.saved?'saved':'save event'}</button><button class="cc-button cc-primary" data-event-click="${esc(e.id)}">event details / sign up ${iconMarkup('arrow')}</button></div></article>`).join(''):empty('the calendar is open.','Approved organizers will add gatherings with people from other campuses here.','◷');viewRoot.querySelectorAll<HTMLButtonElement>('[data-save-event]').forEach(b=>b.onclick=async()=>{try{await api('/events/'+b.dataset.saveEvent+'/save',{method:'POST'});if(viewRoot.isConnected) await eventsView();}catch(error){guardedError(error,$('#cc-global-message'));}});viewRoot.querySelectorAll<HTMLButtonElement>('[data-event-click]').forEach(b=>b.onclick=async()=>{try{const {url}=await api<{url:string}>('/events/'+b.dataset.eventClick+'/signup-click',{method:'POST'});window.open(url,'_blank','noopener,noreferrer');}catch(error){guardedError(error,$('#cc-global-message'));}});}catch(error){guardedError(error,$('#cc-global-message'));}
}
async function organizerToolsView(){
 const target=$('#organizer-tools');if(!target)return;
 try{const {organizers,events}=await api<{organizers:{id:string;name:string;status:string}[];events:{id:string;title:string;views:number;signupClicks:number;saves:number;status:string}[]}>('/organizer/dashboard');const root=target;if(!root.isConnected)return;const approved=organizers.filter(org=>org.status==='approved');if(!organizers.length)root.innerHTML=`<form id="organizer-apply" class="cc-window"><div class="cc-panel-body"><h2>represent a university or organization</h2><p>Applications are reviewed before listings can be published.</p>${field('organization name','<input name="name" required minlength="2" maxlength="160">')}${field('website','<input name="website" type="url" placeholder="https://…">')}${field('about','<textarea name="description" maxlength="2000"></textarea>')}<button class="cc-button">apply as organizer</button><div class="cc-message"></div></div></form>`;else root.innerHTML=`<section class="cc-window"><div class="cc-panel-body"><h2>organizer space</h2>${organizers.map(org=>`<p>${esc(org.name)} · <strong>${esc(org.status)}</strong></p>`).join('')}${approved.length?`<form id="event-create">${field('organizer','<select name="organizerId">'+approved.map(org=>`<option value="${esc(org.id)}">${esc(org.name)}</option>`).join('')+'</select>')}${field('event title','<input name="title" required minlength="4" maxlength="160">')}${field('what is it?','<textarea name="description" maxlength="5000"></textarea>')}${field('type','<input name="eventType" required maxlength="40" placeholder="workshop, meetup, hackathon">')}${field('starts at','<input name="startsAt" type="datetime-local" required>')}${field('venue or city','<input name="venue" maxlength="240">')}${field('registration link','<input name="signupUrl" type="url" required placeholder="https://…">')}<button class="cc-button cc-primary">publish event</button><div class="cc-message"></div></form>`:'<p>Once approved, you can publish events here.</p>'}<h3>your event activity</h3>${events.length?events.map(event=>`<p>${esc(event.title)} · ${esc(event.status)} · ${event.views} views · ${event.saves} saves · ${event.signupClicks} registration-link clicks</p>`).join(''):'<p>No event activity yet.</p>'}</div></section>`;
 collapseWorkspaceForm($<HTMLFormElement>('#organizer-apply',root),'apply as organizer');
 collapseWorkspaceForm($<HTMLFormElement>('#event-create',root),'create an event');
 const application=$<HTMLFormElement>('#organizer-apply',root);if(application)application.onsubmit=async e=>{e.preventDefault();const data=new FormData(application);try{await api('/organizers',{method:'POST',body:JSON.stringify({name:data.get('name'),website:String(data.get('website')).trim()||null,description:data.get('description')})});await organizerToolsView();message($('#cc-global-message'),'Application sent for review.');}catch(error){guardedError(error,$('.cc-message',application));}};
 const create=$<HTMLFormElement>('#event-create',root);if(create)create.onsubmit=async e=>{e.preventDefault();const data=new FormData(create);try{const {event}=await api<{event:{id:string}}>('/events',{method:'POST',body:JSON.stringify({organizerId:data.get('organizerId'),title:data.get('title'),description:data.get('description'),eventType:data.get('eventType'),startsAt:new Date(String(data.get('startsAt'))).toISOString(),venue:data.get('venue'),city:'',signupUrl:data.get('signupUrl')})});await api('/events/'+event.id+'/submit',{method:'POST'});await eventsView();message($('#cc-global-message'),'Your event is live.');}catch(error){guardedError(error,$('.cc-message',create));}};
 }catch(error){if(!target.isConnected)return;const root=target;root.innerHTML=empty('organizer tools are unavailable.','Try again in a moment.','☁');guardedError(error,$('#cc-global-message'));}
}
type ChatPreview={id:string;kind:string;memberNames:string[];members?:{id:string;name:string;avatarUrl?:string}[];lastMessage:Record<string,unknown>|null;muted:boolean;unreadCount:number};
let chatPreviews:ChatPreview[]=[];
function chatName(c:ChatPreview){return c.memberNames.join(', ')||(c.kind==='team'?'team room':'conversation');}
function chatAvatar(c:ChatPreview){const p=c.members?.[0];return p?.avatarUrl?`<img class="cc-chat-avatar" src="${esc(p.avatarUrl)}" alt="">`:`<span class="cc-chat-avatar">${initials(chatName(c))}</span>`;}
async function messagesView(){
 const viewRoot=beginView();const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`<section class="cc-messenger"><aside class="cc-messenger-list"><h1>messages</h1><div id="conversation-list" aria-live="polite">${loading}</div></aside><div id="conversation-detail" class="cc-messenger-detail"><p class="cc-chat-placeholder">Select a conversation to read your messages.</p></div></section>`;
 try{const {conversations}=await api<{conversations:ChatPreview[]}>('/conversations');if(!viewRoot.isConnected)return;chatPreviews=conversations;
 $('#conversation-list')!.innerHTML=conversations.length?conversations.map(c=>`<button type="button" class="cc-chat-row" data-conversation="${esc(c.id)}">${chatAvatar(c)}<span><strong>${esc(chatName(c))}</strong><small>${esc(c.lastMessage?.body||'Say hello')}</small></span>${c.unreadCount?`<b class="cc-unread-badge">${c.unreadCount}</b>`:''}</button>`).join(''):`<p class="cc-chat-placeholder">No conversations yet. Connect with a member to start one.</p>`;
 viewRoot.querySelectorAll<HTMLButtonElement>('[data-conversation]').forEach(b=>b.onclick=()=>{const id=b.dataset.conversation!;history.pushState(null,'',`#messages:${id}`);void openConversation(id);});
 }catch(error){const list=$('#conversation-list');if(list)list.textContent='Conversations could not be loaded. Please try again.';guardedError(error,$('#cc-global-message'));}
}
async function openConversation(id:string){
 await stopChatRealtime();activeChatId=id;const box=$('#conversation-detail');if(!box)return;
 const c=chatPreviews.find(x=>x.id===id);const messenger=box.closest('.cc-messenger');messenger?.classList.add('has-conversation');
 document.querySelectorAll<HTMLButtonElement>('[data-conversation]').forEach(b=>{b.classList.toggle('active',b.dataset.conversation===id);b.setAttribute('aria-pressed',String(b.dataset.conversation===id));});
 box.innerHTML=`<header class="cc-chat-header"><button type="button" class="cc-chat-back" aria-label="Back to conversations">←</button>${c?chatAvatar(c):''}<div><strong>${esc(c?chatName(c):'conversation')}</strong><small id="chat-connection-status" role="status">connecting…</small></div></header><div id="chat-message-list" class="cc-chat-messages" aria-live="polite">${loading}</div><form id="message-form"><label class="cc-field"><span>your message</span><textarea name="body" required maxlength="4000" rows="2"></textarea></label><button class="cc-button cc-primary" type="submit">send message</button><div class="cc-message" role="status"></div></form>`;
 box.querySelector<HTMLButtonElement>('.cc-chat-back')!.onclick=()=>{location.hash='#messages';};
 const f=$<HTMLFormElement>('#message-form')!;f.onsubmit=async event=>{event.preventDefault();const input=$<HTMLTextAreaElement>('[name=body]',f)!;const button=$<HTMLButtonElement>('[type=submit]',f)!;button.disabled=true;try{await api(`/conversations/${id}/messages`,{method:'POST',body:JSON.stringify({body:input.value})});input.value='';await refreshChatMessages(id,true);}catch(error){guardedError(error,$('.cc-message',f));}finally{button.disabled=false;input.focus();}};
 await refreshChatMessages(id,true);await startChatRealtime(id);
}
async function refreshChatMessages(id:string,markRead=false){if(activeChatId!==id)return;try{if(markRead)await api('/conversations/'+id+'/read',{method:'POST'});const {messages}=await api<{messages:{id:string;sender_id:string;body:string;created_at:string;read_at:string|null}[]}>(`/conversations/${id}/messages`);if(activeChatId!==id)return;const list=$('#chat-message-list');if(!list)return;list.innerHTML=messages.length?messages.map(m=>`<article class="cc-chat-message ${m.sender_id===me.user.id?'is-mine':''}"><p>${esc(m.body)}</p>${moderationMenu('message',m.id,m.sender_id)}<small>${new Date(m.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${m.sender_id===me.user.id?(m.read_at?' · seen':' · sent'):''}</small></article>`).join(''):empty('say the first hello.','Keep it kind, specific, and easy to reply to.','✉');list.scrollTop=list.scrollHeight;}catch(error){if(activeChatId===id)guardedError(error,$('#cc-global-message'));}}
async function stopChatRealtime(){if(chatPollTimer)clearInterval(chatPollTimer);if(chatTokenTimer)clearTimeout(chatTokenTimer);chatPollTimer=undefined;chatTokenTimer=undefined;const channel=chatChannel,client=chatClient;chatChannel=null;chatClient=null;activeChatId=null;if(channel&&client)try{await client.removeChannel(channel);}catch{/* Polling resumes on the next open. */}}
function startChatPolling(id:string){if(chatPollTimer)clearInterval(chatPollTimer);chatPollTimer=setInterval(()=>void refreshChatMessages(id,true),8000);}
async function refreshChatAuth(){if(!chatClient||!activeChatId)return;try{const {accessToken,expiresAt}=await api<{accessToken:string;expiresAt:number}>('/chat/realtime-token');chatClient.realtime.setAuth(accessToken);if(chatTokenTimer)clearTimeout(chatTokenTimer);const delay=Math.max(30000,expiresAt*1000-Date.now()-120000);chatTokenTimer=setTimeout(()=>void refreshChatAuth(),delay);}catch{if(activeChatId)startChatPolling(activeChatId);}}
async function startChatRealtime(id:string){
 if(!config.supabaseUrl||!config.supabasePublishableKey){startChatPolling(id);const status=$('#chat-connection-status');if(status)status.textContent='live updates unavailable · checking for new messages every few seconds';return;}
 try{const {accessToken,expiresAt}=await api<{accessToken:string;expiresAt:number}>('/chat/realtime-token');if(activeChatId!==id)return;chatClient=createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false},realtime:{params:{eventsPerSecond:10}}});chatClient.realtime.setAuth(accessToken);chatTokenTimer=setTimeout(()=>void refreshChatAuth(),Math.max(30000,expiresAt*1000-Date.now()-120000));chatChannel=chatClient.channel('campus-chat-'+id).on('postgres_changes',{event:'INSERT',schema:'public',table:'messages',filter:`conversation_id=eq.${id}`},payload=>{const incoming=payload.new as {sender_id?:string};if(incoming.sender_id!==me.user.id&&activeChatId===id)void refreshChatMessages(id,true);}).subscribe(state=>{const status=$('#chat-connection-status');if(state==='SUBSCRIBED'){if(status)status.textContent='live · messages arrive as they’re sent';if(chatPollTimer){clearInterval(chatPollTimer);chatPollTimer=undefined;}}else{if(status)status.textContent='reconnecting · checking for new messages';if(activeChatId===id&&!chatPollTimer)startChatPolling(id);}});}catch{startChatPolling(id);const status=$('#chat-connection-status');if(status)status.textContent='live updates unavailable · checking for new messages every few seconds';}
}
async function refreshActivityBadge() {
 try {
   const {unread}=await api<{unread:number}>('/notifications');
   document.querySelectorAll<HTMLElement>('[data-view="notifications"]').forEach(link=>link.dataset.unread=String(unread>0));
 } catch { /* Activity can be opened to retry. */ }
}
async function notificationsView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('small signals from your circle.','Activity','Connection requests, replies, pitches, and new messages.')}<div id="notification-list">${loading}</div>`;
 try {
   const {notifications}=await api<{notifications:Record<string,unknown>[]}>('/notifications');
   const root=$('#notification-list')!;
   root.innerHTML=notifications.length?`<div class="cc-card-actions"><button class="cc-quiet-button" data-read-all>mark all as read</button></div>${notifications.map(n=>{
     const destination=notificationDestination(n.targetType,n.targetId);
     const action=({like:'liked your post',comment:'commented on your post',message:'sent you a message',connection:String(n.body).startsWith('Accepted')?'accepted your connection request':'sent you a connection request',pitch:'updated a pitch',acceptance:'accepted a pitch'} as Record<string,string>)[String(n.kind)]||String(n.body);
     return `<article class="cc-person-card"><a class="cc-notice-link" href="${esc(destination)}" data-notice="${esc(n.id)}"><strong>${esc(n.actorName)}</strong>${n.kind==='like'&&Number(n.groupCount)>1?` and ${Number(n.groupCount)-1} others`:''} ${esc(action)}</a><small>${esc(friendlyTime(String(n.created_at)))}</small>${!n.read_at?`<button class="cc-quiet-button" data-read-notice="${esc(n.id)}">mark as read</button>`:''}</article>`;
   }).join('')}` : empty('you are all caught up.','New activity will appear here.');
   const mark=async(id:string)=>{await api('/notifications/'+id+'/read',{method:'POST'});await refreshActivityBadge();};
   root.querySelectorAll<HTMLAnchorElement>('[data-notice]').forEach(a=>a.onclick=()=>{void mark(a.dataset.notice!).catch(error=>guardedError(error,$('#cc-global-message')));});
   root.querySelectorAll<HTMLButtonElement>('[data-read-notice]').forEach(b=>b.onclick=async()=>{try{await mark(b.dataset.readNotice!);b.remove();}catch(error){guardedError(error,$('#cc-global-message'));}});
   root.querySelector<HTMLButtonElement>('[data-read-all]')?.addEventListener('click',async()=>{try{await api('/notifications/read-all',{method:'POST'});await refreshActivityBadge();if(viewRoot.isConnected)await notificationsView();}catch(error){guardedError(error,$('#cc-global-message'));}});
 }catch(error){guardedError(error,$('#cc-global-message'));}
}
async function adminView(){
 const viewRoot=beginView(); const $=scopedViewQuery(viewRoot);
 $('#cc-view')!.innerHTML=`${header('for the people keeping this space kind.','admin desk.','Review member reports, approve organizers, and keep a light audit trail.')}<div id="admin-content">${loading}</div>`;
 try{const [overview,reports,organizers]=await Promise.all([api<{counts:Record<string,number>}>('/admin/overview'),api<{reports:Record<string,unknown>[]}>('/admin/reports'),api<{organizers:Record<string,unknown>[]}>('/admin/organizers')]);const root=$('#admin-content')!;root.innerHTML=`<div class="cc-people-grid">${Object.entries(overview.counts).map(([key,value])=>`<article class="cc-person-card"><span class="cc-role">${esc(key.replace(/[A-Z]/g,' $&').toLowerCase())}</span><h2>${esc(value)}</h2></article>`).join('')}</div><section><h2>reports</h2><div id="admin-reports">${reports.reports.length?reports.reports.map(report=>`<article class="cc-person-card"><span class="cc-role">${esc(report.status)}</span><p>${esc(report.reason)}</p><small>Report ${esc(report.id)}</small><div class="cc-card-actions"><button class="cc-button" data-report-status="${esc(report.id)}" data-status="reviewing">review</button><button class="cc-button" data-report-status="${esc(report.id)}" data-status="actioned">actioned</button><button class="cc-quiet-button" data-report-status="${esc(report.id)}" data-status="dismissed">dismiss</button></div></article>`).join(''):empty('no reports waiting.','The queue is clear for now.','♡')}</div></section><section><h2>organizer applications</h2><div id="admin-organizers">${organizers.organizers.length?organizers.organizers.map(org=>`<article class="cc-person-card"><span class="cc-role">${esc(org.status)}</span><h3>${esc(org.name)}</h3><p>${esc(org.description||'')}</p>${org.website?`<a href="${esc(org.website)}" target="_blank" rel="noopener noreferrer">visit website ${iconMarkup('arrow')}</a>`:''}<div class="cc-card-actions"><button class="cc-button cc-primary" data-organizer-status="${esc(org.id)}" data-status="approved">approve</button><button class="cc-quiet-button" data-organizer-status="${esc(org.id)}" data-status="rejected">decline</button></div></article>`).join(''):empty('no organizer applications.','When an organization applies, it will show up here.','◷')}</div></section>`;root.querySelectorAll<HTMLButtonElement>('[data-report-status]').forEach(button=>button.onclick=async()=>{try{await api('/admin/reports/'+button.dataset.reportStatus,{method:'PATCH',body:JSON.stringify({status:button.dataset.status})});if(viewRoot.isConnected) await adminView();}catch(error){guardedError(error,$('#cc-global-message'));}});root.querySelectorAll<HTMLButtonElement>('[data-organizer-status]').forEach(button=>button.onclick=async()=>{try{await api('/admin/organizers/'+button.dataset.organizerStatus,{method:'PATCH',body:JSON.stringify({status:button.dataset.status})});if(viewRoot.isConnected) await adminView();}catch(error){guardedError(error,$('#cc-global-message'));}});}catch(error){$('#admin-content')!.innerHTML=empty('admin information didn’t load.','Try again in a moment.','☁');guardedError(error,$('#cc-global-message'));}
}
async function settingsView(){
 const viewRoot=beginView();const $=scopedViewQuery(viewRoot);
 const page=location.hash.split('/')[1]||'';
 if(!['','account','privacy','notifications'].includes(page)){location.hash='#settings';return;}
 const titles:Record<string,string>={account:'Account',privacy:'Privacy',notifications:'Notifications'};
 const rows=[['account','profile','Password, email and account deletion'],['privacy','connections','Profile visibility, messages and blocked members'],['notifications','activity','Email alerts']];
 $('#cc-view')!.innerHTML=`<div class="cc-settings">${header('workspace preferences.',page?titles[page]+'.':'settings.','Manage your account and preferences.')}
 ${page?`<a class="cc-settings-back" href="#settings">← Settings</a><div id="settings-panel" aria-live="polite"><p class="cc-settings-loading">Loading ${titles[page].toLowerCase()}…</p></div>`:
 `<nav class="cc-settings-list" aria-label="Settings sections">${rows.map(([key,icon,description])=>`<a class="cc-settings-row" href="#settings/${key}"><span class="cc-settings-icon">${iconMarkup(icon)}</span><span><strong>${titles[key]}</strong><small>${description}</small></span><span class="cc-settings-arrow">${iconMarkup('arrow')}</span></a>`).join('')}</nav>`}
 </div>`;
 if(!page)return;
 const panel=$('#settings-panel')!;
 const fail=()=>{if(panel.isConnected)panel.innerHTML=`<div class="cc-settings-card"><p role="alert">This settings page could not load.</p><button class="cc-button" data-settings-retry>try again</button></div>`;panel.querySelector('button')?.addEventListener('click',()=>void settingsView());};
 try{
   if(page==='account'){
     const {accounts,currentProvider}=await api<{accounts:{provider:string}[];currentProvider:string}>('/account/connected-accounts');
     if(!panel.isConnected)return;
     const passwordAvailable=accounts.some(a=>a.provider==='email');
     panel.innerHTML=`<div class="cc-settings-stack">
       <div class="cc-settings-card"><h2>Sign-in details</h2><p><strong>Email</strong> ${esc(me.user.email)}</p><p><strong>Sign-in method</strong> ${esc(currentProvider||accounts.map(a=>a.provider).join(', ')||'email')}</p>
       ${passwordAvailable?`<div class="cc-settings-accordions">
         <details name="account-change"><summary>Change password</summary><form id="change-password">
           ${field('current password','<input name="currentPassword" type="password" autocomplete="current-password" required>')}
           ${field('new password','<input name="newPassword" type="password" minlength="12" maxlength="128" autocomplete="new-password" required>')}
           <button class="cc-button cc-primary">update password</button><div class="cc-message" role="status"></div>
         </form></details>
         <details name="account-change"><summary>Change email</summary><form id="change-email">
           ${field('current password','<input name="currentPassword" type="password" autocomplete="current-password" required>')}
           ${field('new email','<input name="newEmail" type="email" autocomplete="email" required>')}
           <button class="cc-button cc-primary">verify new email</button><div class="cc-message" role="status"></div>
         </form></details></div>`:
         `<p>You sign in with ${esc(currentProvider||accounts.map(a=>a.provider).join(', ')||'your provider')}. Manage your sign-in details with that provider.</p>`}
       </div>
       <form id="delete-account" class="cc-settings-card cc-settings-danger"><h2>Delete account</h2><p>This permanently removes your account and associated community records.</p>
       ${field('confirm your account email',`<input name="confirmEmail" type="email" required placeholder="${esc(me.user.email)}">`)}
       <button class="cc-button cc-danger">delete account</button><div class="cc-message" role="status"></div></form>
     </div>`;
     panel.querySelectorAll<HTMLDetailsElement>('details[name="account-change"]').forEach(item=>item.addEventListener('toggle',()=>{
       if(item.open)panel.querySelectorAll<HTMLDetailsElement>('details[name="account-change"]').forEach(other=>{if(other!==item)other.open=false;});
     }));
     const password=$<HTMLFormElement>('#change-password',panel);
     if(password)password.onsubmit=async e=>{e.preventDefault();const d=new FormData(password);try{await api('/account/change-password',{method:'POST',body:JSON.stringify({currentPassword:d.get('currentPassword'),newPassword:d.get('newPassword')})});message($('.cc-message',password),'Password changed.');password.reset();}catch(error){guardedError(error,$('.cc-message',password));}};
     const email=$<HTMLFormElement>('#change-email',panel);
     if(email)email.onsubmit=async e=>{e.preventDefault();const d=new FormData(email);try{await api('/account/change-email',{method:'POST',body:JSON.stringify({currentPassword:d.get('currentPassword'),newEmail:d.get('newEmail')})});message($('.cc-message',email),'Check your inboxes and confirm the email change.');email.reset();}catch(error){guardedError(error,$('.cc-message',email));}};
     const del=$<HTMLFormElement>('#delete-account',panel)!;
     del.onsubmit=async e=>{e.preventDefault();if(!await confirmAction('delete your account?','This is permanent and removes your profile and community data.','delete account'))return;try{await api('/account',{method:'DELETE',body:JSON.stringify({confirmEmail:new FormData(del).get('confirmEmail')})});location.assign('/');}catch(error){guardedError(error,$('.cc-message',del));}};
     return;
   }
   const [{settings},blockedResult]=await Promise.all([
     api<{settings:Record<string,unknown>}>('/settings'),
     page==='privacy'?api<{blocked:{id:string;profile:Profile|null}[]}>('/blocks'):Promise.resolve({blocked:[]})
   ]);
   if(!panel.isConnected)return;
   const visibility=[['members','All verified members','Verified members can find and view your profile.'],['connections','My connections','Only your accepted connections can view your profile.'],['private','Private','Your profile is hidden from other members.'],['public','Public profile and projects','Your public profile and projects can be viewed outside the workspace.']];
   const messaging=[['connections','My connections','Only accepted connections can message you.'],['members','Verified members','Any verified member can message you.'],['nobody','Nobody','New messages are turned off.']];
   const select=(name:string,options:string[][],value:unknown)=>`<select name="${name}">${options.map(([key,label])=>`<option value="${key}" ${key===value?'selected':''}>${label}</option>`).join('')}</select><small data-choice-help="${name}">${esc(options.find(([key])=>key===value)?.[2]||'')}</small>`;
   panel.innerHTML=page==='privacy'?
     `<div class="cc-settings-stack"><form id="settings-form" class="cc-settings-card"><h2>Profile and messages</h2>
       ${field('Profile visibility',select('profileVisibility',visibility,settings.profile_visibility))}
       ${field('Who can message me',select('messagePolicy',messaging,settings.message_policy))}
       <button class="cc-button cc-primary" disabled>save changes</button><div class="cc-message" role="status"></div></form>
       <div class="cc-settings-card"><h2>Blocked members</h2><div id="blocked-list">${blockedResult.blocked.length?blockedResult.blocked.map(b=>`<div class="cc-blocked-row"><span>${esc(b.profile?.name||'Member')}</span><button class="cc-button" data-unblock="${esc(b.id)}">unblock</button></div>`).join(''):'<p>No blocked members.</p>'}</div><div class="cc-message" role="status"></div></div></div>`:
     `<form id="settings-form" class="cc-settings-card"><h2>Email alerts</h2><label class="cc-settings-switch"><span><strong>Email alerts</strong><small>Receive email alerts for pitches and acceptances.</small></span><input name="emailAlerts" type="checkbox" role="switch" ${settings.email_alerts?'checked':''}></label>
       <button class="cc-button cc-primary" disabled>save changes</button><div class="cc-message" role="status"></div></form>`;
   const form=$<HTMLFormElement>('#settings-form',panel)!,save=$<HTMLButtonElement>('button[type="submit"], button:not([type])',form)!;
   const values=()=>{const d=new FormData(form);return {
     profileVisibility:page==='privacy'?String(d.get('profileVisibility')):String(settings.profile_visibility),
     messagePolicy:page==='privacy'?String(d.get('messagePolicy')):String(settings.message_policy),
     emailAlerts:page==='notifications'?d.has('emailAlerts'):!!settings.email_alerts,
     inAppAlerts:!!settings.in_app_alerts,theme:settings.theme||'system'
   };};
   let baseline=JSON.stringify(values());
   const changed=()=>{save.disabled=JSON.stringify(values())===baseline;form.querySelectorAll<HTMLSelectElement>('select').forEach(input=>{
     const options=input.name==='profileVisibility'?visibility:messaging;
     const help=form.querySelector<HTMLElement>(`[data-choice-help="${input.name}"]`);if(help)help.textContent=options.find(([key])=>key===input.value)?.[2]||'';
   });};
   form.addEventListener('input',changed);form.addEventListener('change',changed);
   form.onsubmit=async e=>{e.preventDefault();const next=values();save.disabled=true;try{
     await api('/settings',{method:'PUT',body:JSON.stringify(next)});Object.assign(settings,{profile_visibility:next.profileVisibility,message_policy:next.messagePolicy,email_alerts:next.emailAlerts});
     baseline=JSON.stringify(values());message($('.cc-message',form),'Settings saved.');
   }catch(error){guardedError(error,$('.cc-message',form));}finally{changed();}};
   panel.querySelectorAll<HTMLButtonElement>('[data-unblock]').forEach(button=>button.onclick=async()=>{
     button.disabled=true;try{await api('/blocks/'+button.dataset.unblock,{method:'DELETE'});button.closest('.cc-blocked-row')?.remove();
       const list=$('#blocked-list',panel)!;if(!list.children.length)list.innerHTML='<p>No blocked members.</p>';
       message($('.cc-message',list.parentElement!),'Member unblocked.');
     }catch(error){guardedError(error,$('.cc-message',button.closest('.cc-settings-card')!));button.disabled=false;}
   });
 }catch{fail();}
}
function confirmAction(title: string, description: string, label: string): Promise<boolean> {
  const dialog = $<HTMLDialogElement>('#cc-confirm')!;
  $('#cc-confirm-title')!.textContent = title; $('#cc-confirm-description')!.textContent = description;
  $<HTMLButtonElement>('[value=confirm]', dialog)!.textContent = label;
  dialog.returnValue = ''; dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }));
}
function bindCardActions() {
  document.querySelectorAll<HTMLButtonElement>('[data-open-chat]').forEach(button => button.addEventListener('click', async () => {
    try { const {conversationId}=await api<{conversationId:string}>('/conversations/open',{method:'POST',body:JSON.stringify({recipientId:button.dataset.openChat})}); location.hash='#messages'; await messagesView(); await openConversation(conversationId); }
    catch(error){guardedError(error,$('#cc-global-message'));}
  }));
  document.querySelectorAll<HTMLButtonElement>('[data-connect]').forEach(button => button.addEventListener('click', async () => {
    await busy(button, async () => {
      try { const note=window.prompt('Add a short note to your connection request (optional, 200 characters).','');if(note===null)return;await api('/connections', { method: 'POST', body: JSON.stringify({ recipientId: button.dataset.connect, note:note.slice(0,200) }) }); await renderView(); message($('#cc-global-message'), 'Connection request sent.'); }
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
  if (route === '/tour') { renderProductTour(); return; }
  try { config = await api<Config>('/config', { signal: AbortSignal.timeout(10000) }); }
  catch {
    config = { ready: false, googleEnabled: false, githubEnabled:false, universityEmailRule: '.edu or .edu.<country>' };
  }
  if (publicUsername) { await publicPublicPage(publicUsername); return; }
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
        verificationCode(pendingEmail, true); return;
      }
      location.replace('/login/'); return;
    }
    $('#community-root')!.innerHTML = empty('a little connection hiccup.', 'We couldn’t open your account. Please refresh to try again.', '☁');
  }
}
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* Offline support is optional; the network app still works. */ }); }, { once: true });
}
async function publicPublicPage(username:string){
 const root=$('#app');if(!root)return;document.title=`${username}'s portfolio · campus club`;root.innerHTML=`<main class="cc-workspace cc-public-page"><section class="cc-workarea"><p><a href="/">✳ campus club</a> · public member profile</p><div id="public-member-content">${loading}</div><p><a class="cc-button cc-primary" href="/signup/">join campus club</a></p></section></main>`;
 try{const {profile,projects}=await api<{profile:Profile;projects:Record<string,unknown>[]}>('/public/profile/'+encodeURIComponent(username));$('#public-member-content')!.innerHTML=`<article class="cc-window"><div class="cc-panel-body"><span class="cc-role">${esc(roleLabel(profile.role))}</span><h1>${esc(profile.name)}</h1><p>${esc(profile.headline||'Curious about building something together.')}</p><p>${esc(profile.institutionName)}${profile.university?` · ${esc(profile.university)}`:''}${profile.degree?` · ${esc(profile.degree)}`:''}${profile.city?` · ${esc(profile.city)}`:''}</p><p>${esc(profile.bio||'')}</p><div class="cc-tags">${[...(profile.skills||[]),...(profile.interests||[])].map(tag=>`<span>${esc(tag)}</span>`).join('')}</div></div></article><section><h2>projects</h2>${projects.length?projects.map(project=>`<article class="cc-person-card"><h3>${esc(project.title)}</h3><p>${esc(project.tagline)}</p><p>${esc(project.description)}</p>${project.live_url?`<a class="cc-button" href="${esc(project.live_url)}" target="_blank" rel="noopener noreferrer">open project</a>`:''}${project.github_url?`<a class="cc-button" href="${esc(project.github_url)}" target="_blank" rel="noopener noreferrer">GitHub</a>`:''}</article>`).join(''):empty('no public projects yet.','They may add something to their portfolio later.','✎')}</section>`;}catch(error){$('#public-member-content')!.innerHTML=empty('that public profile isn’t available.','The member may have changed visibility or the link may be old.','☁');}
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void init()); else void init();
