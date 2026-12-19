# Frozen public release holdout

Collected and labeled on 2026-12-19 before first scoring. [The frozen data](holdout.json) contains **36 cases** with 36 distinct revisions, 35 source URLs and 68 short excerpts. Twenty cases use light mode and 16 use standard mode.

SHA-256 of the frozen UTF-8 JSON, including its final newline

`cb06d211f376282dbf755893aa37d4ace8e41a75eb574e3996de5fe50ddb38a9`

## Preflight exclusions before first scoring

Merging the development corpus revealed seven overlaps in the initial selection. We removed them before any scoring and preserved the other 29 records byte for byte, including their labels and relative order.

| Excluded holdout IDs | Match in development |
| --- | --- |
| `hold-brickken-scope`, `hold-nimiq-scope`, `hold-spiko-scope`, `hold-trex-scope`, `hold-go-1247` | Same revision, source URL and normalized excerpt |
| `hold-gcc-822713-acats` | Same suite summary despite a different build and report URL |
| `hold-ubuntu-python-pip-20240218` | Same package revision and run, linked through the package history and the individual result page |

The seven replacements cover two release votes (Kafka and Spark), two passing package tests (curl and rsync) and three audit scopes (Oak Network, Axis Coordinate and UMA). We checked all 12 new excerpts as exact, contiguous matches in the rendered pages at the recorded URLs. We assigned labels from the excerpts using the guide below, without consulting the engine or scores.

We compared the replacements with each other and all 36 original cases, then compared the revised holdout with all 65 development cases. No revision, source URL or normalized excerpt matched across those comparisons. We used Unicode NFKC normalization, case folding and collapsed whitespace. URL comparison also decoded percent escapes and ignored trailing slashes, retaining version fragments.

## Frozen data

Keep this version unchanged for comparisons. Record any corrected labels or replacement evidence in a new version. Only document text counts as evidence. The source URL, title, revision, file names, explanation and expected labels are metadata. For each document, the text is a contiguous excerpt of browser-rendered source text. Separate excerpts from one page have separate file names. Tabs, nonbreaking spaces and line breaks in result tables are intentional.

## Label guide

Read the first three positions for light mode and all six for standard mode. **S** means the excerpt supports the topic. **G** means the evidence is missing or negative. **C** requires incompatible claims about the same item under the same conditions. No collected excerpt established such a conflict. This holdout cannot measure detection of contradictions.

| Position | Evidence required | S | G |
| --- | --- | ---: | ---: |
| 1 | The exact revision occurs in document text | 35 | 1 |
| 2 | A named test run or suite reports success | 6 | 30 |
| 3 | An explicit release approval or successful vote | 8 | 28 |
| 4 | A review identifies its target and covered revision | 3 | 13 |
| 5 | An actual delivered change | 7 | 9 |
| 6 | A concrete next step or explicit disposition of planned work | 6 | 10 |

An approval vote does not establish that tests passed. Kafka’s planned announcement and Spark’s planned upload count as next steps. Neither establishes a delivered change. A test report with unexpected failures lacks successful validation even if many individual tests passed. GCC labels apply only to the extracted suite. The isolated libatomic summary deliberately lacks its message subject. It shows success but cannot establish the build number. A withdrawn release lacks sign-off. An instruction to use a replacement or a decision moving planned work to a later release can still support the last topic.

## Sources and reuse

Each case links to its source in `url`. The labels and rationales are original annotations. The excerpts retain only brief release facts, identifiers, decisions and test results. The data excludes names of individuals, contact information, source code, issue descriptions and audit findings. Some archives share a template, and the two pandas runs share a URL. The set was selected for topic coverage. It cannot estimate how often these cases occur in practice.

| Publisher or archive | Cases | Evidence and locator |
| --- | ---: | --- |
| Apache Software Foundation, Arrow project | 7 | Public vote subjects and decision excerpts from seven archived threads. Arrow 22.0.0 RC0 and RC1 had separate votes. |
| Apache Software Foundation, Kafka and Spark projects | 2 | Vote subjects, decisions and next steps from the public [Kafka](https://www.mail-archive.com/dev@kafka.apache.org/msg146077.html) and [Spark](https://www.mail-archive.com/dev@spark.apache.org/msg36023.html) messages preserved by The Mail Archive. |
| OpenZeppelin | 3 | Repository and commit statements in the Scope sections of three published audits. For UMA, the revision is the target snapshot of the reviewed changes. |
| GCC Test Results archive | 3 | One suite summary from each of three reports. The revision is the Debian package build. |
| Ubuntu Autopkgtest | 9 | Noble amd64 package headings and individual result rows. Match the package version, trigger and UTC timestamp. The last retained column is the result. |
| Python Package Index, Python Software Foundation | 2 | Version headings and the public yanked-release notice. |
| The Go Authors | 1 | Excerpt from [Go Release History](https://go.dev/doc/devel/release) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) per the [site notice](https://go.dev/copyright). Text is excerpted without rewording. |
| PostgreSQL Global Development Group | 2 | Release 17 overview and release 18 migration requirement. The PostgreSQL notice follows. |
| Django Software Foundation and individual contributors | 1 | Django 5.1 release heading and a unit-support fact. The project notice follows. |
| SQLite | 6 | Dated entries in [Release History of SQLite](https://sqlite.org/changes.html), with version anchors. See the [public domain dedication](https://sqlite.org/copyright.html). |

## PostgreSQL notice

[PostgreSQL License](https://www.postgresql.org/about/licence/)

> Portions Copyright © 1996-2026, The PostgreSQL Global Development Group
>
> Portions Copyright © 1994, The Regents of the University of California
>
> Permission to use, copy, modify, and distribute this software and its documentation for any purpose, without fee, and without a written agreement is hereby granted, provided that the above copyright notice and this paragraph and the following two paragraphs appear in all copies.
>
> IN NO EVENT SHALL THE UNIVERSITY OF CALIFORNIA BE LIABLE TO ANY PARTY FOR DIRECT, INDIRECT, SPECIAL, INCIDENTAL, OR CONSEQUENTIAL DAMAGES, INCLUDING LOST PROFITS, ARISING OUT OF THE USE OF THIS SOFTWARE AND ITS DOCUMENTATION, EVEN IF THE UNIVERSITY OF CALIFORNIA HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
>
> THE UNIVERSITY OF CALIFORNIA SPECIFICALLY DISCLAIMS ANY WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE. THE SOFTWARE PROVIDED HEREUNDER IS ON AN "AS IS" BASIS, AND THE UNIVERSITY OF CALIFORNIA HAS NO OBLIGATIONS TO PROVIDE MAINTENANCE, SUPPORT, UPDATES, ENHANCEMENTS, OR MODIFICATIONS.

## Django notice

[Django 5.1 license](https://github.com/django/django/blob/stable/5.1.x/LICENSE)

> Copyright (c) Django Software Foundation and individual contributors.
> All rights reserved.
>
> Redistribution and use in source and binary forms, with or without modification,
> are permitted provided that the following conditions are met:
>
>     1. Redistributions of source code must retain the above copyright notice,
>        this list of conditions and the following disclaimer.
>
>     2. Redistributions in binary form must reproduce the above copyright
>        notice, this list of conditions and the following disclaimer in the
>        documentation and/or other materials provided with the distribution.
>
>     3. Neither the name of Django nor the names of its contributors may be used
>        to endorse or promote products derived from this software without
>        specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
> ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
> WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
> DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
> ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
> (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
> LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
> ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
> (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
> SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
