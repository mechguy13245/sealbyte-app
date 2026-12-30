# SealByte

[Open SealByte](https://sealbyte-app.vercel.app) · [Implementation plan](docs/plan.md) · [Evaluation](docs/evaluation.md) · [Signature verification](docs/verification.md)

SealByte reviews the evidence behind a software release. Give it an exact revision and authorized English-language release notes, test results or approvals. The embedded sentence transformer ranks passages for each question. Revision checks and rules for incomplete or contradictory statements turn the matches into a cited first draft. A reviewer can inspect the underlying passage, edit the interpretation, exclude it with a reason or ask the release owner for missing evidence.

The product assesses documentation. It cannot inspect a repository, discover vulnerabilities, prove that the submitted evidence is true, or certify the security of a release. Treat it as a review aid. Use nonconfidential records until access controls and processing terms are approved for your organization.

## Run locally

Use Node 22.16 or later in the Node 22 line. The initial build needs network access to install the locked packages and obtain the model. Later builds reuse verified weights.

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:3000`. The development server binds to loopback and serves the built app. Restart the build after changes. Development keys and records are stored under the ignored `.local` directory. Run one development process per storage directory.

### Workflow

1. Paste evidence first. Check suggested release details against the named line and edit them as needed. Document types organize the draft only. Start a review with up to eight distinct TXT, Markdown, JSON, CSV or PDF documents. Each source holds up to 60,000 characters and a review up to 150,000. A PDF is read in the browser: only its text is uploaded, code lines are removed, and a long report is split by page. Keep secrets, personal data, code and credentials out of uploads. Input filtering is incomplete.
2. Choose Light for release identity, validation and sign-off. Standard adds review scope, changes and open work. Besides ranking passages, the engine reads structured release evidence directly. It counts signer confirmations against the stated threshold, compares the reviewed commit with the release commit, and reports skipped checks and simulations that did not run. Follow citations to the original text. Check the full original if the model skipped any material.
3. Review the most important findings first. Open an explanation or copy the request for missing evidence. Adding a source rechecks all topics together. When you edit a finding, set its status (supported, evidence gap or conflict) and title. The signed report uses your verdict, not the AI draft's. Choose **Mark as resolved** only when the finding has supporting citations. The resolution note becomes the approved wording. Decide every observation. At least one must remain. Enter a lead name and, preferably, the peer's Google email, then send the one-use link privately. Naming the peer admits only that account as a reviewer, with no separate approval. The link expires within 24 hours.
4. The peer can request changes or sign the frozen edition. Once joined, that peer remains bound to the review. Both reviewers should independently confirm identity outside the app. The server signs the report with its issuer key. The names are self-reported.
5. Download the signed JSON, export a local PDF or issue a read-only link for 3, 7 or 14 days. Anyone with the link can read the signed edition without an account, so signers and delegates can open it on a phone. Verify the JSON using **Verify report** or the offline instructions. Revocation cannot recall downloaded copies. Reassessment starts with a new revision and fresh evidence and decisions.

Production requires an approved Google account to start or join reviews. Anyone can request access from the sign-in page or from sealbyte.org; owners approve or dismiss requests in **Owner**. Sign in to keep reviews and sync one encrypted new-review draft across devices. Signing out ends only this session. Reassessment drafts stay in the tab. Neither draft mode saves permission to share excerpts. Check **Review history** if you lose a submission response. Local development without an allowlist also supports temporary private sessions and recovery-key workspaces; these cannot open production review content.

The lead and peer can see the latest change request and up to 20 earlier requests. When you reopen a saved edit, **Restore AI draft** explicitly replaces your wording. The signed report omits private feedback and excluded items.

An HttpOnly cookie identifies the current session. Sign in again with the same approved Google account to restore its workspace. Owners can approve or revoke Google accounts and create single-use, email-bound invitations in **Owner**. **Getting started** shows actual review progress; **Pilot aggregates** shows aggregate retained results by cohort. See [account setup](docs/accounts.md) and the [three-team pilot runbook](docs/pilot.md). Each workspace can hold 30 reviews you lead and 60 peer assignments in history. When peer history is full, joining replaces its oldest signed entry. The original record remains available by direct link until deletion or expiry. If all 60 assignments are unfinished, complete one before joining another. Each network can make 50 creation, run or recheck requests per UTC hour. Account actions have a separate allowance of 12 attempts per network each hour. Verify reviewer identity and processing terms before handling client evidence.

### Offline CLI

After `npm run weights`, run `node scripts/audit.js release.json` or pipe JSON to stdin. Include the same title, revision, mode and documents as in [the interface](docs/interfaces.md). Each document has a name and text. The CLI writes an unsigned draft to stdout without storing the record or calling a remote editor.

## How it works

- [Model runtime](lib/model.js) uses the quantized [Xenova all-MiniLM-L6-v2 model](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/751bff37182d3f1213fa05d7196b954e230abad9) and its tokenizer, based on [sentence-transformers/all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) under Apache 2.0. [Build script](scripts/weights.js) pins and checks SHA-256 for all fetched model assets. ONNX Runtime performs CPU inference in the server process. The model is an embedding model. Draft language comes from evidence-specific rules and selected passages.
- [Evidence engine](lib/engine.js) keeps exact source spans and compares release identifiers, outcomes and scope. Reviewers should check context, omissions, ambiguous language, older revisions and unrelated test suites. [Evaluation notes](docs/evaluation.md) explain the limits.
- [Service](lib/service.js) saves the input before inference and claims a two-minute lease using conditional writes. Retrying a completed run cannot overwrite a draft. A failed model run has no findings. The lead can resume an interrupted run from history. Each review allows up to four attempts.
- [Storage](lib/storage.js) uses authenticated encryption and a private Vercel Blob store. Review, draft and session access expires after 30 days. The encrypted access directory preserves account grants and revocations without an automatic expiry. Hosted storage uses whole-day TTLs, so encrypted bytes may persist for an additional day plus provider cleanup time. Local expiry cleanup runs at startup and hourly while the server is running. Manual deletion removes the saved review and revokes its links. Minimal rate counters expire separately.
- [Review and approval](lib/review.js) validates citation text again before issuing a signed report. Client links show approved content, cited excerpts and approval details. Exclusions, private comments and full source files stay out of the report.

## Deployment

Use the GitHub-connected Vercel project with Node 22 and the Vite preset. Production follows the public repository's main branch. GitHub Actions runs verification on pushes and pull requests. Git deployment and CI run independently. Previews have no access to production evidence.

Configure production secrets in the hosting environment. Never commit values or put them in client variables.

| Variable                                                   | Use                                                                                                               |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| APP_KEY                                                    | 32 random bytes encoded as base64 for encryption and session derivation                                           |
| SIGNING_KEY                                                | Base64 of the issuer's Ed25519 PKCS8 private PEM                                                                  |
| BLOB_READ_WRITE_TOKEN                                      | Token for the project's private Vercel Blob store                                                                 |
| APP_ORIGIN                                                 | Override the canonical HTTPS origin if using a custom domain                                                      |
| INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY                  | Optional background recovery. Sync the signed endpoint at `/api/inngest` after provisioning Inngest               |
| MASTRA_GATEWAY_API_KEY, MASTRA_PROJECT_ID and MASTRA_MODEL | Optional project-scoped Mastra Gateway key, expected project UUID and model such as `anthropic/claude-sonnet-5.5` |
| SEALBYTE_DATABASE_URL and SEALBYTE_DATABASE_CA             | Restricted Supabase pooler URL and trusted database CA in PEM format. Required for hosted Mastra requests         |
| SEALBYTE_AUTH_URL and SEALBYTE_AUTH_PUBLISHABLE_KEY        | Server-side Supabase project URL and publishable key. See [account setup](docs/accounts.md)                       |
| SEALBYTE_AUTH_METHODS                                      | Set to `google` after verifying the Google callback. Email sign-in is not supported                               |
| SEALBYTE_OWNER_EMAILS                                      | Bootstrap owner Google addresses; owners manage admission and aggregate pilot measurements                        |
| SEALBYTE_ALLOWED_EMAILS                                    | Bootstrap member addresses; later approvals and revocations are managed in the app                                |
| MASTRA_DAILY_LIMIT                                         | Maximum paid request attempts per UTC day across all instances. Defaults to 100                                   |
| AI_MODEL and AI_GATEWAY_API_KEY                            | Legacy Vercel AI Gateway configuration, used only when Mastra is unconfigured                                     |

Keep recovery copies of keys in an access-controlled secret manager. Changing APP_KEY makes existing records unreadable. Archive trusted public keys before rotating the signing key.

### Optional AI review

**External excerpt selection** can choose a quote from competing candidates. **AI evidence review** additionally authorizes comparing up to 18 passages of at most 350 characters each across sources with the preliminary topic results. A short document may fit in an excerpt. Both require explicit consent. Review and critique use a single bounded Mastra request. Server checks restrict the model to offered passages, validate quoted phrases, and preserve adverse outcomes. A model may flag a missing link to a revision. Check the original sources before accepting or editing. An invalid individual suggestion leaves the local finding in place. Gateway or malformed response failures stop the run. A failed recheck preserves the earlier draft.

Follow [the database instructions](db/README.md) for the migration ledger and read-only isolation check. On a new installation apply [the database migration](db/001_gateway_usage.sql) once with a project administrator account. Assign a new random login password to the dedicated `sealbyte_app` role through an authorized database client. Use that role in the runtime pooler URL, with the Supabase project reference after the username and port 6543. Keep the schema private. Never deploy the administrator URL. Install the [Supabase CA](https://supabase.com/docs/guides/platform/ssl-enforcement) as a multiline environment value. TLS certificate and host verification stay enabled.

Supply a project key for [Mastra chat completions](https://mastra.ai/docs/mastra-platform/gateway/api/chat-completions). SealByte checks the returned project header and validates each structured selection against its offered quotes. The platform management token is unnecessary. A partial configuration disables the editor. Each review requires explicit consent to its model and gateway. Changing the project, model or gateway blocks retries of previously authorized reviews.

The private Supabase table stores a UTC date, attempts, completed JSON responses and aggregate token counts. It never receives review content or user identifiers. A request reserves capacity before transmission. Provider failures consume their reservation. A database outage or exhausted allowance stops external selection. Built-in analysis, reading records and signing do not depend on the gateway or database. The daily cap counts requests and does not guarantee a fixed currency budget.

### Recovery

The interactive path works without an external job service or model API. If Inngest is enabled, the event contains a random review identifier. After three minutes it checks for a queued or abandoned built-in run. It checks a busy lease once more two minutes later. Recovery skips completed, failed and external-editor runs. Scheduler delivery is best effort.

## Verification

See [real-data methodology and first-run results](docs/evaluation.md) before interpreting the scores. Each evaluation is specific to its selected excerpts.

```sh
npm run check
npx playwright install chromium --only-shell
npm run test:browser
```

The first command lints, builds, runs unit and service tests, and evaluates the real public development corpus against the pinned model. Browser tests use isolated temporary storage and separate sessions for the lead, peer and reader. They exercise real inference, interrupted requests, keyboard and touch interactions, peer return and sign-off, downloads, tampering, revocation, reassessment and deletion. All three engines test direct PDF export. Screenshots stay in the ignored test-results directory. No customer data is included.

For a cross-browser release check, install Firefox and WebKit alongside Chromium and run all three engines.

```sh
npx playwright install firefox webkit
npm run test:browser -- --browser=all
```

The suite uses axe-core on ten workflow screens and checks for clipping with long identifiers at widths from 320 to 1440 pixels. These checks do not replace screen-reader testing or tests on physical devices. Expiry tests move only the deadline in the temporary record. The network test drops a request before inference, then drops the response after inference to check recovery without duplicate work.

After the GitHub push, match the production Git revision in `/api/work` to the GitHub commit. Use authorized public excerpts for live review and deletion checks. Test the complete two-reviewer signing flow in isolated storage. Never issue a real signature on behalf of a public project. Copy the original invite or report using the lead's **Copy link** button. Opening the link removes the secret from the address bar to keep it out of print headers. Reload and browser history use the private link stored in that tab's history entry.
