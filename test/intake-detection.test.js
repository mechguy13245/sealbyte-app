import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectRelease } from '../web/intake-detection.js'

// Verbatim public passages from sealbyte-public-releases-2026-12-19.
// Keep them local so CI doesn't need the original report directory or network.
const records = [
  // https://www.python.org/downloads/release/python-3120/
  [
    'Python 3.12.0\nNote: Python 3.12.0 has been superseded by Python 3.12.16.',
    'Python',
    '3.12.0',
    'Release notes',
  ],
  // https://pandas.pydata.org/docs/whatsnew/v2.2.0.html
  [
    'What’s new in 2.2.0 (January 19, 2024)\n\nThese are the changes in pandas 2.2.0. See Release notes for a full changelog including other versions of pandas.\n\nUpcoming changes in pandas 3.0',
    'pandas',
    '2.2.0',
    'Release notes',
  ],
  // https://www.openzeppelin.com/news/compound-iii-audit
  [
    'We audited the compound-finance/comet repository at the 0f1221967149115f50a09681eea9580879ee7720 commit.',
    'compound-finance/comet',
    '0f1221967149115f50a09681eea9580879ee7720',
    'Audit scope',
  ],
  // https://lists.apache.org/thread/5nf1wnnxwsl85w1t9201fj6z8pk19043
  [
    '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2',
    'Apache Arrow Rust',
    '53.4.0',
    'Sign-off',
  ],
]

for (const [text, project, revision, kind] of records) {
  test('detects ' + project + ' from the source and locates the exact revision', () => {
    const name = 'Notes 1'
    const result = detectRelease([{ name, text }])
    assert.deepEqual(
      result.titles.map((hint) => hint.value),
      [project],
    )
    assert.deepEqual(result.revisions, [{ value: revision, name, line: 1 }])
    assert.equal(result.types[0].value, kind)
  })
}

test('matching and conflicting test headings keep their own provenance and ignore filenames', () => {
  // https://gcc.gnu.org/pipermail/gcc-testresults/2024-July/818517.html
  // https://gcc.gnu.org/pipermail/gcc-testresults/2025-May/846379.html
  const current = {
    name: 'Header',
    text: 'Results for 14.1.0 (Debian 14.1.0-3) testsuite on arm-unknown-linux-gnueabi',
  }
  const other = { name: 'Report', text: 'Results for 15.1.0 (GCC) testsuite on x86_64-pc-linux-gnu' }
  const suite = {
    name: 'v5.0.0.txt',
    text: '=== gcc Summary ===\n\n# of expected passes\t\t170319\n# of unexpected failures\t58',
  }
  assert.deepEqual(detectRelease([suite]).revisions, [])
  const hints = detectRelease([current, suite, { ...current, name: 'Copy' }, other])
  assert.deepEqual(hints.titles, [{ value: 'gcc', name: suite.name, line: 1 }])
  assert.deepEqual(hints.revisions, [
    { value: '14.1.0', name: current.name, line: 1 },
    { value: '15.1.0', name: other.name, line: 1 },
  ])
  assert.ok(hints.types.every((hint) => hint.value === 'Test results'))
})

test('structured metadata preserves suffixes and ignores nested dependencies', () => {
  const tag = 'v1.2.3-rc.2+linux.86'
  for (const text of [
    'Tag: ' + tag + '.',
    'revision,project\n' + tag + ',Project',
    JSON.stringify({ version: tag, dependencies: { other: 'v2.0.1' } }),
  ]) {
    const hints = detectRelease([{ name: 'Metadata', text }])
    assert.deepEqual(
      hints.revisions.map((hint) => hint.value),
      [tag],
    )
  }
  for (const text of ['{"dependencies":{"other":"v2.0.1"}}', 'Release date: 2024-02-08']) {
    assert.deepEqual(detectRelease([{ name: 'Metadata', text }]).revisions, [])
  }
})
