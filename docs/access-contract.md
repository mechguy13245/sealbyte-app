# Owner access and pilot release contract

Implemented application contract. All endpoints use the existing `/api/work` JSON transport, same-origin checks and workspace scope. Shared Auth settings remain unchanged.

## Admission and owner access

`SEALBYTE_OWNER_EMAILS` contains bootstrap owners; `SEALBYTE_ALLOWED_EMAILS` retains initial approved members. The app stores subsequent approvals, revocations, invitations and audit entries in its encrypted private storage. Explicit revocation overrides initial member approval. Bootstrap owners cannot be revoked through the app. All identities still require verified Google authentication. A membership generation prevents a revoked session becoming valid again after reapproval.

`list` keeps its existing fields and adds `access.role: 'owner' | 'member' | 'reviewer' | null` and `access.owner: boolean`. It never includes the member directory for ordinary users.

Owner-only actions:

- `accessList` → `{version,members,invitations,audit}`. Member fields: `{email,role,status,cohort,source,updatedAt,lastSignInAt?}`. Status is `approved` or `revoked`; source is `bootstrap` or `managed`. Invitation fields: `{id,email,status,cohort,createdAt,expiresAt,acceptedAt?,destination}`; status is `pending`, `accepted`, `revoked` or `expired`. Audit fields: `{id,action,actorEmail,targetEmail,createdAt,invitationId?}`. No raw invitation tokens are returned here.
- `approveAccount {email,cohort?,version}` → `{updated:true}`.
- `revokeAccount {email,version}` → `{updated:true}`. This also revokes that address's pending invitations.
- `createInvitation {email,cohort?,expiresInHours,returnTo?,version}` → `{id,url,expiresAt}`. Allowed lifetime: 1–168 hours, default 72. A new invitation replaces any pending invitation for the address. The raw token appears only in this response. Links are copied and shared manually; the app does not send email.
- `revokeInvitation {id,version}` → `{updated:true}`.
- `pilotSummary` → the bounded aggregate described below; no participant evidence or document titles.

All management mutations require the directory version from `accessList`; stale updates return 409. Owners reload after successful changes. Approved accounts do not gain access to anyone else's private review data.

## Invitation and callback routing

Admission links use `/#welcome/TOKEN`, distinct from peer `#invite/ID/TOKEN` and report links. Scrub the token from the visible address into the history entry, following the existing private-route convention.

- `invitationInfo {token}` is public → `{available:true,expiresAt,destination}` for a live pending invitation. The destination is a route category only (`onboarding`, `new`, `history`, `review`, `invite` or `report`). Missing, expired, replaced, revoked or consumed tokens return a generic 403; no target email is exposed.
- `authStart {method:'google',invitation?,returnTo?,resume?}` binds the invitation and local destination to the server-side challenge. `authFinish` ignores client-supplied invitation/destination changes and returns `{signedIn:true,returnTo?}` from that challenge. An invited account must exactly match the verified Google address before admission is consumed. Wrong-account attempts leave the invitation usable by its intended recipient. After cancellation or a failed callback, `resume:true` creates a fresh challenge from the same browser’s unexpired server continuation; it ignores client replacement invitation/destination fields and revalidates the pending invitation. Continuations expire after 15 minutes and contain only the invitation proof, safe destination and flow identifier, never the raw admission token.
- `acceptInvitation {token}` is available to a signed-in approved Google account and returns `{accepted:true,returnTo}` after the same checks. The UI uses this instead of a second login for an already signed-in recipient.
- Default admission destination is `onboarding`. Other permitted destinations are `new`, `history`, `review/UUID`, `invite/UUID/TOKEN`, or `report/UUID/TOKEN`. Reject external URLs and malformed routes. Standard Google sign-in preserves a valid requested private route across the callback. The server remains authoritative.

The onboarding screen explains evidence submission, citation review, independent approval and report download, with progress derived from the person's actual retained reviews. It links directly to a new review or existing work. It does not invent completed steps or sample customer records.

