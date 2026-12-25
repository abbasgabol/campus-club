# Campus Club build progress

Branch: `feat/full-platform-spec`, created from `cc55618`. Work is local and isolated. No production deployment, merge, push, or production database changes were made.

## Done in this branch

- Saved the provided requirements in [`SPEC.md`](SPEC.md) and preserved the existing landing/auth visual design.
- Added the workspace database migration and action RPC migration: extended member profiles; posts, comments, likes, bookmarks, polls/reposts; projects, project invitations, experience; collaboration requests, private pitches, teams and tasks; communities; organizers, events, saves, metrics and invoices; conversations/messages; notifications/settings/reports/legal acceptances; mentorship, endorsements/recommendations/reviews; push subscriptions and invite links.
- Added RLS policies for ownership, member verification, private pitches and messages, organizer approval, report visibility, moderator/admin access, and public-profile visibility. Added transactional pitch decision and safe direct-conversation RPCs.
- Added API workflows for member feed/posts, project and experience records, public GitHub repository metadata import, collaboration and private pitches, communities, organizer/event lifecycle, invoices/admin review, conversations/messages, notifications, settings, reports, exports, account changes/deletion, blocked members, OAuth identity inspection, mentorship, and admin actions.
- Added client screens for feed (including poll voting and reposts), project entries (including public GitHub repo import), experience/education, collaboration/pitches, team task rooms, communities, event discovery and organizer submission, mentorship slots, cross-resource search, people/connections, messages, notifications, profile setup, settings, legal acceptance, account controls, blocking, and a role-gated admin queue for reports and organizer approvals.
- Added social preview metadata, sitemap/robots, install manifest, minimal offline shell, and a service worker that never caches `/api/` responses. Added a static 404 page.
- Updated the Supabase setup guide and README with the new migration order, GitHub OAuth switch, admin boundaries, and feature limits.
- Existing email/password, email verification, Google OAuth, sessions, password recovery, `.edu` verification, avatar storage, and connection request flows remain on the project's Supabase stack.

## Verified locally

- `pnpm test`: **26 passed, 0 failed** (PGlite exercises database permissions, membership verification, connections, blocking, search, posts, and private pitches).
- `pnpm typecheck`: passed after fixing an admin-route type narrowing issue.
- `pnpm build`: passed; generated browser code contains no server secrets.
- The migration suite was loaded in tests, including the new core/action migrations.

## Still incomplete or requires external configuration

- Full signed-in public-profile/project pages and UI for project collaborator invitations, pitch shortlist/accept/decline management, team chat and unread counts, endorsements/recommendations/reviews, invoice-feature workflow, and user suspension/content removal in the admin UI need more front-end work. Some corresponding database tables and/or APIs exist; these are not yet a finished end-to-end flow.
- Image upload/compression/alt-text for posts, message attachments/typing/mute/unread counts, browser push delivery, invite-link management, appeals UI, abusive-content/spam queue automation, and privacy-respecting analytics are not fully implemented. Push needs VAPID keys and delivery code. Realtime needs a Supabase Realtime channel plus authenticated authorization.
- Admin API actions require a trusted operator to set Supabase `app_metadata.role = "admin"`. This branch does not create an admin account or configure a hosted database.
- Supabase, Brevo, Google, and optional GitHub provider values must be configured by the project owner. The app does not include keys. Custom domain/email sending reputation and production SMTP/OAuth verification remain external setup.
- Terms, privacy, and community text are explicitly drafts and need legal review before launch. Invoices are admin-marked records; no payment gateway is included.
- Live hosted acceptance tests, browser/device testing, accessibility audit, and database backup restore exercise remain to do after credentials and a staging project are available.

## Run and configure

1. Use Node 24 and pnpm 11; copy `.env.example` to `.env.local` and add server-only values.
2. Apply each SQL file in `supabase/migrations/` exactly once, in filename order, to a new Supabase project. See [`docs/SUPABASE_SETUP.md`](docs/SUPABASE_SETUP.md).
3. Run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`, `pnpm build`, then `pnpm dev`.
4. Do live auth, email, storage, permission, and backup/restore checks in a staging Supabase project before any production rollout.
