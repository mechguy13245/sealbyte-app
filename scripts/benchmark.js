// Run from the project root after installing the pinned weights.
// node scripts/benchmark.js [--holdout | --replication]
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { analyze } from '../lib/engine.js'
import { embed, MODEL } from '../lib/model.js'

const topics = ['revision', 'validation', 'approval', 'scope', 'changes', 'limitations']
const codes = { supported: 'S', gap: 'G', conflict: 'C' }
const letters = Object.values(codes)
const nonempty = z.string().regex(/\S/)
const review = z.object({
  id: nonempty,
  title: nonempty,
  revision: nonempty,
  mode: z.enum(['light', 'standard']),
  url: nonempty,
  documents: z.array(z.object({ name: nonempty, text: nonempty })).min(1),
  expected: z.string().regex(/^[SGC]+$/),
  reason: nonempty,
})

export function validate(splits) {
  const sources = new Map()
  const ids = new Set()
  const evidence = new Map()
  for (const [split, cases] of Object.entries(splits)) {
    if (!Array.isArray(cases) || !cases.length) throw Error(`Expected cases in ${split}`)
    for (const [index, row] of cases.entries()) {
      const result = review.safeParse(row)
      if (!result.success) {
        const field = result.error.issues[0].path.join('.')
        throw Error(`Invalid ${split}[${index}].${field}`)
      }
      const { id, mode, documents, expected } = row
      if (expected.length !== (mode === 'light' ? 3 : topics.length))
        throw Error(`Wrong number of labels for ${id} (${mode})`)
      if (ids.has(id.trim())) throw Error(`Duplicate case ID: ${id}`)
      ids.add(id.trim())

      // A new title, revision, file name or document order cannot make reused evidence unique.
      const texts = documents.map(({ text }) =>
        text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' '),
      )
      // Do not let different slices of the same notice cross the split.
      const fingerprints = [
        'revision:' + row.revision.toLowerCase(),
        'url:' + row.url,
        ...texts.map((t) => 'text:' + t),
      ]
      for (const fingerprint of fingerprints) {
        const prior = sources.get(fingerprint)
        if (prior && prior.split !== split)
          throw Error('Overlapping records across splits: ' + prior.id + ' and ' + id)
        sources.set(fingerprint, { split, id })
      }
      const key = [...new Set(texts)].sort().join('\n')
      if (evidence.has(key)) throw Error(`Duplicate evidence: ${evidence.get(key)} and ${id}`)
      evidence.set(key, id)
    }
  }
  if (splits.replication && (!splits.holdout || splits.replication.length < 30))
    throw Error('Replication requires 30 fresh cases and a previous holdout.')
  if (
    splits.holdout &&
    (splits.development.length + splits.holdout.length < 100 || splits.holdout.length < 30)
  )
    throw Error('A full benchmark requires at least 100 unique cases including at least 30 withheld.')
}

async function score({ id, title, revision, mode, documents, expected }) {
  // Only the review input reaches the local engine. Never pass labels, rationale or an editor.
  const { observations, metrics } = await analyze(
    { title, revision, mode, documents },
    { embed, model: MODEL },
  )
  return scoreAnalysis({ id, expected, documents }, { observations, metrics })
}

export function scoreAnalysis({ id, expected, documents }, { observations, metrics }) {
  if (observations.length !== expected.length) throw Error(`Unexpected topic count for ${id}`)
  let predicted = ''
  let citations = 0
  for (const [i, observation] of observations.entries()) {
    const { kind, citations: quotes } = observation
    if (observation.id !== topics[i] || !Object.hasOwn(codes, kind))
      throw Error(`Unexpected topic or label for ${id} at index ${i}`)
    if (quotes.length < (kind === 'conflict' ? 2 : kind === 'supported' ? 1 : 0))
      throw Error(`Missing evidence for ${id} / ${topics[i]}`)
    for (const { source, quote } of quotes) {
      if (!quote.length || !documents[source]?.text.includes(quote))
        throw Error(`Inexact citation for ${id} / ${topics[i]}`)
      citations++
    }
    predicted += codes[kind]
  }
  return { id, expected, predicted, citations, durationMs: metrics.durationMs }
}

// Undefined precision or recall is null, including when no conflicts occur in a split.
const ratio = (count, total) => (total ? Number((count / total).toFixed(6)) : null)

export function summarize(results) {
  // Confusion rows are expected codes and columns are predicted codes.
  const confusion = Object.fromEntries(letters.map((code) => [code, { S: 0, G: 0, C: 0 }]))
  const miscoded = []
  const times = []
  let labels = 0
  let matched = 0
  let exactCitations = 0
  for (const { id, expected, predicted, citations, durationMs } of results) {
    if (expected !== predicted) miscoded.push({ id, expected, predicted })
    for (let i = 0; i < expected.length; i++) {
      confusion[expected[i]][predicted[i]]++
      labels++
      if (expected[i] === predicted[i]) matched++
    }
    exactCitations += citations
    times.push(durationMs)
  }
  const perLabel = {}
  for (const [kind, code] of Object.entries(codes)) {
    const expected = letters.reduce((sum, c) => sum + confusion[code][c], 0)
    const predicted = letters.reduce((sum, c) => sum + confusion[c][code], 0)
    const correct = confusion[code][code]
    perLabel[kind] = {
      expected,
      predicted,
      falsePositives: predicted - correct,
      precision: ratio(correct, predicted),
      recall: ratio(correct, expected),
    }
  }
  // Nearest rank over all reviews, including model initialization on the first development case.
  times.sort((a, b) => a - b)
  const percentile = (p) => times[Math.ceil(times.length * p) - 1]
  return {
    cases: results.length,
    exactCases: results.length - miscoded.length,
    labels,
    matched,
    accuracy: ratio(matched, labels),
    perLabel,
    confusion,
    exactCitations,
    latencyMs: { p50: percentile(0.5), p95: percentile(0.95) },
    miscoded,
  }
}

export async function benchmark(development, holdout, replication) {
  const splits = holdout === undefined ? { development } : { development, holdout }
  if (replication) splits.replication = replication
  validate(splits)
  const report = {
    model: MODEL,
    node: process.version,
    codes,
    costUsd: { externalPerReview: 0, externalTotal: 0, localCompute: null },
  }
  const all = []
  for (const [name, cases] of Object.entries(splits)) {
    const results = []
    for (const row of cases) results.push(await score(row))
    report[name] = {
      sha256: createHash('sha256').update(JSON.stringify(cases)).digest('hex'),
      ...summarize(results),
    }
    all.push(...results)
  }
  report.firstReviewMs = all[0].durationMs
  if (holdout) report.combined = summarize(all)
  return report
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 1 || !['--holdout', '--replication'].includes(args[0])))
    throw Error('Usage: node scripts/benchmark.js [--holdout | --replication]')
  const load = async (name) => JSON.parse(await readFile(`evaluation/${name}.json`, 'utf8'))
  const development = await load('development')
  const holdout = args.length ? await load('holdout') : undefined
  const replication = args[0] === '--replication' ? await load('replication') : undefined
  console.log(JSON.stringify(await benchmark(development, holdout, replication)))
}
