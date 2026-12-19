# Frozen public evidence replication

[Replication data](replication.json) was collected and labeled on 19 December 2026. The 30 cases contain 57 short excerpts from 30 distinct pages on 16 hosts. Thirteen use light mode and 17 use standard mode. The 141 decisions comprise 57 supported claims and 84 gaps.

The SHA-256 of the frozen UTF-8 JSON, including its final newline, is

`ce4e07a6e25a09286891e8028cc53d6e77bf2601b777c8f7c33734064b128e4f`

From the project root, run `shasum -a 256 evaluation/replication.json` to check the file. Keep this version unchanged for comparison. Put any later corrections or replacements in a separately identified version.

## Collection and independence

I selected public cases for coverage using the [holdout](holdout.md) and [development](development.md) guides. I used the existing JSON sets to check the schema and exclude overlaps. I assigned the labels without consulting application code, scores or logs, and without running the evaluator. This is an independently collected, agent-labeled sample. It has had no second human review.

Each record's `url` credits the source page. Each document holds a contiguous selection of its rendered text. Separate selections remain separate documents, including line wraps, tabs, nonbreaking spaces and table labels where present. I revisited all 30 URLs in T3 preview and checked every excerpt by literal substring match against the rendered page. All 57 matched. Every requested revision was present on the full page. Four are intentionally absent from the selected evidence.

I checked all 30 records against one another and against the 65 development and 36 holdout records. No revision label, URL or normalized excerpt matched. No normalized excerpt was contained within another across these comparisons in either direction. Comparison used Unicode NFKC, case folding and collapsed whitespace. I also decoded URL percent escapes, removed trailing slashes and checked again with fragments removed.

## Evidence and attribution

| Public source | Cases | How to locate the evidence |
| --- | ---: | --- |
| openSUSE and Fedora openQA | 3 | Job summaries for KDE 6413844, YaST 6413850 and Podman 5861284. Use the overall result above the individual test steps. |
| Requests, pytest and Serde on GitHub Actions | 3 | Public workflow summaries for runs 2192, 12641 and 4600, respectively. The status applies to the workflow. Job counts alone do not establish success. |
| NetBSD release engineering | 2 | First completed test totals in the November 2026 amd64 current report and October 2026 amd64 netbsd-10 report. The corresponding CVS source dates are the revision labels. |
| Ubuntu Autopkgtest, Canonical | 2 | Jammy package and architecture headings with a single result row each. Match OpenSSL on arm64 on 11 December 2026 and systemd on s390x on 9 November 2026 by their UTC timestamps. |
| Apache project lists preserved by The Mail Archive | 8 | Flink cancellation, Lucene failure and approval, and accepted releases from Cassandra, Airflow, Tomcat, NetBeans and Ambari. Use the closing messages. NetBeans accepted the source bundle with binary votes still pending. |
| Code4rena | 2 | K2 and Jupiter Lend review descriptions with source repositories and commit hashes. |
| OpenZeppelin | 2 | Miden Standard comparison endpoints and the first of two pull requests in the UMA dispute router review. The target is the Miden head or the first UMA commit. |
| Python Software Foundation, curl, OpenSSH, Node.js, Wireshark, VideoLAN, Debian and FreeBSD | 8 | One publisher notice per project. Python recalls a release. The other seven describe shipped changes. OpenSSH, Debian and FreeBSD also give a future action or migration instruction. |

The URLs and titles identify the original publications. The brief factual selections remain subject to their publishers' terms. The reasons and labels are original annotations. No participant lists, contact details, source code or audit findings are included. Public test services may age out individual runs or change how their pages render.

## Reading the labels

Only `documents[].text` supplies evidence. The ID, title, URL, revision target, filenames, rationale and labels are metadata. Light cases use positions 1–3 and standard cases use all six. **S** means supported, **G** means missing or negative, and **C** requires incompatible statements about the same item under the same conditions.

| Position | Required evidence | S | G | C |
| ---: | --- | ---: | ---: | ---: |
| 1 | The exact requested revision appears | 26 | 4 | 0 |
| 2 | A named test run or suite succeeds | 5 | 25 | 0 |
| 3 | A release or candidate receives explicit approval | 6 | 24 | 0 |
| 4 | A review identifies its target and covered revision | 4 | 13 | 0 |
| 5 | The revision delivers an actual change | 7 | 10 | 0 |
| 6 | A concrete next step or disposition is stated | 9 | 8 | 0 |

The ten validation cases split evenly between success and failure. A failed test run, failed vote or cancellation leaves a gap for the corresponding positive claim. Votes and tests are separate decisions. A plan for a replacement candidate supports follow-up even when the current candidate lacks approval.

The four revision gaps isolate different omissions. Serde gives a release number without the push hash. The NetBSD 10 totals omit the source date. Ambari refers to RC1 without the version in the subject. VLC gives the 3.0 series without the final component of 3.0.0.

No source selection established a direct contradiction. NetBSD counts passes and failures for different tests. Wireshark adds and removes support for different Lua versions. OpenSSH distinguishes the current default from a planned removal. This set cannot measure contradiction detection. Shared platforms and recurring vote formats also limit generalization. The counts describe the selected evidence and cannot estimate real-world prevalence.
