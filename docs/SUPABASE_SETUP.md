# Connect Campus Club to Supabase

The application code is ready for your own Supabase project. No database, Google OAuth application, email account, or paid resource has been provisioned for you. Member accounts stay unavailable until the server configuration and database are connected. The landing pages remain available.

Supabase provides authentication, password hashing, PostgreSQL, and private avatar storage. Brevo delivers Supabase's authentication emails through SMTP and the additional institution-verification codes for Google users.

## 1. Create the Supabase project and database

Create a project in the [Supabase dashboard](https://supabase.com/dashboard). Keep its project URL, publishable key, and server-only `service_role` key for step 5.

In **SQL Editor**, run every file in `supabase/migrations/` in filename order, once per new project. Run all nine files in order: the community, storage, and discovery migrations; both `.edu` policy migrations; then `202612250001_workspace_core.sql`, `202612250002_workspace_actions.sql`, `202612250003_chat_realtime.sql`, and `202612250004_social_follows.sql`. The workspace files add member tables, RLS policies, atomic pitch/conversation RPCs, member messages, and one-way follows. Keep the `private` schema out of the project's exposed Data API schemas.

If you already use the [Supabase CLI migration workflow](https://supabase.com/docs/guides/deployment/database-migrations), run `supabase link --project-ref YOUR_PROJECT_REF` and `supabase db push` from this repository instead. Choose either the dashboard or CLI workflow for the initial migration; do not apply the same SQL twice.

Check that the `avatars` bucket is **private**, with a **2 MB** file-size limit and PNG, JPEG, and WebP allowed. Do not make it public. The app supplies short-lived signed URLs after checking who may view the profile. [Supabase private storage](https://supabase.com/docs/guides/storage/buckets/fundamentals#private-buckets)

Any valid email domain ending in `.edu` or `.edu` plus a two-letter country suffix is accepted, including student subdomains. No HEC, country, or institution allowlist is checked. An OTP proves access to that mailbox, not current enrollment.

## 2. Configure authentication URLs and email confirmation

In **Authentication → URL Configuration**, set:

| Setting | Production value |
| --- | --- |
| Site URL | `https://campus-club-seven.vercel.app` |
| Allowed redirect URL | `https://campus-club-seven.vercel.app/api/auth/callback` |
| Allowed redirect URL | `https://campus-club-seven.vercel.app/reset/` |

For local development, add `http://localhost:3000/api/auth/callback` and `http://localhost:3000/reset/` to the redirect allowlist. Use a separate Supabase project with Site URL `http://localhost:3000` when testing recovery locally: the supplied recovery email template uses the project's Site URL. Keep production Site URL on the production host. [Supabase redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls)

In the email authentication settings:

- Enable email/password signups and keep **Confirm email ON**.
- Set the minimum password length to **12**.
- Set email OTP length to **6** and email OTP expiry to **600 seconds**.
- Keep the minimum resend interval at **60 seconds** or longer.
- Keep anonymous sign-in disabled for this application.

In **Authentication → Email Templates**, paste the supplied files:

| Template | File | Subject |
| --- | --- | --- |
| Confirm signup | `supabase/templates/confirm-signup.html` | Your Campus Club verification code |
| Reset password | `supabase/templates/recovery.html` | A fresh start for your Campus Club account |

The confirmation template displays `{{ .Token }}`. After signup, users enter this code on the verification screen; the server calls Supabase's OTP verifier with the email signup type. The recovery template opens the public reset page with `{{ .TokenHash }}` in the URL fragment. The page waits for the user to press **continue to reset** before posting the token hash to the server. This keeps it out of the initial HTTP request and prevents mail security scanners that prefetch links from consuming the one-time reset token. The server then creates a short-lived, HttpOnly recovery session. [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates)

## 3. Connect email delivery

In Brevo, verify your sender address (and authenticate your sending domain when available). Then open **Settings → SMTP & API → SMTP** and copy the SMTP login and create an SMTP key. The SMTP key is different from the Brevo API key.

In Supabase's **Authentication → Email → SMTP Settings**, enable custom SMTP:

| Setting | Value |
| --- | --- |
| Sender email | Your verified sender address |
| Sender name | Campus Club |
| Host | `smtp-relay.brevo.com` |
| Port | `587` |
| Username | The SMTP login shown in Brevo |
| Password | Your Brevo SMTP key |

Set `EMAIL_FROM` in Vercel to `Campus Club <hello@YOUR_VERIFIED_DOMAIN>`. In Brevo, create a separate API key under **Settings → SMTP & API → API keys**; set it as `BREVO_API_KEY` in Vercel for the additional institution-email verification sent by the application. Disable email link tracking for authentication messages so their one-time links remain intact. Brevo documents the [SMTP credentials and ports](https://help.brevo.com/hc/en-us/articles/7924908994450-Send-transactional-emails-using-Brevo-SMTP) and [transactional API](https://developers.brevo.com/reference/send-transac-email).

Supabase's default test mailer cannot send to general student recipients; custom SMTP is needed for this flow. [Supabase SMTP requirements](https://supabase.com/docs/guides/auth/auth-smtp)

## 4. Enable Google sign-in

Create a **Web application** OAuth client in Google Cloud and configure its consent screen. Use only the basic identity scopes: OpenID, email, and profile. If the OAuth application is in testing mode, add your test Google accounts to its permitted testers.

In Google Cloud, the **Authorized redirect URI** is your **Supabase** callback:

```text
https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback
```

Copy the exact callback shown in **Supabase → Authentication → Providers → Google**. Save the Google client ID and secret in that provider's settings and enable Google. The Google credentials belong in Supabase, not in the Campus Club browser bundle or application `.env` file. Supabase then redirects back to the application's `/api/auth/callback` using the allowlist from step 2. [Supabase Google sign-in setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)

Set `GOOGLE_AUTH_ENABLED=true` in Campus Club once the provider is configured. A personal Google email can sign in, but community access still requires the separate OTP sent to an email ending in `.edu` or an `.edu` country domain.

GitHub login and repository import are optional. To enable GitHub login, configure the GitHub provider under **Authentication → Providers → GitHub** with a GitHub OAuth app. Its callback URL is the Supabase callback shown on that provider page. Set `GITHUB_AUTH_ENABLED=true` after configuration. Repository import only reads public repository metadata; private repositories and GitHub API credentials are not supported by this version.

## 5. Add the application environment variables

Copy `.env.example` to `.env.local` for local development. In **Vercel → campus-club → Settings → Environment Variables**, add the corresponding production values:

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | `https://YOUR_PROJECT_REF.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | The project's publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | The server-only `service_role` key |
| `APP_URL` | `https://campus-club-seven.vercel.app` in production; `http://localhost:3000` locally |
| `OTP_SECRET` | An independently generated random secret, at least 32 characters |
| `BREVO_API_KEY` | The Brevo API key (not the SMTP key) |
| `EMAIL_FROM` | `Campus Club <hello@YOUR_VERIFIED_DOMAIN>` |
| `GOOGLE_AUTH_ENABLED` | `true` after configuring Google; otherwise `false` |
| `GITHUB_AUTH_ENABLED` | `true` after configuring GitHub; otherwise `false` |

Generate `OTP_SECRET` locally with:

```sh
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Save secret values directly in `.env.local` and Vercel. Do not commit them, put them in `dist/`, or paste them into chat. The service-role key bypasses database access policies and must remain server-only. Use separate project credentials for development and production. [Supabase API keys](https://supabase.com/docs/guides/api/api-keys)

## 6. Run and deploy

Use Node.js 24 and the package-manager version declared in `package.json`:

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm dev
```

Open [local Campus Club](http://localhost:3000). The server now handles authentication and member data; serving `dist/` with a static-only Python server is insufficient for these features.

For Vercel, keep the repository root selected and the framework preset **Other**. `vercel.json` installs dependencies, builds the client, serves `dist/`, and routes `/api/*` to the server function. Deploy/redeploy after adding environment variables. The former empty build/install settings no longer apply to this backend version.

Open `/api/config` on your deployment. `ready: true` means the required server settings parsed and the institution database was reachable. It does not prove SMTP, Google, or Storage is configured correctly; exercise the flows below.

## 7. Verify with two real test accounts

1. Sign up with a mailbox ending in `.edu` or an `.edu` country domain. Receive the code, enter an incorrect code, then the correct one. Confirm that the account cannot discover members before verification and profile completion.
2. Sign in with a test Google account. Confirm it also requires a university email ending in `.edu` or an `.edu` country domain; a personal email cannot complete membership. Use a second institutional mailbox: each is linked to one account.
3. Complete both profiles. Search for the other member, send a request, and confirm that only the recipient can accept or decline it. Repeated requests should not produce duplicates.
4. Accept the request and check both members' connection lists. Block the other account and confirm profiles and requests disappear in both directions.
5. Upload a PNG, JPEG, or WebP avatar below 2 MB. Check it appears for permitted members, while the bucket and unauthenticated object URLs remain private.
6. Request a password reset, open its email link in a fresh browser, press **continue to reset**, change the password, and confirm the previous password no longer works. Log out and confirm member API access stops. Opening the email link alone must not consume the token.

The repository's automated tests exercise database permissions and application behavior locally. Live email delivery, Google/GitHub OAuth, and your hosted Supabase configuration still need this check after you add the keys.

## Admin, organizers, and billing boundaries

Admin routes require `app_metadata.role = "admin"` set through the Supabase Admin API or dashboard server-side tooling. Never let a browser user edit `app_metadata` or put the service-role key in the client. Organizer requests stay pending until an admin approves them. Payments are represented by invoices which an admin marks paid; no payment processor is wired up.

## Backups

Before changing production data, take a backup and verify you can restore it to a separate staging project. Supabase dashboard-managed daily backups are available on paid plans; Free projects should regularly make off-site logical exports using the Supabase CLI. Use the current [Supabase backup guide](https://supabase.com/docs/guides/platform/backups) and [CLI backup/restore instructions](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore). Storage file contents are separate from the database backup; keep a separate copy of uploaded objects. Do not assume the SQL migration files are backups of user data.
