# SealByte · AI-first implementation plan

The product starts with a model run. A reviewer supplies release evidence and confirms the suggested revision before analysis. The engine organizes that evidence, identifies gaps in the record, and drafts an assessment. Human reviewers decide which statements can be signed. Every draft statement must lead back to an actual source excerpt.

The original engine brief calls for bounded jobs, machine-collected evidence, critique, human disposition, peer review, a report hash, fix review and measured performance. This implementation applies those requirements to documenting software releases, including Solidity releases. Inputs are audit notes, change records, test summaries and release sign-offs. It does not execute code, retrieve repositories, discover vulnerabilities or produce exploit proofs. A signed evidence assessment cannot certify software safety.

## Execution order and acceptance criteria

1. **Start fresh.** Record the previous main revision, inventory project-specific artifacts and create an orphan history. Preserve the existing Vercel project, GitHub link, protected secrets and the separate public website. Publish the replacement only after verification. Remove superseded app deployments, obsolete run artifacts and local history after acceptance.
2. **Package the inference runtime.** Pin a pretrained sentence transformer and verify the downloaded files against SHA-256. Compute embeddings in the application runtime. A model load failure must stop the run. Log the model, version, input count and elapsed time. Restrict outbound generation to explicit permission for nonconfidential material. Test the path without cloud credits.
3. **Build the AI review engine.** Segment and index release documents. Compare their statements with the questions an auditor needs answered. Rank relevant passages, deduplicate, preserve conflicting statements, and draft cited observations plus follow-up questions. Restrict model output to known citations. Use only supported source statements and explicitly label uncertainty. Check against positive, negative, repeated and adversarial examples.
4. **Checkpoint the work.** Persist a bounded immutable evidence snapshot before inference. Recover interrupted runs without duplicate work. Use encrypted private storage, per-record conditional writes, a run lease, scoped access and retention limits. Keep document text out of logs and the public site.
5. **Require human decisions.** A named lead accepts, corrects or excludes each AI observation and freezes a draft. A second reviewer on a separate identity checks that exact revision with its citations, may return it, and signs only after all decisions are resolved. Bind the signature to the final report. Subsequent reviews of changes must reference the prior release without carrying forward approvals.
6. **Make the model output the workspace.** Start with real evidence entry. Show progress, citations, review actions, recovery states, independent review and verification. Provide a private read-only share for an approved edition. Never generate fake clients, trust scores or example reports for a new user.
7. **Measure and test.** Use real inference against a nonconfidential evaluation corpus. Test missing evidence, invalid output, privacy, retries, change review, two browser identities, stale approval, signature verification and altered downloads. Verify production routing, desktop and narrow mobile layouts, keyboard flow and accessible controls. Keep any automated evaluation claims limited to the tested task.
8. **Publish through GitHub.** Keep an incremental, tested commit history on main. Vercel receives the code only via the native Git integration. Match the deployment revision to GitHub, test with genuine public release records and verify cleanup. Never sign for a customer during testing.

## Working with a release

1. Paste or upload the original records. Check each suggested title, revision and document type against its source. Save the workspace before leaving if you need to recover the encrypted draft. See [workspace access](accounts.md) for retention and sign-in prerequisites.
2. Run the built-in review. For authorized material, opt into a second assessment over selected passages and preliminary findings. The server checks every proposed citation and preserves contradictory and adverse evidence.
3. Inspect the highest-priority gap, request the missing record and attach the response. Recheck all topics and confirm any changed findings. Keep the earlier draft available if rechecking fails.
4. Send the reviewed edition to a peer. Export the signed JSON for verification and the PDF for reading. Check that private comments and excluded evidence stay out of both.
5. Compare [first-run evidence scores](evaluation.md) with later regression checks. Record misses, unsupported claims, quotation accuracy, latency and metered model use separately.

## Operating boundary

The default inference path processes evidence inside the server. A free external model or a developer login is not a confidentiality guarantee. Do not send client data to a third-party model without approved processing terms and explicit authorization. Built-in inference and private storage must work independently of email, external billing and external job activation. Review identities and signatures document the review workflow. A real client engagement also requires independent confirmation of reviewer identity, data-processing approval and a staffed signatory.
