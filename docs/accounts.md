# SealByte workspaces

The private workspace works without a provider login. Its browser cookie identifies the lead or peer. Before closing a private window, choose **Private session → Save workspace** if you need to return. This preserves the current review history and one unfinished new review. Save the recovery key in a password manager. Anyone who obtains that key can access the workspace. SealByte never emails this key.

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
