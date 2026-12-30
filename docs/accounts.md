# SealByte access

Private production workspaces require an approved Google account. Choose **Continue with Google** and use an address on the app’s allowlist. A successful Google login alone does not grant access. Email links, anonymous workspaces and recovery keys cannot open production review content.

## Owner setup and approving accounts

Set `SEALBYTE_OWNER_EMAILS` in SealByte’s server-side production environment to the initial owner Google addresses. Keep `SEALBYTE_ALLOWED_EMAILS` for initial approved members. Both accept complete addresses separated by commas or newlines, compared after trimming and lowercasing. Domains, wildcards, Gmail dot variations and plus aliases are not expanded. Use the exact confirmed address returned by Google. Initial configuration changes require a deployment; adding subsequent members does not.

Sign in as an owner and open **Owner**. Approve an exact Google address, optionally assign a pilot cohort, create an invitation, or revoke a member. The page shows current members, invitation status and the latest access audit entries. Owners are configured by the operator and cannot be revoked through the app. The owner role grants access management and aggregate measurements; it does not grant access to participants’ private evidence.

Production always requires approval. A new installation with no owners, initial members or stored approvals admits nobody. Subsequent approvals and revocations persist in the encrypted `access-directory` record. A managed revocation overrides initial member approval. A managed approval continues independently of the initial member list. Removing a bootstrap owner from configuration removes owner privileges; any separate managed member grant still has its own lifecycle. Use the dashboard to revoke member access. Unreadable access storage fails closed for authenticated requests. An absent directory is initialized from bootstrap configuration, so restoring storage must preserve its revocation history.

Every Google request checks current membership and its generation. Revoking an account invalidates all its current SealByte sessions; reapproving it requires a new Google login and cannot revive copied old sessions. Cohort changes do not invalidate sessions. Google provenance is checked during authentication, and disabling Google invalidates its existing sessions. Sign-out revokes only the current SealByte session, leaving other apps’ sessions intact.

Owner changes use the directory version. A stale tab receives 409 and must reload before resubmitting. A failed or ambiguous invitation-creation response must be handled by reloading and creating a replacement; the old raw link cannot be recovered. Account grants and revocation generations have no automatic expiry. The directory retains at most 500 stored accounts, 1,000 invitations and the latest 1,000 audit entries. Completed/expired invitation history older than 30 days is pruned when new links are created. Do not delete the access directory as routine cleanup: doing so would remove approvals, audit and revocation history.

## Invitations and shared records

Choose **Create invitation**, enter the recipient’s exact Google address, a cohort if needed, and a lifetime from 1 to 168 hours (72 by default). Copy and share the returned link privately. SealByte does not send invitation email. The raw admission token is shown only when created; storage contains its proof. Creating another invitation for the same address replaces its pending link. Revoking a member also revokes their pending invitations.

Admission links use `#welcome/TOKEN`. Opening one clears its token from the visible address and keeps it in that tab’s history entry. The link alone grants no access. Google must verify the exact recipient before the invitation and account grant are committed together. A wrong account does not consume the link. Expired, revoked, replaced and used links cannot be claimed. An already signed-in approved recipient can accept without another Google login.

Invitations default to **Getting started**, which explains submission, citation decisions, independent peer approval and report downloads. Progress comes from actual retained reviews; downloads are not tracked. The owner can instead select review history, a new review, or a specific existing review/peer/report link. The intended route is bound on the server before OAuth and restored after sign-in. External destinations are rejected. Cancellation or a wrong-account callback can be retried directly: the server retains a browser-bound continuation for 15 minutes, creates a fresh OAuth challenge, and rechecks the invitation. The raw admission token is not stored in browser storage. Expired continuations require reopening the original private link. Directory and invitation preview responses disclose destination categories only, never peer/report tokens.

### Peer invitations

A lead can name a peer’s Google email when submitting a review. The recipient signs in with that address to join the review. This invitation can admit a new reviewer without separate owner approval. Reviewer access lets the peer review assigned releases but does not let them create reviews. An unnamed peer link requires an already approved account. Private records, drafts and decisions always require workspace access.

### Shared reports

