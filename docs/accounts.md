# SealByte access

Production SealByte is restricted to approved Google accounts. Choose **Continue with Google** and use an address on the app’s allowlist. A successful Google login alone does not grant access. Email links, anonymous workspaces and recovery keys cannot open production review content.

## Approving accounts

Set `SEALBYTE_ALLOWED_EMAILS` in SealByte’s server-side production environment to the approved full email addresses, separated by commas or newlines. For example, `owner@example.com,reviewer@example.com`. Addresses are trimmed and compared without case sensitivity. Domains, wildcards, Gmail dot variations and plus aliases are not expanded. Add the exact confirmed address Google returns for the person being invited.

Production always requires the allowlist. A missing or empty list admits nobody; invalid entries prevent startup. The list is not sent to the browser. Update it through the deployment environment and release a new deployment so every application instance uses the new list.

A confirmed provider email is checked before SealByte creates a session and on every subsequent authenticated request. Removing an address from the deployed list blocks that account’s existing SealByte sessions. A rejected session is removed and its cookie cleared. Disabling Google also invalidates its existing sessions.

Approved users can open their Google-backed workspace, create and review evidence, sync drafts and join peer invitations. Sign-out revokes the current SealByte session only. Other apps using the same Supabase project retain their own sessions.

## Invitations and shared records

The allowlist controls admission to the app. Existing peer invitation and signed-report links remain record-specific: a recipient must first sign in with an approved Google account. A peer link grants one independent reviewer access to that review; it does not approve a new app account. Open the original private link after signing in if sign-in returns to review history.

Future onboarding links or keys should grant an approved Google identity admission explicitly, with expiry and one-use redemption. They must remain separate from peer invitations, report links and legacy recovery keys. This release does not issue new onboarding tokens.

Public **Verify report** and **Plans** remain accessible. Verification checks a supplied report and its signature; it does not expose private records. All private review reads, writes, drafts, peer joins and report-link retrievals require an approved account at the API.

## Existing work and sessions

The stable Google identity opens the same account workspace previously reached through email when Supabase links both identities to the same user. SealByte does not merge accounts by matching email addresses. Old email sessions are invalidated and old email callback URLs display Google sign-in guidance after removing their parameters.

Production no longer accepts guest cookies or recovery keys as permission to use the app. Their existing evidence is not deleted or automatically transferred. Record retention still applies. Arrange an authorized migration with the operator if older guest/key work must be preserved before expiry.

Review records remain available for 30 days. Download signed reports that must be retained. Deleting a review revokes its links but cannot recall exported copies. Automatic draft saving covers new reviews; a conflict requires reloading the latest copy. Provider consent is requested through Google.

## Shared Supabase setup

Set `SEALBYTE_AUTH_URL`, `SEALBYTE_AUTH_PUBLISHABLE_KEY`, `SEALBYTE_AUTH_METHODS=google`, and the approved-address list in the SealByte server environment. The provider client uses the publishable key, never a service key. Keep the management token outside deployed application configuration and browser code.

The exact Google return address is `https://sealbyte-app.vercel.app/auth/callback`, or the same path on the configured `APP_ORIGIN`. Leave the shared project’s site URL, email provider, email templates, SMTP settings, other app callbacks and registration trigger intact. SealByte does not use or edit the shared profile table.

The operator-only `scripts/auth-config.js` helper can compare or add this exact Google callback. Supply the project URL, expected `SHARED_AUTH_SITE_URL`, management token and optional `APP_ORIGIN`. Run without arguments for a read-only comparison; `--apply` adds only the missing callback after checking for concurrent configuration changes. It does not enable providers or alter email settings. Existing email callback entries may remain for compatibility; SealByte rejects email authentication locally.

The server uses the official Supabase SDK with a request-scoped PKCE client. The verifier is stored encrypted and bound to the initiating browser workspace for 15 minutes. It is consumed once. Admission requires an OAuth provider token and a verified Google identity whose email matches the confirmed account. Email-origin accounts with linked Google identities remain supported. Sessions issued before this check require a fresh Google login. The short-lived provider session is signed out locally even when the account is not approved. Provider access and refresh tokens are not sent to the browser or stored in SealByte sessions.

## Local development and verification

Local development without `SEALBYTE_ALLOWED_EMAILS` retains private guest/recovery workspaces for offline workflows. Setting the variable, including an empty value, enables the same restricted-access behavior as production. Production has no switch to restore unrestricted access.

Use headless tests for approved and rejected Google accounts, removed addresses, legacy email sessions, guest/key exclusion, public verification, callback cleanup, session persistence and local sign-out. Hosted acceptance must use an authorized Google account already on the allowlist. Do not focus or activate the user’s browser during automation.

For live test cleanup, sign out the test app session, remove temporary verifier material and preserve pre-existing shared users and their data. No shared account should be deleted merely to clean up an application login.
