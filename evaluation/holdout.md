# Frozen public release holdout

Collected and labeled on 2026-12-19 before running the engine. [The frozen data](holdout.json) contains **36 cases** with 36 distinct revision strings and 65 short excerpts. Twenty cases use light mode and 16 use standard mode. The set excludes the revisions in the earlier 24-case public release manifest.

SHA-256 of the original UTF-8 JSON, including its final newline

`44787ed7b3154eaff78a5dd7c721e1e5fd24d7ba99e488e2589ccddba7e565e8`

Keep this version unchanged for comparisons. Record any corrected labels or replacement evidence in a new version. Only document text counts as evidence. The source URL, title, revision, file names, explanation and expected labels are metadata. For each document, the text is a contiguous excerpt of browser-rendered source text. Separate excerpts from one page have separate file names. Tabs, nonbreaking spaces and line breaks in result tables are intentional.

## Label guide

Read the first three positions for light mode and all six for standard mode. **S** means the excerpt supports the topic. **G** means the evidence is missing or negative. **C** requires incompatible claims about the same item under the same conditions. No collected excerpt established such a conflict. This holdout cannot measure detection of contradictions.

| Position | Evidence required | S | G |
| --- | --- | ---: | ---: |
| 1 | The exact revision occurs in document text | 35 | 1 |
| 2 | A named test run or suite reports success | 6 | 30 |
| 3 | An explicit release approval or successful vote | 6 | 30 |
| 4 | A review identifies its target and covered revision | 4 | 12 |
| 5 | An actual delivered change | 8 | 8 |
| 6 | A concrete next step or explicit disposition of planned work | 4 | 12 |

An approval vote does not establish that tests passed. A test report with unexpected failures lacks successful validation even if many individual tests passed. GCC labels apply only to the extracted suite. The isolated libatomic summary deliberately lacks its message subject. It shows success but cannot establish the build number. A withdrawn release lacks sign-off. An instruction to use a replacement or a decision moving planned work to a later release can still support the last topic.

## Sources and reuse

Each case links to its source in `url`. The labels and rationales are original annotations. The excerpts retain only brief release facts, identifiers, decisions and test results. The data excludes names of individuals, contact information, source code, issue descriptions and audit findings. Some archives share a template, and the two pandas runs share a URL. The set was selected for topic coverage. It cannot estimate how often these cases occur in practice.

| Publisher or archive | Cases | Evidence and locator |
| --- | ---: | --- |
| Apache Software Foundation, Arrow project | 7 | Public vote subjects and decision excerpts from seven archived threads. Arrow 22.0.0 RC0 and RC1 had separate votes. |
| OpenZeppelin | 4 | Repository and commit statements in the Scope sections of four published audits. |
| GCC Test Results archive | 4 | One suite summary from each of four reports. The revision is the Debian package build. |
| Ubuntu Autopkgtest | 8 | Noble amd64 package headings and individual result rows. Match the package version, trigger and UTC timestamp. The last retained column is the result. |
| Python Package Index, Python Software Foundation | 2 | Version headings and the public yanked-release notice. |
| The Go Authors | 2 | Excerpts from [Go Release History](https://go.dev/doc/devel/release) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) per the [site notice](https://go.dev/copyright). Text is excerpted without rewording. |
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
