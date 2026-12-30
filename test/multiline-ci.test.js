import assert from 'node:assert/strict'
import test from 'node:test'
import { releaseChecks } from '../lib/release-checks.js'

function validation(summary) {
  const text = 'Release: v3.1.0\n' + summary
  return releaseChecks([{ name: 'ci.txt', text }], 'v3.1.0').validation
}

for (const [summary, quote] of [
  ['1 skipped\n109 passed (1.3m)', '1 skipped'],
  ['109 passed\r\n1 failed', '1 failed'],
  ['109 passed\nSkipped: payment tests', 'Skipped: payment tests'],
  ['109 passed, 0 failed, 0 skipped\n[SKIP] payments', '[SKIP] payments'],
  ['1 failed', '1 failed'],
]) {
  test('validation stays open and cites ' + quote, () => {
    const result = validation(summary)
    assert.equal(result.kind, 'gap')
    assert.ok(result.citations.some((citation) => citation.quote === quote))
    assert.doesNotMatch(result.draft, /0 skipped/)
  })
}

test('missing totals are not reported as zero', () => {
  const result = validation('109 passed')
  assert.equal(result.kind, 'gap')
  assert.doesNotMatch(result.draft, /0 failed|0 skipped/)
})

test('explicit complete multiline summary can support validation', () => {
  const result = validation('109 passed\n0 failed\n0 skipped')
  assert.equal(result.kind, 'supported')
  assert.match(result.draft, /109 passed, 0 failed and 0 skipped/)
})

test('a separate run cannot complete another summary or hide a failure', () => {
  const incomplete = validation('Run #8\n109 passed\nRun #9\n0 failed\n0 skipped')
  assert.equal(incomplete.kind, 'gap')
  assert.match(incomplete.draft, /run #8 reports 109 passed\./)
  const failed = validation('Run #8\n109 passed, 0 failed, 0 skipped\nRun #9\n1 failed')
  assert.equal(failed.kind, 'gap')
  assert.match(failed.draft, /run #9 reports 1 failed\./)
  assert.doesNotMatch(failed.draft, /109 passed/)
})
