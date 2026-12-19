// Hand-labelled, synthetic documentation only. This evaluates retrieval and
// triage, with no connection to customer data or the optional external editor.
import { analyze } from '../lib/engine.js'
import { MODEL, embed } from '../lib/model.js'

const supported = 'supported',
  gap = 'gap',
  conflict = 'conflict'
const cases = [
  {
    name: 'Completed handover',
    revision: 'v8.1',
    sources: [
      'Build manifest for release v8.1 records commit 4b72719.\nScope includes Timelock and Registry.\nThe release changed the settlement window from 3 days to 4 days.',
      'Integration tests passed on v8.1 with 71 checks.\nReviewer Rowan approved release v8.1 on 2026-10-08.\nNo outstanding actions remain.',
    ],
    labels: [supported, supported, supported, supported, supported, supported],
  },
  {
    name: 'Request without outcome',
    revision: 'RC-57',
    sources: [
      'Please confirm whether validation has finished.\nAn approval meeting is planned for Tuesday.',
    ],
    labels: [gap, gap, gap],
  },
  {
    name: 'Duplicated green run and a failure',
    revision: '4c817de',
    sources: [
      'Commit 4c817de. Unit tests passed for 4c817de.',
      'Unit tests passed for 4c817de.',
      'Unit tests failed for 4c817de.',
    ],
    labels: [supported, conflict, gap],
  },
  {
    name: 'Two signatories',
    revision: 'v5.0',
    sources: ['App review for v5.0. Casey approved release v5.0.', 'Sam rejected release v5.0.'],
    labels: [supported, gap, conflict],
  },
  {
    name: 'Baseline only',
    revision: 'v10.1',
    sources: ['Release v10.1.2. All 28 smoke tests passed. Signed off by Lee.'],
    labels: [gap, gap, gap],
  },
  {
    name: 'Different suites',
    revision: 'build-127',
    sources: [
      'Build-127. All regression tests passed. Integration tests failed. Release approval is pending.',
    ],
    labels: [supported, gap, gap],
  },
  {
    name: 'Incompatible manifests',
    revision: 'v6.9',
    sources: ['Release v6.9 uses commit 55dea41.', 'Release v6.9 uses commit 589a216.'],
    labels: [conflict, gap, gap],
  },
  {
    name: 'Non-release approval and tentative tests',
    revision: 'v4.2',
    sources: [
      'Version v4.2. Finance approved the budget for this quarter. QA tests should pass next week.',
    ],
    labels: [supported, gap, gap],
  },
  {
    name: 'Missing review scope and release decision',
    revision: 'v8.3',
    sources: [
      'Release v8.3. All checks passed with 0 failures. The upgrade replaced the prior registration process.\nOne open item remains with Pat until 3 November.',
    ],
    labels: [supported, supported, gap, gap, supported, supported],
  },
  {
    name: 'Contradictory review scope',
    revision: 'v1.8',
    sources: [
      'Manifest version v1.8. Scheduler is in scope for v1.8.',
      'Scheduler is out of scope for v1.8.',
    ],
    labels: [supported, gap, gap, conflict, gap, gap],
  },
]
const stats = {
  model: MODEL,
  narratives: cases.length,
  labels: 0,
  matched: 0,
  unexpectedSupport: 0,
  citations: 0,
  exactCitations: 0,
}
const timings = []
for (const { name, revision, sources, labels } of cases) {
  const documents = sources.map((text, i) => ({ name: 'Document ' + i, text }))
  const mode = labels.length === 3 ? 'light' : 'standard'
  const { observations, metrics } = await analyze(
    { title: name, revision, documents, mode },
    { embed, model: MODEL },
  )
  timings.push(metrics.durationMs)
  if (observations.length !== labels.length) throw Error('Unexpected number of topics in ' + name)
  observations.forEach((observation, i) => {
    const { id, kind, citations } = observation
    stats.labels++
    if (kind === labels[i]) stats.matched++
    else {
      console.error(name, id, 'expected', labels[i], 'received', kind)
      if (kind === supported) stats.unexpectedSupport++
    }
    if (citations.length < (kind === gap ? 0 : kind === conflict ? 2 : 1))
      throw Error('Missing evidence in ' + name)
    for (const { source, quote } of citations) {
      stats.citations++
      if (quote.length && documents[source]?.text.includes(quote)) stats.exactCitations++
    }
  })
}
const [firstRunMs, ...warm] = timings
console.log(
  JSON.stringify(
    { ...stats, firstRunMs, warmMedianMs: warm.sort((a, b) => a - b)[Math.floor(warm.length / 2)] },
    null,
    2,
  ),
)
if (stats.matched !== stats.labels || stats.exactCitations !== stats.citations) process.exitCode = 1
