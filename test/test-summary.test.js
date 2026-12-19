import test from 'node:test'
import assert from 'node:assert/strict'
import { testSummary } from '../lib/test-summary.js'

// Verbatim summary blocks from the GCC 15.1.0 test report.
// https://gcc.gnu.org/pipermail/gcc-testresults/2025-May/846379.html
test('ACATS explicitly reports zero unexpected failures', () => {
  const quote = `		=== acats Summary ===
# of expected passes		2328
# of unexpected failures	0
`
  assert.deepEqual(testSummary(quote), { suite: 'acats', passes: 2328, unexpectedFailures: 0 })
})

test('gcc distinguishes unexpected failures from the other counters', () => {
  const quote = `		=== gcc Summary ===

# of expected passes		639528
# of unexpected failures	311
# of unexpected successes	69
# of expected failures		4675
# of unsupported tests		12717
`
  assert.deepEqual(testSummary(quote), { suite: 'gcc', passes: 639528, unexpectedFailures: 311 })
})

test('gfortran omits the unexpected failure count', () => {
  const quote = `		=== gfortran Summary ===

# of expected passes		218497
# of expected failures		1033
# of unsupported tests		382
`
  assert.equal(testSummary(quote), null)
})
