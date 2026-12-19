# Evaluating evidence review

Run the following commands from the project root with Node 22 and the locked dependencies installed.

```sh
npm run weights
node scripts/evaluate.js
node --test test/engine.test.js
```

The evaluation uses the pinned local MiniLM model. The ten synthetic release narratives in `scripts/evaluate.js` cover 39 hand-labelled topic decisions. The script exits with a failure if a label differs, a required citation is missing, or a quotation is absent from the cited document. It separately counts unexpected support because approving an unsupported statement warrants scrutiny. The first run includes model initialization. The median covers the remaining nine runs in that process.

The initial local run of MiniLM-L6-v2 at revision `751bff3` matched 39 of 39 labels with 31 of 31 exact quotations. These examples serve as regression checks. They do not estimate accuracy on a customer population, independently establish that the documents are true, or measure software security. The test suite separately checks consent and the external editor's response contract with controlled responses. The evaluation script does not call an external provider.

## Browser evidence tests

Run `npm run build` first. With Playwright browsers installed, use `npx playwright test test/evidence.spec.js --browser=all --workers=3`. The default browser suite includes these tests on Chromium.

[The cases](../test/evidence-cases.js) exercise pasted notes and TXT, Markdown, JSON and CSV uploads. The [browser tests](../test/evidence.spec.js) use the real local model and read the displayed statuses and quotes. Twenty Standard and three Light reviews cover 129 labelled decisions. The final case checks that a submission containing only instructions leaves the text editable and creates no history entry. Each browser uses isolated temporary storage with external processing disabled.

## Testing with original public records

After installing the model, run `node --test test/public-records.test.js test/test-summary.test.js`. The [release excerpts](../test/public-records.test.js) link each sentence to its original publication. The [GCC summaries](../test/test-summary.test.js) preserve tabs, blank lines and exact counts. These examples check particular interpretations. Repeated success on material used for development cannot estimate production accuracy.

For a longer evaluation, choose public or authorized records and label each topic before submitting the text. Keep an immutable copy with its URL, collection date and revision. Compare each draft and its citation against the original document. Report new results separately from examples used for fixes. A matching status can still conceal a wrong explanation or a quotation from an unrelated passage.

The structured reader handles complete single-suite DejaGNU summary blocks up to 350 characters. It requires explicit counts for expected passes and unexpected failures. Other counts remain visible in the quote. A successful suite does not establish release approval or coverage of another suite. For long reports, select the exact heading and contiguous counters along with the build identification.

## Reading the output

Light review considers release identity, validation, and approval. Standard adds review scope, changes, and outstanding work. The engine ranks passages against two natural-language questions or descriptions per topic. It combines cosine similarity with explicit release identifiers and topic cues. Rules check for denials, provisional language, conflicting outcomes, and separate test suites. A supported observation describes what an entry reports. A gap calls for additional evidence or a disposition. A conflict preserves both excerpts for reconciliation.

The local draft uses attributes from the selected passage. If the operator enables an external editor and the submitter explicitly authorizes it, that editor can select one of two or three competing complete excerpts per supported topic. Server-side validation enforces exact matches. The editor receives no signing authority and cannot override a gap or suppress a conflict. Submitters must remove confidential material themselves before opting in.

## Known limits

- The engine is designed for English release notes, test summaries, and decisions. CSV and JSON files are read as text. Write each material outcome as a separate sentence or line with its revision.
- The engine considers at most 128 distinct passages of up to 350 UTF-16 code units. It interleaves sources, counts repeated text once, and reports skipped material. Long sentences can lose context. Review the originals when any content is skipped.
- Text similarity can confuse different components or unrelated decisions. Negations, chronology, multiple versions in one sentence, and implicit references can change the meaning. A lead should check the version, actor, date, and outcome before accepting any observation. Reviewers should compare conflicting entries with the original records.
- A citation check verifies the exact quotation and source. It cannot establish that the quote entails the draft, that the source is independent, or that the named signer had authority. Before expanding use, measure these separately on authorized documents labelled by independent reviewers, including examples withheld from development.
