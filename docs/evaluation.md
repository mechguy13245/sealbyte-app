# Evaluating evidence review

Run the following commands from the project root with Node 22 and the locked dependencies installed.

```sh
npm run weights
npm run evaluate
npm run evaluate:full
node scripts/benchmark.js --replication
```

The default benchmark uses [65 real development cases](../evaluation/development.md). The full run adds [36 withheld records](../evaluation/holdout.md). The replication command includes [30 more releases](../evaluation/replication.md), bringing the total to 131. The evidence and labels are kept separate from model inputs. The runner rejects duplicate cases, shared revisions, source URLs and excerpts across splits. Citation checks require a literal match in the indicated source. An exact quote can still be misinterpreted.

## First independent run

[The original measurement](../evaluation/first-run.json) was preserved at the first release of the filtered corpus on 19 December 2026. Seven overlapping records were replaced before any scoring. Input labels were prepared independently of the implementation. They are judgments on the excerpts, without independent confirmation from the publishers. These cases do not measure release safety, real customer performance or legal audit readiness.

| Group              | Correct topic decisions | Fully matched reviews | Unsupported claims of support | Exact citations |
| ------------------ | ----------------------- | --------------------- | ----------------------------- | --------------- |
| Development        | 333 / 333               | 65 / 65               | 0                             | 136             |
| Initially withheld | 134 / 156               | 16 / 36               | 0                             | 50              |

The withheld sample had 65 supported findings and 91 gaps. The engine classified 43 supported findings correctly and missed 22. Support recall was 66.2%. Zero contradictions were labeled, so conflict recall and precision are undefined. Measured local inference p50 and p95 on the withheld cases were 249 and 1,133 ms. Machine load, cold starts and documents affect these values. No external generation or provider fees were involved. Local compute cost was not metered.

Subsequent runs on these 101 records are regression checks. Only the first run of new blinded cases measures performance before learning from those labels.

## Independent replication

A second reviewer prepared [30 further cases](../evaluation/replication.md) from 16 hosts, excluding all earlier source URLs, excerpts and revisions. These are agent labels, without human adjudication. On the [frozen first run](../evaluation/replication-first-run.json), 113 of 141 topic decisions matched and 9 of 30 reviews matched in full. The model found 29 of 57 supported findings, marked 28 as gaps and mislabeled zero gaps as supported. All 42 citations were literal excerpts. Missing formats included compact CI exports, vote-result language and repository boundaries.

This score describes a different mix of sources from the initial withheld set. Neither score estimates population accuracy. The two fresh samples had no labeled conflicts. Later changes to readers were informed by those cases. Use `node scripts/benchmark.js --replication` for a retrospective check across all 131 releases. Future release assessments need new labels frozen before testing.

## Comparing built-in and hosted review on 19 December 2026

