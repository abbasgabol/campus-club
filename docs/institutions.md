# Institutional email policy

Campus Club accepts a syntactically valid email when its normalized domain ends in `.edu` or `.edu` followed by a two-letter country suffix. Examples include `mit.edu`, `student.example.edu.pk`, and `student.university.edu.au`. It does not check an HEC, country, or university allowlist.

The email OTP verifies access to that mailbox. It does not confirm current enrollment, a specific campus, or student status. A school may issue university-domain mailboxes to staff and alumni as well as students.

When a valid domain is used for the first time, Supabase records that exact domain in `public.institutions` so the membership foreign key and community display can use it. The display name defaults to the email domain. The original seeded entries keep their friendly institution names.

## Apply the policy change to an existing Supabase project

Run `supabase/migrations/202612240001_allow_all_edu_pk_emails.sql` and then `supabase/migrations/202612240002_accept_all_edu_domains.sql` once in the Supabase SQL Editor after the earlier migrations. The latest migration updates the verification RPCs so accepted university domains can proceed and be recorded automatically. For new projects, run all migration files in filename order.

The `.edu` or `.edu.<two-letter country suffix>` ending is the sole institution eligibility rule. Do not add a separate domain allowlist unless the product policy changes.