## Pilot measurement

Members and invitations may carry an optional cohort label of at most 80 characters. Owners can use three distinct labels for the first customer teams. An owner's pilot view shows only aggregate retained review metrics by cohort, and can export those aggregates as CSV. Keep account controls and pilot metrics accessible on mobile and by keyboard.

`pilotSummary` returns `{generatedAt,retentionDays:30,coverage:{participants,records,incomplete,limit},totals,cohorts}`. Each cohort is `{name,participants,...totals}`. Totals fields: `{reviews,signed,failed,external,edits,exclusions,meanAnalysisMs,meanCompletionMs,costUsd:null}`. Latencies use actual stored timestamps/metrics; no fabricated zero costs. Explain that model billing is not available per review and actual invoices must be recorded in the pilot worksheet. Scope totals to retained records and disclose truncation/partial coverage.

Real customer recruitment and feedback require actual participants. The release includes a three-team pilot runbook, worksheet, interview prompts, success criteria and tested product flows, without fabricating a customer pilot.

## Storage and limits

The encrypted `access-directory` document uses conditional writes and `expiresAt: null` for durable grants and revocation generations. It contains a numeric version, member rows, invitation proofs and audit entries. Limits are 500 stored accounts, 1,000 invitation rows and the latest 1,000 audit entries. Expired/completed invitation history older than 30 days is pruned when creating links. Raw invitation tokens and provider tokens are never stored. Peer/report destinations remain encrypted; only their route categories appear in directory/preview responses. Management and invitation requests have separate limits of 120 per network per UTC hour, independent of login and inference limits.

## Open access for reviewers and readers

The release record is for people outside the workspace: multisig signers, governance delegates and the peer who checks the lead's work. These paths need no owner approval.

- **Signed report links.** `shared {id,token}` is public. The 32-byte link token is the reader's access to the signed edition only; it never opens the review, its evidence or private decisions. `share {id,version,days?}` accepts 3, 7 or 14 days (default 3), bounded by the review's retention. Replacing or revoking a link invalidates the previous one. Public reads are limited to 120 per network per UTC hour.
- **Peer reviewers named by the lead.** `submit` accepts an optional `peerEmail`. When that address is not already approved, the response adds `peer: {admitted:false,email,url,expiresAt}`. The URL is a one-use `#welcome/TOKEN` admission link bound to that address. It returns to the review's `#invite/ID/TOKEN` and expires with the peer invitation, within 24 hours. An already approved address returns `peer: {admitted:true,email}`. A lead may create 10 peer admissions per day. The lead's own address is rejected. Claiming the link grants role `reviewer` with source `peer`; a reviewer can join and sign reviews they are invited to but cannot `create` reviews. An owner's `approveAccount` upgrades a reviewer to a member. A peer admission never downgrades an existing grant. `invitationInfo` adds `kind:'peer'` and `invitedBy` for these links. `accessList` shows reviewers with `role:'reviewer'`, `source:'peer'`, and peer invitations with `kind:'peer'` and `invitedBy`. `list` adds `access.reviewer: true` for reviewer accounts.
- **Access requests.** `requestAccess {email,name,organization?,topic?,note?}` is public from the app and, with CORS, from origins in `SEALBYTE_WEBSITE_ORIGINS` (default `https://www.sealbyte.org,https://sealbyte.org` when hosted). Cross-origin requests may use no other action and carry no cookies. The response is always `{requested:true}`. It never reveals whether an address is approved or has asked before; approved addresses are not stored. A repeated pending request updates the existing entry. Requests are limited to 10 per network per UTC hour and 500 pending entries. `accessList` adds `requests: [{id,email,name,organization,topic,note,source,status,createdAt,updatedAt}]`, newest first. `approveAccount` and `createInvitation` settle pending requests for that address. `dismissRequest {id,version}` dismisses one.