Anyone with a valid report link can read the signed edition and its cited excerpts without signing in. Treat the link as confidential. The lead can share for 3, 7 or 14 days, up to the review’s own expiry. Replacing or revoking a link stops future access through that link. Copies already downloaded remain with their recipients. The link does not grant access to the private workspace or full source documents.

**Verify report** and **Plans** are public. Verification checks a supplied report and its signature without opening any private records.

## Pilot measurements

Owners can open **Pilot aggregates** for aggregate retained review counts, current failures, edits/exclusions, analysis latency and elapsed time to signing, grouped by the current cohort. Participant counts mean distinct accounts that have signed in, including revoked accounts with retained records. The view does not return review titles, evidence, comments, tokens or participant identities. It does not measure active working time or per-review currency cost. Partial or capped coverage is disclosed. Download the aggregate CSV and use the [pilot runbook](pilot.md) and [worksheet](pilot-worksheet.csv) for baseline time, actual invoices and customer feedback.

## Existing work and sessions

The stable Google identity opens the same account workspace previously reached through email when Supabase links both identities to the same user. SealByte does not merge accounts by matching email addresses. Old email sessions are invalidated and old email callback URLs display Google sign-in guidance after removing their parameters.

Production no longer accepts guest cookies or recovery keys as permission to use the app. Their existing evidence is not deleted or automatically transferred. Record retention still applies. Arrange an authorized migration with the operator if older guest/key work must be preserved before expiry.

Review records remain available for 30 days. Download signed reports that must be retained. Deleting a review revokes its links but cannot recall exported copies. Automatic draft saving covers new reviews; a conflict requires reloading the latest copy. Provider consent is requested through Google.

## Shared Supabase setup

Set `SEALBYTE_AUTH_URL`, `SEALBYTE_AUTH_PUBLISHABLE_KEY`, `SEALBYTE_AUTH_METHODS=google`, and the bootstrap owner/member lists in the SealByte server environment. The provider client uses the publishable key, never a service key. Keep the management token outside deployed application configuration and browser code.

The exact Google return address is `https://sealbyte-app.vercel.app/auth/callback`, or the same path on the configured `APP_ORIGIN`. Leave the shared project’s site URL, email provider, email templates, SMTP settings, other app callbacks and registration trigger intact. SealByte does not use or edit the shared profile table.

The operator-only `scripts/auth-config.js` helper can compare or add this exact Google callback. Supply the project URL, expected `SHARED_AUTH_SITE_URL`, management token and optional `APP_ORIGIN`. Run without arguments for a read-only comparison; `--apply` adds only the missing callback after checking for concurrent configuration changes. It does not enable providers or alter email settings. Existing email callback entries may remain for compatibility; SealByte rejects email authentication locally.

The server uses the official Supabase SDK with a request-scoped PKCE client. The verifier and a separate retry continuation are stored encrypted and bound to the initiating browser workspace for 15 minutes. The verifier is consumed once even when the exchange fails. A retry uses a new verifier; it cannot reuse an authorization code. Successful authentication removes its continuation when storage is available, and the continuation expires independently. Admission requires an OAuth provider token and a verified Google identity whose email matches the confirmed account. Email-origin accounts with linked Google identities remain supported. Sessions issued before this check require a fresh Google login. The short-lived provider session is signed out locally even when the account is not approved. Provider access and refresh tokens are not sent to the browser or stored in SealByte sessions.

## Local development and verification

Local development without `SEALBYTE_ALLOWED_EMAILS` or `SEALBYTE_OWNER_EMAILS` retains private guest/recovery workspaces for offline workflows. Setting either variable, including an empty value, enables the same restricted-access behavior as production. Production has no switch to restore unrestricted access.

Use headless tests for owner/member boundaries, invitation lifecycle and races, storage outages, generation revocation, intended routes, aggregate isolation, approved/rejected Google accounts, legacy sessions, public verification and local sign-out. Hosted acceptance must use an authorized Google account already on the allowlist. Do not focus or activate the user’s browser during automation.

For live test cleanup, sign out the test app session, remove temporary verifier material and preserve pre-existing shared users and their data. No shared account should be deleted merely to clean up an application login.
