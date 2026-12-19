import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze } from '../lib/engine.js'
import { embed, MODEL } from '../lib/model.js'

// Verbatim sentences from public project records. Each test scores only the
// selected topic. The source URL and review title are not evidence.
const cases = [
  {
    title: 'Ruby 3.3.0 Released | Ruby',
    url: 'https://www.ruby-lang.org/en/news/2023/12/25/ruby-3-3-0-released/',
    revision: '3.3.0',
    quote: 'Introduced the Prism parser as a default gem',
    topic: 'changes',
    expected: 'supported',
  },
  {
    title: 'PostgreSQL 16.2',
    url: 'https://www.postgresql.org/docs/release/16.2/',
    revision: '16.2',
    quote: 'This release contains a variety of fixes from 16.1.',
    topic: 'changes',
    expected: 'supported',
  },
  {
    title: 'PostgreSQL 16.2',
    url: 'https://www.postgresql.org/docs/release/16.2/',
    revision: '16.2',
    quote: 'If you suspect such corruption, reindex affected indexes after installing this update.',
    topic: 'limitations',
    expected: 'supported',
  },
  {
    title: 'Python Release Python 3.12.0 | Python.org',
    url: 'https://www.python.org/downloads/release/python-3120/',
    revision: '3.12.0',
    quote: 'More exceptions potentially caused by typos now make suggestions to the user.',
    topic: 'limitations',
    expected: 'gap',
  },
  {
    title: 'pytest 8.1.0 (YANKED)',
    url: 'https://docs.pytest.org/en/stable/changelog.html#pytest-8-1-0-yanked',
    revision: '8.1.0',
    quote:
      'This release has been yanked: it broke some plugins without the proper warning period, due to some warnings not showing up as expected.',
    topic: 'limitations',
    expected: 'supported',
  },
  {
    title: 'Go 1.22 Release Notes',
    url: 'https://go.dev/doc/go1.22',
    revision: '1.22',
    quote: 'Go 1.22 makes two changes to “for” loops.',
    topic: 'changes',
    expected: 'supported',
  },
  {
    title: '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2',
    url: 'https://lists.apache.org/thread/5nf1wnnxwsl85w1t9201fj6z8pk19043',
    revision: '53.4.0',
    quote: 'With  6 +1 votes (4 binding) the release is approved',
    topic: 'approval',
    expected: 'supported',
  },
  {
    title: '[RESULT] [VOTE] Release Apache Maka (Incubating) 0.4.0 CANCELLED',
    url: 'https://lists.apache.org/thread/2tdfftjmb2g01jnyfokn0ts9cckbp9n5',
    revision: '0.4.0',
    quote:
      'The PPMC vote on this release candidate was cancelled, so this Incubator PMC vote is cancelled.',
    topic: 'approval',
    expected: 'gap',
    heading: 'Release vote cancelled',
  },
  {
    title: 'Uniswap v4 Core Audit',
    url: 'https://www.openzeppelin.com/news/uniswap-v4-core-audit',
    revision: 'd5d4957',
    quote: 'We audited the Uniswap/v4-core repository at commit d5d4957.',
    topic: 'scope',
    expected: 'supported',
  },
  {
    title: 'Announcing Rust 1.78.0 | Rust Blog',
    url: 'https://blog.rust-lang.org/2024/05/02/Rust-1.78.0/',
    revision: '1.78.0',
    quote: 'Rust now supports a #[diagnostic] attribute namespace to influence compiler error messages.',
    topic: 'changes',
    expected: 'supported',
  },
  {
    title: 'Django 5.0 release notes | Django documentation | Django',
    url: 'https://docs.djangoproject.com/en/5.0/releases/5.0/',
    revision: '5.0',
    quote:
      'Following the release of Django 5.0, we suggest that third-party app authors drop support for all versions of Django prior to 4.2.',
    topic: 'limitations',
    expected: 'supported',
  },
]

for (const { title, url, revision, quote, topic, expected, heading } of cases) {
  test(title + ' · ' + topic, async () => {
    const { observations } = await analyze(
      { title, revision, mode: 'standard', documents: [{ name: new URL(url).hostname, text: quote }] },
      { embed, model: MODEL },
    )
    const item = observations.find((o) => o.id === topic)
    assert.equal(item.kind, expected, url)
    if (heading) assert.equal(item.title, heading, url)
    if (expected === 'supported' || heading) {
      assert.deepEqual(item.citations, [{ source: 0, quote }], url)
    }
  })
}
