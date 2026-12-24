# Institutional email policy

Campus Club accepts an email when the normalized domain ends in `.edu.pk`. It does not check an HEC or university allowlist. This includes institution subdomains such as `student.example.edu.pk`; it excludes domains such as `jinnah.edu` that do not end in `.edu.pk`.

The email OTP verifies access to that mailbox. It does not confirm current enrollment, a specific campus, or student status. A school may issue `.edu.pk` mailboxes to staff and alumni as well as students.

When a valid domain is used for the first time, Supabase records that exact domain in `public.institutions` so the membership foreign key and community display can use it. The display name defaults to the email domain. The original seeded entries keep their friendly institution names.

## Apply the policy change to an existing Supabase project

Run `supabase/migrations/202612240001_allow_all_edu_pk_emails.sql` once in the Supabase SQL Editor after the earlier migrations. This updates the verification RPCs so any valid `.edu.pk` domain can proceed and be recorded automatically. For new projects, run all migration files in filename order.

The `.edu.pk` suffix is the sole institution eligibility rule. Do not add a separate domain allowlist unless the product policy changes.
