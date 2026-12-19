// Paid, opt-in integration check. Never run in CI. Uses only the named, public
// records and a new guest session. Never emits a cookie or review ID.
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { scoreAnalysis, summarize } from './benchmark.js'
const extra = process.argv[3] === '--include-replication'
if (process.argv.length !== (extra ? 4 : 3) || process.argv[2] !== '--send-public-excerpts')
  throw Error('Requires explicit --send-public-excerpts permission.')
const origin = 'https://sealbyte-app.vercel.app'
const endpoint = origin + '/api/work'
const chosen = [
  'dev-arrow',
  'dev-maka',
  'dev-gcc-gcc',
  'dev-gcc-acats',
  'dev-gcc-arm',
  'dev-ruby-330',
  'dev-postgres-162',
  'dev-ts-55',
  'dev-kube-130',
  'dev-pandas-220',
  'dev-ubuntu-file',
  'dev-pypi-pip',
]
const cases = JSON.parse(
  await readFile(new URL('../evaluation/development.json', import.meta.url), 'utf8'),
)
if (extra) {
  chosen.push(
    'fresh-suse-kde',
    'fresh-pytest-tests',
    'fresh-serde-ci',
    'fresh-flink-1206',
    'fresh-lucene-980-rc1',
    'fresh-miden-diff',
    'fresh-openssh-99',
    'fresh-debian-bookworm',
  )
  cases.push(
    ...JSON.parse(await readFile(new URL('../evaluation/replication.json', import.meta.url), 'utf8')),
  )
}
let cookie, workspace
async function request(action, payload = {}) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie && { cookie }) },
    redirect: 'error',
    signal: AbortSignal.timeout(118000),
    body: JSON.stringify({ action, workspace, ...payload }),
  })
  const refreshed = res.headers.getSetCookie().find((s) => s.startsWith('__Host-sealbyte_v1='))
  if (refreshed) cookie = refreshed.split(';')[0]
  if (!res.ok) {
    const limit = res.status === 429 ? ' Usage limit reached. Do not retry until the window resets.' : ''
    throw Error(action + ' returned ' + res.status + '.' + limit)
  }
  return res.json()
}
async function revision() {
  const res = await fetch(endpoint, { redirect: 'error' })
  if (!res.ok) throw Error('Service unavailable')
  return (await res.json()).revision
}
const commit = await revision()
const session = await request('list')
workspace = session.workspace
if (
  !cookie ||
  session.profile ||
  session.records.length ||
  session.gateway !== 'Mastra' ||
  !session.generationAvailable
)
  throw Error('A new isolated workspace with Mastra is required')
const results = []
for (const id of chosen) {
  const row = cases.find((r) => r.id === id)
  if (!row || !row.url.startsWith('https://')) throw Error('Missing public case ' + id)
  if ((await revision()) !== commit) throw Error('Deployment changed. Keep measurements separate.')
  const { title, revision: release, mode, documents } = row
  const t = performance.now()
  const { record: initial } = await request('create', {
    title,
    revision: release,
    mode,
    documents,
    requestId: randomUUID(),
    gateway: session.gateway,
    editor: session.generator,
    allowExternal: true,
    reasoning: true,
  })
  let finished
  try {
    const { record } = await request('run', { id: initial.id, version: initial.version })
    finished = record
    if (record.status !== 'review') throw Error('Analysis failed for ' + id)
    const score = scoreAnalysis(row, record.analysis)
    const { generated, reviewed, rejected, excerpts } = record.analysis.metrics
    const result = {
      ...score,
      generated,
      reviewed,
      rejected,
      excerpts,
      endToEndMs: Math.round(performance.now() - t),
    }
    results.push(result)
    console.error(JSON.stringify({ commit, ...result }))
  } finally {
    // A successful run already returned the current version. Avoid an extra
    // storage read just to delete it. Never repeat a billable run on failure.
    const current = finished ?? (await request('get', { id: initial.id })).record
    await request('remove', { id: initial.id, version: current.version })
  }
}
if ((await request('list')).records.length) throw Error('Expected a clean workspace')
const times = results.map((r) => r.endToEndMs).sort((a, b) => a - b)
console.log(
  JSON.stringify(
    {
      commit,
      gateway: session.gateway,
      editor: session.generator,
      results,
      summary: summarize(results),
      wallMs: {
        p50: times[Math.ceil(times.length * 0.5) - 1],
        p95: times[Math.ceil(times.length * 0.95) - 1],
      },
      cleanedUp: true,
    },
    null,
    2,
  ),
)
