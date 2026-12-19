# SealByte workspaces

The private workspace works without a provider login. Its browser cookie identifies the lead or peer. To return later, open **Sign in** (or **Private session** when providers are disabled) and choose **Save workspace** before closing a private window. This preserves the current review history and one unfinished new review. Save the recovery key in a password manager. Anyone who obtains that key can access the workspace. SealByte never emails this key.

## Sign in with an enabled provider

Choose **Sign in**. Use **Continue with Google** or **Sign in with email**. Email sends a one-time link. Open it in the browser profile that requested it within 15 minutes. The newest request replaces the previous one. If a mail client opens links inside its own browser, use the original browser instead. You can correct a mistyped address from the confirmation screen.

Signing in opens a separate workspace. Private reviews stay with the current browser. A confirmed Supabase account can reopen its reviews through either method when Supabase links both identities to the same user. SealByte never merges accounts by matching email addresses. **My workspace → Sign out** ends only this SealByte login.

## Recovery and expiry

- Choose **Use a recovery key** in another profile to recover your saved workspace. Work from the other profile stays separate. If you use a shared computer, sign out when finished.
- A key lasts 30 days from creation or replacement. **Replace recovery key** invalidates the old key and its other sessions. Each review retains its original expiry. The current draft expires 30 days after its last successful save. Losing both the key and all active sessions ends access.
- **Sign out** revokes the current SealByte session. It leaves the evidence and approved reports available until expiry or deletion. Clear unfinished intake with **Clear draft**. A lead can delete each review to revoke its links and remove the private record, including its peer's access. Exported copies cannot be recalled.
- Automatic draft saving covers new reviews only. The request queue serializes writes and checks the last server version. On a conflict, preserve your unsaved edits separately and reload. No browser storage receives the source texts, sharing preferences or recovery key. Provider consent is always a fresh choice.
- An account or key proves access to a workspace. Confirm the two reviewers' identities separately. Sharing one key with both reviewers defeats independent review.

## Hosting with shared Supabase Auth

Keep the existing project site URL, providers, existing callbacks and other apps' tables under the shared administrator's control. Production uses the restricted `sealbyte_app` database login only for aggregate usage. [Schema checks](../db/README.md) cover that login. The sign-in client uses a publishable key, never a service key. A project-wide registration trigger can run on first sign-in. SealByte neither depends on nor updates its profile rows.

Set `SEALBYTE_AUTH_URL` to the HTTPS project URL and `SEALBYTE_AUTH_PUBLISHABLE_KEY` to its publishable key. Leave `SEALBYTE_AUTH_METHODS` unset until the corresponding redirect and provider are ready. The app exposes only explicitly enabled methods. The administrator must approve the following **additions** before enabling them.

| Method   | Redirect                                        | What the project must support                                                                                                                                                                            |
| -------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `google` | `https://sealbyte-app.vercel.app/auth/callback` | Google sign-in with a PKCE authorization code returned to SealByte                                                                                                                                       |
| `email`  | `https://sealbyte-app.vercel.app/auth/confirm`  | Both first-login and returning-user emails must honor the requested redirect and return a PKCE code. The standard Supabase ConfirmationURL supports this flow. A fixed link to a different app does not. |

For a custom origin, change both exact URLs. Enable one verified method at a time or set `SEALBYTE_AUTH_METHODS=google,email` once both work. Release via the GitHub integration. No shared Auth configuration is changed at startup or during a migration.

The server stores a single PKCE verifier in encrypted storage, bound to the initiating private workspace for 15 minutes. A later sign-in replaces that attempt. Open the latest email link in the initiating browser. Callback pages strip the URL before exchanging the code. SealByte requires a confirmed identity from the provider, consumes the verifier once and signs out the provider session locally. It never sends provider tokens to the browser. A pseudonymous identifier derived from the provider user ID and project scopes the workspace. Email is retained only in the encrypted account session. Signing out locally leaves other applications' sessions intact.

To verify the integration use an authorized test identity, an independent browser profile and a public release document. Verify the callback host, cross-device history, session-local sign-out, expired links, and that the other apps' sign-ins still work. Never use a real client or issue an approval in the customer's name for testing.

Before removing a test identity, clear its drafts, delete its test reviews, and sign out every test browser profile. SealByte sessions are independent of Supabase sessions; deleting the provider identity or disabling a provider does not revoke an existing SealByte login. Verify cleanup of any rows created by the shared signup trigger. Preserve identities that existed before the test.

## Operator preflight for the shared project

The [configuration helper](../scripts/auth-config.js) uses the [Supabase management API](https://supabase.com/docs/reference/api/v1-update-auth-service-config). Run it locally with the production `SEALBYTE_AUTH_URL`, the exact existing `SHARED_AUTH_SITE_URL` and a short-lived management token supplied through `SUPABASE_TOKEN_FILE` or `SUPABASE_ACCESS_TOKEN`. Keep the token outside application configuration and version control. A database password and a project secret key do not grant management API permissions.

The helper targets `https://sealbyte-app.vercel.app`. For a custom `APP_ORIGIN`, update the helper's origin before running it so its callback URLs and email-template condition match the deployment.

1. Run `node scripts/auth-config.js` for a read-only comparison. Confirm that the other owners expect the current site URL and that Google, email and confirmation are already enabled.
2. With authorization, run `node scripts/auth-config.js --apply`. The helper adds only missing exact return URLs. For a legacy template that sends a token hash to the shared Site URL, it wraps the previous content in the fallback branch. Only an exact match for SealByte's email return address uses the new confirmation link. Standard templates stay in place. The helper saves the prior changed fields privately under the operator's home directory and checks for concurrent changes before updating.
3. Confirm the provider redirects in a real login. Test email to an authorized mailbox. The [default Supabase SMTP service](https://supabase.com/docs/guides/auth/auth-smtp) limits delivery to organization members. Establish production email delivery before promising sign-in for outside customers. Leave unrelated SMTP configuration intact.
4. Enable verified methods with `SEALBYTE_AUTH_METHODS` in the production deployment environment. Release through GitHub. Test both callbacks in a clean browser and check VidLash independently. If a shared setting needs rollback, disable the affected method in SealByte first. Restore only the previous fields after checking for intervening edits. Keep all other project configuration unchanged.

The [browser tests](../test/provider-journey.spec.js) exercise the real SDK against an isolated local provider, including cancellation, one-time codes, email throttling, mobile use and sign-out across profiles. They do not confirm hosted email delivery or Google consent.
