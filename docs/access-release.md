# Owner access release handoff

Prepared on 19 December 2026. The release adds durable approved-account administration, expiring email-bound Google invitations, recoverable sign-in continuations, real-record onboarding, and private pilot aggregates/CSV. [Account operations](accounts.md), [API contract](access-contract.md), and [pilot runbook](pilot.md) describe the delivered behavior.

## Configuration and publication

`SEALBYTE_OWNER_EMAILS` has been added as a sensitive production variable using the existing approved bootstrap Google account. Vercel confirmed the variable's production target and sensitive type; sensitive values are redacted on read-back. Local configuration is ignored by Git and mode 600. Existing Google methods and initial member configuration were preserved. No shared Supabase Auth setting, SQL table, callback allowlist, or other app configuration changes are required.

The first authenticated owner request reads current membership; a successful new sign-in or management change creates the encrypted `access-directory` lazily. There is no database migration. This document deliberately has no automatic expiry: approvals, revocations and generations must outlive 30-day review retention. Preserve it during backup and recovery. Existing Google sessions with validated provenance use generation zero until a member's access changes. Old email and unvalidated-provider sessions remain invalid.

The existing verified live revision is `932a57ecdd8e782718304ff9bfcc02f004d324d5`. Publication of this release belongs to the already coordinated **20 December 2026, 18:15 IST (12:45 UTC)** continuation after the free deployment quota resets. Check for an existing Git deployment of the final main SHA before creating any deployment. Do not start duplicate deployments, upgrade billing, or change account/repository visibility. This preparation does not establish that the new release is live.

## Validation

`npm run check` passed after the workflow corrections: lint, production build, all 301 Node tests, the 39-label legacy evaluation and the 333-label development evaluation. `npm run test:browser` passed all 108 browser tests in headless isolated contexts. The final DemoShop lifecycle also passed on Chromium, Firefox and WebKit, with three additional consecutive Firefox passes. The checks include:

- Owner/member/guest API boundaries; exact confirmed Google recipient binding; expiry, replacement, revocation and single-use invitation consumption.
- Concurrent conditional directory updates and callback claims; rollback of staged sessions and OAuth challenges after storage failures; old sessions remaining invalid after reapproval.
- Temporary owner promotion/sign-in/removal preserving independent managed approvals and revocations.
- Direct retry after Google cancellation and wrong-account failure, without reopening the original link; server-authoritative routes, browser isolation and continuation expiry.
- Complete restricted workflow using the official SDK with an isolated local provider: owner invitation, invited lead onboarding, real built-in inference over public evidence, citation decisions, separate approved Google peer, signing, JSON/PDF downloads, and private owner cohort totals.
- Real report-reader admission, mobile/keyboard checks, stale/ambiguous owner writes, CSV formula neutralization, retained/current-state aggregate semantics and bounded partial coverage.
- Existing evidence, review, recovery, public verification, draft, export and inference regressions.
- The exact fictional DemoShop case: versioned test evidence and qualified counts, pending approval without invented refusal, unresolved placeholder statuses, and preservation of failed tests beside pending results. The full browser lifecycle covers saved edits/exclusions, peer return/resubmission/signing, PDF/JSON verification, sharing/revocation, aggregate deduplication and deletion.

Two independent reviews identified owner-state preservation and OAuth retry context loss. Both were fixed and covered by regressions. A final focused review of those changes found no blocking issue. Local provider tests verify application integration; they do not substitute for checking the new hosted revision after publication. Real Google sign-in on the prior live Google-only release was already verified.

A subsequent manual DemoShop trial exposed interpretation defects despite those earlier passing suites. The engine fixes and 71 real-model context regressions are described in [evaluation notes](evaluation.md#demoshop-workflow-regression-19-december-2026). Independent review also identified grouping, foreign-version, provisional-decision, Markdown-placeholder and zero-pass edge cases; these were corrected and included in the final checks. No new environment variable, database migration, provider setting or model download is required for this correction.

## Hosted acceptance after READY

1. Match the deployment's Git SHA and `/api/work` revision to final main. Confirm the anonymous response offers only Google, denies private access, exposes no directory, and keeps public verification/plans usable.
2. Use an authorized Dia tab strictly in the background. Open one with `open --background -a Dia` if needed; never activate the browser, change the user's active tab or open the normal Google popup. Complete Google only with the already authorized account/session. Any account-owner verification must wait for the user without changing focus.
3. Confirm the bootstrap account sees **Owner**, can load the directory, and retains its private account workspace after reload. Confirm no email control or recovery-key access appears in production.
4. Create a short-lived admission invitation for that same authorized account with destination Getting started. Check the scrubbed welcome route, accept as the signed-in recipient, and verify accepted status and rejection on reuse. Create and revoke a second short-lived invitation to verify hosted conditional management writes. These self-acceptance checks test hosting without inventing another Google identity or sending mail.
5. Open Pilot aggregates and export CSV. Confirm correct retained/current-state scope and no evidence, document titles, participant emails, tokens or fabricated currency costs in the aggregate payload/export. Do not publish the owner's actual measurements.
   Run the fictional DemoShop notes from `test/demoshop-journey.spec.js` with Standard review and external processing off. Expect six topics, three supported, the versioned 12-test citation, pending approval and an unresolved open-work finding. Remove this hosted test review afterward. Do not reanalyze or sign existing user reviews as part of publication.
6. Sign out the test app session and close only the QA tabs created for this test. Preserve shared identities and existing records. Accepted/revoked test invitation audit entries are intentionally retained; do not delete the access directory to erase them.
7. Record exact READY SHA and hosted outcomes in the coordinated release report. A successful deployment alone is not a completed hosted acceptance run.

Real three-team recruitment, baseline timing, invoices and feedback require actual participants. The included runbook and blank worksheet are ready; no customer pilot or outcomes have been fabricated.
