# Build progress

Branch: `feat/full-platform-spec` (branched from `cc55618`). Production will not be deployed or changed from this branch.

## Baseline

- Existing stack: TypeScript, Hono serverless routes, Supabase Auth/Postgres/Storage, vanilla TypeScript client, Vercel.
- Authentication is real Supabase Auth, not a mock. Signup email confirmation, Google OAuth, server sessions, password reset and profile verification routes exist. A recent fix aligns signup with Supabase confirmation links.
- Existing functionality includes profiles, skill tags, discovery, connection requests, blocking, a basic verified community shell, profile editing, and project/team data migrations. The requested platform is only partially built.

## Work log

- Saved the supplied requirements as `SPEC.md`.
- Created this branch to keep all work isolated from production as the spec requests.

## Remaining

- Audit current schema, API, client, and tests against the full spec.
- Implement features in dependency order, adding migrations and UI/API together.
- Run typecheck, build, and automated tests; report any external setup requirements.

## External setup needed

- Real email service credentials, Google OAuth and GitHub OAuth credentials are environment-managed.
- Payments and browser push remain unconfigured until providers/keys exist; payment is intentionally invoice/admin status only per the spec.
