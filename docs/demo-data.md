# Demo dataset

Generate a local fictional JSON dataset from the repository root.

```powershell
pnpm exec tsx scripts/generate-demo-data.ts demo-preview.json
```

The generator uses the current time for dates and writes only the specified
file. It includes 24 fictional profiles, 60 posts, 12 calls, eight conversations,
projects, sample relationships, spaces, events and mentorship records.

This is a portable preview dataset. It does not create sign-in accounts or
populate the live application database. The example links are placeholders.
