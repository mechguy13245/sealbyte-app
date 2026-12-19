# Development evidence

[development.json](development.json) contains 65 labelled reviews with 90 short excerpts and 333 decisions. Use these cases for development and regression checks. All 65 are exposed to development, including the six previously held out in the December 2026 review. A score on this set cannot measure performance on unseen data.

| Evidence source       | Cases | What the records show                                           |
| --------------------- | ----: | --------------------------------------------------------------- |
| Earlier public review |    24 | Release notes, test summaries, votes and audit statements       |
| Go release history    |    20 | Dated revisions, including a missing fix and its later delivery |
| Ubuntu autopkgtest    |     8 | Successful package checks on noble/amd64                        |
| Apache mailing lists  |     5 | Explicit release vote results                                   |
| OpenZeppelin reports  |     5 | Repository and commit under review                              |
| Python Package Index  |     3 | Withdrawals and recommended replacement versions                |

## Reading the labels

Only the text in `documents` supplies evidence. Each document contains one contiguous excerpt. Descriptive titles, filenames, links, reasons and labels are metadata. Each case has a single source URL, even when excerpts are stored separately.

| Position | Question                                              | Supported | Gap |
| -------: | ----------------------------------------------------- | --------: | --: |
|        1 | Does the evidence contain the exact revision?         |        65 |   0 |
|        2 | Does it report a successful check?                    |         9 |  56 |
|        3 | Does it explicitly approve this release or candidate? |         6 |  59 |
|        4 | Does it define what was reviewed?                     |         8 |  38 |
|        5 | Does it describe a change delivered in this revision? |        32 |  14 |
|        6 | Does it give a follow-up action or a disposition?     |         9 |  37 |

The 19 light reviews use positions 1–3. The 46 standard reviews use all six. `S` means supported, `G` means missing or negative evidence, and `C` is reserved for conflicting evidence about the same claim. There are 129 supported decisions, 204 gaps and no direct contradictions.

An unsuccessful test or a cancelled vote leaves a gap for the corresponding positive claim. A suite passing establishes only that suite’s result. A list of changed components alone gives no review scope. A withdrawn release has a documented disposition. For Go 1.12.3 the publisher says the intended fix landed in 1.12.4. The 1.12.3 entry receives credit for the disposition and no credit for delivering that fix.

## Collection and attribution

The first 24 IDs are the keys from the 19 December 2026 public review manifest with a `dev-` prefix. All 29 local source files matched their recorded SHA-256 digests before selection. These cases retain the prior revisions, modes and expected labels. Excerpts were shortened for redistribution. The Rust 1.78.0 case retains the original heading and uses a sentence about the LLVM upgrade from the same announcement to avoid including code syntax.

The additional 41 records were read from the publishers’ pages on 19 December 2026. The text preserves the selected portions as rendered, including table separators and line breaks. Separate selections from one page remain separate documents. All 90 excerpts were checked against their source selections. The 64 distinct source links lead to 45 pages after removing fragments. Two suites share one GCC report, and 20 distinct Go entries share one history page.

Keep this attribution with the corpus. The `url` field of each case links to the original publication or test run, and `title` identifies the record. Only short factual extracts are included. Source material remains subject to the respective publishers’ terms. This collection grants no additional rights to the underlying publications.

