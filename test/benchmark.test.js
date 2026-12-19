import assert from 'node:assert/strict'
import test from 'node:test'
import { summarize, validate } from '../scripts/benchmark.js'

test('benchmark counts mistakes by topic and exact matches by review', () => {
  const rows = [
    { id: 'a', expected: 'SGG', predicted: 'SSG', citations: 2, durationMs: 200 },
    { id: 'b', expected: 'SCCSGG', predicted: 'GSCSSG', citations: 5, durationMs: 10 },
    { id: 'c', expected: 'SGG', predicted: 'SGG', citations: 1, durationMs: 30 },
  ]
  const result = summarize(rows)
  assert.equal(result.cases, 3)
  assert.equal(result.exactCases, 1)
  assert.equal(result.matched, 8)
  assert.equal(result.labels, 12)
  assert.equal(result.accuracy, 0.666667)
  assert.equal(result.exactCitations, 8)
  assert.deepEqual(result.confusion, {
    S: { S: 3, G: 1, C: 0 },
    G: { S: 2, G: 4, C: 0 },
    C: { S: 1, G: 0, C: 1 },
  })
  assert.deepEqual(result.perLabel.supported, {
    expected: 4,
    predicted: 6,
    falsePositives: 3,
    precision: 0.5,
    recall: 0.75,
  })
  assert.equal(result.perLabel.gap.precision, 0.8)
  assert.equal(result.perLabel.conflict.recall, 0.5)
  assert.deepEqual(result.latencyMs, { p50: 30, p95: 200 })
  assert.deepEqual(result.miscoded, [
    { id: 'a', expected: 'SGG', predicted: 'SSG' },
    { id: 'b', expected: 'SCCSGG', predicted: 'GSCSSG' },
  ])
})

test('benchmark distinguishes zero from undefined precision and recall', () => {
  const { perLabel } = summarize([
    { id: 'd', expected: 'GCG', predicted: 'GSG', citations: 1, durationMs: 13 },
  ])
  assert.equal(perLabel.supported.precision, 0)
  assert.equal(perLabel.supported.recall, null)
  assert.equal(perLabel.conflict.precision, null)
  assert.equal(perLabel.conflict.recall, 0)
})

test('disallow excerpts reused across development and holdout even when other sources change', async () => {
  const { default: rows } = await import('../evaluation/development.json', { with: { type: 'json' } })
  const a = rows.find((row) => row.id === 'dev-arrow')
  const b = rows.find((row) => row.id === 'dev-maka')
  assert.throws(
    () =>
      validate({ development: [a], holdout: [{ ...b, documents: [...b.documents, ...a.documents] }] }),
    /Overlapping/,
  )
})
