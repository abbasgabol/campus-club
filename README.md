# Campus Club

A retro community for students and early professionals in Pakistan. The original landing page, Dream, Trust, Changelog, GIFs, and video frames are retained.

## Accounts and community

- **Supabase Auth:** email/password signup, confirmation codes, Google OAuth with PKCE, password recovery, and server-managed HttpOnly session cookies. Supabase handles salted password hashing; Campus Club never stores plaintext passwords.
- **Institution verification:** any valid email domain ending in `.edu` or `.edu` plus a two-letter country suffix, including student subdomains. Password signups confirm their mailbox through Supabase. Google members separately verify an institution mailbox. Google login alone never grants community access.
- **PostgreSQL:** profiles, private memberships, requests, blocking, and durable rate limits. Row-level security also protects direct Supabase API access. Only privileged server functions can grant membership.
- **Supabase Storage:** private profile images with verified-member authorization and short-lived signed URLs.
- **Connections:** one record per canonical member pair, explicit recipient acceptance, decline/cancel/remove, rate limits, cooldowns, and blocking in both directions.
- **Member search and follows:** search by name, `@username`, skill, or interest; follow members directly from results; get in-feed suggestions ranked by shared university, interests, and complementary skills. Private emails are never included.

Account services remain unavailable until Supabase, the email sender, migrations, and environment variables are configured. No production accounts or database have been created by this source change. The signed-in workspace now has member feeds, profiles and portfolios, collaboration requests and private pitches, communities, events, connections, direct conversations, notifications, account settings, and admin/organizer API workflows. See [PROGRESS.md](PROGRESS.md) for what is implemented and what still needs provider setup or more UI work.

## Change the name or videos
Edit `dist/site-config.js`. The platform name is used across all pages. Set the four video paths to MP4 URLs or paths such as `/videos/hero.mp4`; put your files in `dist/videos/`.
Video changes are made in the source configuration and published through GitHub. The public website has no video editor or upload controls.

## Setup and local development

Follow **[docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md)**. Copy `.env.example` to `.env.local` and fill it yourself. Never put secrets in `dist/` or GitHub.

Use Node.js 24 and pnpm 11:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://localhost:3000`. The API and frontend share one origin. A static file server cannot run the backend.

```sh
pnpm typecheck
pnpm test
pnpm build
```

Tests execute PostgreSQL SQL through PGlite for permissions, verification, connection transitions, discovery, posts, and private pitches. Live Supabase Auth, Google, GitHub, SMTP, and hosted Storage still require acceptance tests with your project settings.

## Deploy on Vercel

Keep the repository private and Root Directory at the repository root. `vercel.json` now installs dependencies, builds the client, and routes `/api/*` to a Node.js function. Use **Other**, `pnpm install --frozen-lockfile`, `pnpm build`, output `dist`. The old empty build/install settings no longer apply. Add variables from `.env.example`; use the production domain for `APP_URL`.

Run migrations in `supabase/migrations/` in filename order before enabling accounts. Migrations never run on API requests or automatically against production during builds.

## Source map

- `dist/club.js`, `dist/club.css`: public site and retro design.
- `client/community.ts`, `dist/community.css`: accounts, verification, member workspace, profiles, discovery, connections, feed, projects, collaborations, communities, events, messages, notifications, and settings.
- `client/auth-client.ts`: browser-to-server auth calls; no tokens in local storage.
- `server/`: validation, sessions, OTP delivery, and API routing.
- `supabase/migrations/`: database constraints, RLS, safe RPCs, private storage.
- `config/institutions.json`: initial reviewed domains; the database is the runtime authority.
- `docs/SUPABASE_SETUP.md`: security model and verification limits.