The [paired results](../evaluation/paired-2026-12-19.json) cover 20 of the public records above. Both paths used identical excerpts and the application at [cf2a43b](https://github.com/mechguy13245/sealbyte-app/commit/cf2a43bc223c2281d850a8e0fc44f292a84170ca). All 12 development and eight replication records had been seen during development. Use this run to check what changes when a reviewer opts into a second opinion.

| Review path                            | Matched topics | Fully matched reviews | Supported findings recovered | Gaps called supported | Literal citations |
| -------------------------------------- | -------------- | --------------------- | ---------------------------- | --------------------- | ----------------- |
| Built-in                               | 90/90          | 20/20                 | 37/37                        | 0                     | 44                |
| Built-in plus Mastra Claude Sonnet 5.5 | 83/90          | 13/20                 | 30/37                        | 0                     | 46                |

The hosted review marked seven supported topics as gaps. These included two test results, three release changes and two follow-up actions. For example, the GCC record names the version in one excerpt and gives the ACATS counters in another. A reviewer should check whether the two passages cover the same release. No human adjudicator has ruled on the disagreements.

All 20 hosted requests completed. The server applied 26 proposed topic assessments and retained the local result for 17 that failed its checks. Topics without candidates may have no proposal. The live API took 3.68 seconds at the median and 6.95 seconds at the 95th percentile from creation through the analysis response. These durations include network and storage. The local sample measured inference only. A storage read failed during cleanup after the third response. We removed the test review and its index, resumed with the other 17 records and verified cleanup. No paid review was repeated in the paired run.

A separate built-in replay of all 131 records at that revision matched 625 of 630 decisions and 127 entire reviews, with 274 exact citations. All five differences were supported findings classified as gaps. This measures regression behavior after inspecting the cases. For performance on previously unseen evidence, use the two first runs above.

## Optional live integration check

`node scripts/live-benchmark.js --send-public-excerpts` sends selected excerpts from 12 named development records to the configured production Mastra model. Run only with authorization and remaining gateway and network quota. Each case uses a creation and run request. The script removes the review after analysis, checks that its workspace is empty and reports timing separately from local inference. It never approves or signs on anyone’s behalf. The optional second flag `--include-replication` adds eight public records, for 20 reviews and up to 20 paid requests. Production results depend on the provider. A reviewer can disagree with an interpretation or request stronger linkage to a version.

`npm run test:legacy` retains the original ten synthetic narratives as software regression tests only. No synthetic case counts toward public evidence results.

## Browser evidence tests

### DemoShop workflow regression, 19 December 2026

A manual trial with short fictional DemoShop release notes exposed three errors that the earlier suites did not catch: missing approval was described as a refusal, a versioned test heading was separated from its results, and the standalone word “Pending” counted as supported open work. The built-in analysis completed in 328 ms; the defects concerned interpretation, not an unfinished model run.

The corrected reader preserves a test heading and its first adjacent result as an exact contiguous citation, including the version and qualified test counts. Other outcomes remain separate so that a pending test cannot hide a failed one. It distinguishes pending or absent approval from an explicit refusal or withdrawal, and leaves placeholder work statuses unresolved. Section, document, revision and citation-length boundaries remain enforced. These fixes are covered by real-model [context regressions](../test/evidence-context.test.js).

The [DemoShop browser workflow](../test/demoshop-journey.spec.js) starts with the same fictional notes and checks the meaning of the findings before permitting review completion. It then exercises owner admission, saved decisions, peer feedback and resubmission, independent signing, PDF/JSON export, verification, private sharing and revocation, aggregate deduplication, deletion and access isolation. It uses real built-in inference and isolated storage; Google exchanges use a local provider fixture with the official SDK. It does not contact hosted Auth or establish new live Google acceptance. The final workflow passed on Chromium, Firefox and WebKit; reproduce it with `npx playwright test test/demoshop-journey.spec.js --browser=all --workers=1`.

These are regression results on a known synthetic case, not a new accuracy benchmark. Existing saved drafts retain their findings until a lead explicitly rechecks them. Rechecking preserves decisions only for unchanged findings; signed reports stay immutable.

Run `npm run build` first. With Playwright browsers installed, use `npx playwright test test/evidence.spec.js --browser=all --workers=3`. The default browser suite includes these tests on Chromium.

[The cases](../test/evidence-cases.js) exercise pasted notes and TXT, Markdown, JSON and CSV uploads. The [browser tests](../test/evidence.spec.js) use the real local model and read the displayed statuses and quotes. Twenty Standard and three Light reviews cover 129 labelled decisions. The final case checks that a submission containing only instructions leaves the text editable and creates no history entry. Each browser uses isolated temporary storage with external processing disabled.

## Testing with original public records

After installing the model, run `node --test test/public-records.test.js test/test-summary.test.js`. The [release excerpts](../test/public-records.test.js) link each sentence to its original publication. The [GCC summaries](../test/test-summary.test.js) preserve tabs, blank lines and exact counts. These examples check particular interpretations. Repeated success on material used for development cannot estimate production accuracy.

For a longer evaluation, choose public or authorized records and label each topic before submitting the text. Keep an immutable copy with its URL, collection date and revision. Compare each draft and its citation against the original document. Report new results separately from examples used for fixes. A matching status can still conceal a wrong explanation or a quotation from an unrelated passage.

The structured reader handles complete single-suite DejaGNU summary blocks up to 350 characters. It requires explicit counts for expected passes and unexpected failures. Other counts remain visible in the quote. A successful suite does not establish release approval or coverage of another suite. For long reports, select the exact heading and contiguous counters along with the build identification.

## Reading the output

Light review considers release identity, validation, and approval. Standard adds review scope, changes, and outstanding work. The engine ranks passages against two natural-language questions or descriptions per topic. It combines cosine similarity with explicit release identifiers and topic cues. Rules check for denials, provisional language, conflicting outcomes, and separate test suites. A supported observation describes what an entry reports. A gap calls for additional evidence or a disposition. A conflict preserves both excerpts for reconciliation.

The local draft uses attributes from the selected passage. If the operator enables an external editor and the submitter explicitly authorizes it, that editor can select one of two or three competing complete excerpts per supported topic. Server-side validation enforces exact matches. The editor receives no signing authority and cannot override a gap or suppress a conflict. Submitters must remove confidential material themselves before opting in.

The separately authorized reasoning mode compares selected evidence and critiques the local assessment. Each proposed citation has to come from the offered set. The server rejects an unsafe or ungrounded suggestion independently of valid suggestions on other topics. Critique can mark a positive observation uncertain where the excerpt does not establish its release. The reviewer sees the number of applied and rejected critiques.

## Known limits

- The engine is designed for English release notes, test summaries, and decisions. CSV and JSON files are read as text. Write each material outcome as a separate sentence or line with its revision.
- The engine considers at most 128 distinct passages of up to 350 UTF-16 code units. It interleaves sources, counts repeated text once, and reports skipped material. Long sentences can lose context. Review the originals when any content is skipped.
- Text similarity can confuse different components or unrelated decisions. Negations, chronology, multiple versions in one sentence, and implicit references can change the meaning. A lead should check the version, actor, date, and outcome before accepting any observation. Reviewers should compare conflicting entries with the original records.
- A citation check verifies the exact quotation and source. It cannot establish that the quote entails the draft, that the source is independent, or that the named signer had authority. Before expanding use, measure these separately on authorized documents labelled by independent reviewers, including examples withheld from development.