- The Go Authors, [Go 1.22 Release Notes](https://go.dev/doc/go1.22) and [Release History](https://go.dev/doc/devel/release), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) per the [Go site notice](https://go.dev/copyright). Each history link includes the published version anchor.
- The Kubernetes Authors, [Kubernetes v1.30](https://kubernetes.io/blog/2024/04/17/kubernetes-v1-30-release/), and Microsoft, [TypeScript 5.5](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-5.html), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [Kubernetes website license](https://raw.githubusercontent.com/kubernetes/website/main/LICENSE) and [TypeScript website license](https://raw.githubusercontent.com/microsoft/TypeScript-Website/v2/LICENSE). The credited texts are excerpts with surrounding material omitted.
- SQLite authors, [SQLite 3.46.0](https://sqlite.org/releaselog/3_46_0.html) and the [public domain dedication](https://sqlite.org/copyright.html).
- NumPy Developers, Django Software Foundation and contributors, pandas contributors and PostgreSQL Global Development Group. Publisher notices follow below.
- Ubuntu Autopkgtest, Canonical, for the package version, trigger, time and result of each identified run. Only public result fields with a blank requester shown as a dash were selected. The service credits Canonical © 2025–2026.
- GCC project testsuite reports for the public counts, Apache Arrow, Maka, XTable, Polaris and GraphAr project mailing lists for the vote records, and OpenZeppelin for the repository and commit statements and Contracts release facts. The excerpts exclude participant identities and audit findings.
- Python Software Foundation, [Python 3.12.0](https://www.python.org/downloads/release/python-3120/) and [site terms](https://www.python.org/about/legal/). The wheel, pip and setuptools entries use the Python Package Index release status and guidance for the linked versions. Suggested versions can change as new releases appear.
- The pytest project, [changelog](https://docs.pytest.org/en/stable/changelog.html#pytest-8-1-0-yanked) · Rust team, [Rust 1.78.0](https://blog.rust-lang.org/2024/05/02/Rust-1.78.0/) · Ruby project, [Ruby 3.3.0](https://www.ruby-lang.org/en/news/2023/12/25/ruby-3-3-0-released/) · Mozilla, [Firefox 130.0](https://www.firefox.com/en-US/firefox/130.0/releasenotes/?redirect_source=mozilla-org) · The PHP Group, [PHP 8.3](https://www.php.net/releases/8.3/en.php).

## Limits

The cases are selected examples, with repeated formats and related releases. All revisions are present. No case tests a missing revision, direct contradiction or full approval package. The labels describe only the excerpts and were assigned without running the engine for this collection. Prior cases have already been used in earlier evaluations. Neither the labels nor the source selection are an independent human audit.

## Publisher notices

### [PostgreSQL license](https://www.postgresql.org/about/licence/)

> Portions Copyright © 1996-2026, The PostgreSQL Global Development Group
>
> Portions Copyright © 1994, The Regents of the University of California
>
> Permission to use, copy, modify, and distribute this software and its documentation for any purpose, without fee, and without a written agreement is hereby granted, provided that the above copyright notice and this paragraph and the following two paragraphs appear in all copies.
>
> IN NO EVENT SHALL THE UNIVERSITY OF CALIFORNIA BE LIABLE TO ANY PARTY FOR DIRECT, INDIRECT, SPECIAL, INCIDENTAL, OR CONSEQUENTIAL DAMAGES, INCLUDING LOST PROFITS, ARISING OUT OF THE USE OF THIS SOFTWARE AND ITS DOCUMENTATION, EVEN IF THE UNIVERSITY OF CALIFORNIA HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
>
> THE UNIVERSITY OF CALIFORNIA SPECIFICALLY DISCLAIMS ANY WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE. THE SOFTWARE PROVIDED HEREUNDER IS ON AN "AS IS" BASIS, AND THE UNIVERSITY OF CALIFORNIA HAS NO OBLIGATIONS TO PROVIDE MAINTENANCE, SUPPORT, UPDATES, ENHANCEMENTS, OR MODIFICATIONS.

### [NumPy license](https://numpy.org/doc/stable/license.html)

```text
Copyright (c) 2005-2025, NumPy Developers.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

    * Redistributions of source code must retain the above copyright
       notice, this list of conditions and the following disclaimer.

    * Redistributions in binary form must reproduce the above
       copyright notice, this list of conditions and the following
       disclaimer in the documentation and/or other materials provided
       with the distribution.

    * Neither the name of the NumPy Developers nor the names of any
       contributors may be used to endorse or promote products derived
       from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### [Django license](https://raw.githubusercontent.com/django/django/5.0/LICENSE)

```text
Copyright (c) Django Software Foundation and individual contributors.
All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

    1. Redistributions of source code must retain the above copyright notice,
       this list of conditions and the following disclaimer.

    2. Redistributions in binary form must reproduce the above copyright
       notice, this list of conditions and the following disclaimer in the
       documentation and/or other materials provided with the distribution.

    3. Neither the name of Django nor the names of its contributors may be used
       to endorse or promote products derived from this software without
       specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### [pandas license](https://raw.githubusercontent.com/pandas-dev/pandas/v2.2.0/LICENSE)

```text
BSD 3-Clause License

Copyright (c) 2008-2011, AQR Capital Management, LLC, Lambda Foundry, Inc. and PyData Development Team
All rights reserved.

Copyright (c) 2011-2023, Open source contributors.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of the copyright holder nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
