# Build progress

Branch: `feat/full-platform-spec` (branched from `cc55618`). Production will not be deployed or changed from this branch.

## Baseline

- Existing stack: TypeScript, Hono serverless routes, Supabase Auth/Postgres/Storage, vanilla TypeScript client, Vercel.
- Authentication is real Supabase Auth, not a mock. Signup email confirmation, Google OAuth, server sessions, password reset and profile verification routes exist. A recent fix aligns signup with Supabase confirmation links.
- Existing functionality includes profiles, skill tags, discovery, connection requests, blocking, a basic verified community shell, profile editing, and project/team data migrations. The requested platform is only partially built.

## Work log

- Saved the supplied requirements as `SPEC.md`.
- Created this branch to keep all work isolated from production as the spec requests.
- Added the workspace foundation migration: extended profiles, posts/reactions/comments, projects/collaborators/experience, collaboration requests and private pitches, team spaces/tasks, communities, events/organizers/invoices/metrics, private conversations/messages, notifications, settings, reports, legal acceptance, and admin audit tables. Added RLS ownership/membership policies and starter communities.
- Added the migration to the PGlite database suite and fixed stale expectations in the existing suite. `pnpm test`: 24/24 passing.

## Remaining

- Audit current schema, API, client, and tests against the full spec.
- Add safe API routes and usable mobile views for the new workspace tables, then finish account/legal/settings and remaining discovery features.
- Run typecheck, build, and automated tests; report any external setup requirements.

## External setup needed

- Real email service credentials, Google OAuth and GitHub OAuth credentials are environment-managed.
- Payments and browser push remain unconfigured until providers/keys exist; payment is intentionally invoice/admin status only per the spec.
