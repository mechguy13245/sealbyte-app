# SealByte database

Review data stays encrypted in private Vercel Blob. Supabase holds only daily gateway counts and an administrator-only migration ledger. Keep the `sealbyte` schema out of the Data API. The server uses the separate `sealbyte_app` login with verified TLS. Never deploy administrator credentials.

## Deployment

Run each SQL file separately as the same project administrator, stopping on the first error.

1. **New installation only** — run [001_gateway_usage.sql](001_gateway_usage.sql) once and provision the login password separately. Skip this step where the baseline exists.
2. Run [002_ledger.sql](002_ledger.sql). It checks the baseline and records both filenames atomically. Timestamps reflect first registration in the ledger and survive reruns.
3. Run [verify-isolation.sql](verify-isolation.sql) after deployment and after grant changes. A successful read-only transaction commits without an exception. If a check fails, stop deployment and have the administrator investigate. Do not broaden access or replay 001.

Only `sealbyte` belongs to this app. Vidlash’s legacy `public` objects and `avatars` bucket are off limits. The `gateleaf` and `vidlash` schemas are reserved. Do not change shared grants, authentication or storage settings.

The verifier checks catalog privileges without reading other applications’ rows. It skips PostgreSQL system schemas and extension-owned relations. It also rejects access to the reserved schemas and `CREATE` on `public`.
