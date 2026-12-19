import assert from 'node:assert/strict'
import test from 'node:test'
import { pilotSummary } from '../lib/pilot.js'

const NOW = Date.parse('2026-12-19T12:00:00.000Z')
const iso = (time) => new Date(time).toISOString()
const expiry = iso(NOW + 86400000)
const id = (number) => '00000000-0000-4000-8000-' + String(number).padStart(12, '0')
const participant = (actor, cohort = 'Team A', status = 'approved') => ({
  actor,
  cohort,
  status,
  email: actor + '@private.invalid',
})
const emptyTotals = {
  reviews: 0,
  signed: 0,
  failed: 0,
  external: 0,
  edits: 0,
  exclusions: 0,
  meanAnalysisMs: null,
  meanCompletionMs: null,
  costUsd: null,
}

function record(number, ownerId = 'actor-a', changes = {}) {
  return {
    id: id(number),
    ownerId,
    status: 'review',
    expiresAt: expiry,
    createdAt: iso(NOW - 10000),
    updatedAt: iso(NOW),
    allowExternal: false,
    title: 'PRIVATE-RELEASE-TITLE',
    documents: [{ name: 'PRIVATE-FILENAME', text: 'PRIVATE-EVIDENCE' }],
    feedback: 'PRIVATE-COMMENT',
    invite: { hash: 'PRIVATE-INVITE-TOKEN-HASH' },
    sharing: { hash: 'PRIVATE-SHARE-TOKEN-HASH' },
    analysis: {
      metrics: { durationMs: 100, internal: 'PRIVATE-PROVIDER-DATA' },
      observations: [{ id: 'revision' }, { id: 'approval' }],
    },
    decisions: {
      revision: { verdict: 'accept', text: 'PRIVATE-DECISION' },
      approval: { verdict: 'accept', text: 'PRIVATE-DECISION' },
    },
    ...changes,
  }
}

function memory() {
  const rows = new Map()
  const calls = []
  const failures = new Set()
  let active = 0
  let maxActive = 0
  return {
    rows,
    calls,
    failures,
    get maxActive() {
      return maxActive
    },
    index(actor, values) {
      rows.set('index-' + actor, {
        value: {
          expiresAt: expiry,
          rows: values.map((value) =>
            typeof value === 'number' ? { id: id(value), expiresAt: expiry } : value,
          ),
        },
      })
    },
    save(value) {
      rows.set('review-' + value.id, { value })
    },
    database: {
      async read(path) {
        calls.push(path)
        maxActive = Math.max(maxActive, ++active)
        await new Promise((resolve) => setImmediate(resolve))
        active--
        if (failures.has(path)) throw new Error('PRIVATE-STORAGE-ERROR: ' + path)
        return rows.get(path) ?? null
      },
    },
  }
}

test('an empty pilot has exact contract keys, no reads, and null measurements and costs', async () => {
  const db = memory()
  assert.deepEqual(await pilotSummary({ database: db.database, participants: [], now: NOW }), {
    generatedAt: iso(NOW),
    retentionDays: 30,
    coverage: { participants: 0, records: 0, incomplete: false, limit: 600 },
    totals: emptyTotals,
    cohorts: [],
  })
  assert.deepEqual(db.calls, [])
})

test('exact aggregation deduplicates peer records and uses weighted means and current decisions', async () => {
  const db = memory()
  db.index('actor-a', [1, 1, 2])
  db.index('actor-b', [1, 4, 5])
  db.index('actor-c', [3])
  db.save(
    record(1, 'actor-a', {
      peerId: 'actor-b',
      status: 'signed',
      allowExternal: true,
      report: { issuedAt: iso(NOW - 6000), leadName: 'PRIVATE-NAME' },
      decisions: {
        revision: { verdict: 'edit', text: 'PRIVATE-EDIT' },
        approval: { verdict: 'exclude', reason: 'PRIVATE-REASON' },
        orphan: { verdict: 'edit' },
      },
    }),
  )
  db.save(
    record(2, 'actor-a', {
      status: 'signed',
      report: { issuedAt: iso(NOW - 4000) },
      analysis: { metrics: { durationMs: 300 } },
    }),
  )
  db.save(record(3, 'actor-c', { status: 'failed', allowExternal: true, analysis: null }))
  db.save(
    record(4, 'actor-b', {
      analysis: { metrics: { durationMs: 0 }, observations: [{ id: 'one' }, { id: 'two' }] },
      decisions: { one: { verdict: 'edit' }, two: { verdict: 'exclude' } },
    }),
  )
  db.save(
    record(5, 'actor-b', {
      status: 'returned',
      analysis: { metrics: { durationMs: 600 }, observations: [{ id: 'one' }] },
      decisions: { one: { verdict: 'resolve' } },
    }),
  )
  const participants = [
    participant('actor-b', 'Team B'),
    participant('actor-c', 'Team B', 'revoked'),
    participant('actor-a'),
    participant('actor-a'),
    participant('actor-d', 'Team C'),
  ]
  const before = structuredClone([...db.rows])
  const summary = await pilotSummary({ database: db.database, participants, now: NOW })
  assert.deepEqual(summary, {
    generatedAt: iso(NOW),
    retentionDays: 30,
    coverage: { participants: 4, records: 5, incomplete: false, limit: 600 },
    totals: {
      reviews: 5,
      signed: 2,
      failed: 1,
      external: 2,
      edits: 2,
      exclusions: 2,
      meanAnalysisMs: 250,
      meanCompletionMs: 5000,
      costUsd: null,
    },
    cohorts: [
      {
        name: 'Team A',
        participants: 1,
        ...emptyTotals,
        reviews: 2,
        signed: 2,
        external: 1,
        edits: 1,
        exclusions: 1,
        meanAnalysisMs: 200,
        meanCompletionMs: 5000,
      },
      {
        name: 'Team B',
        participants: 2,
        ...emptyTotals,
        reviews: 3,
        failed: 1,
        external: 1,
        edits: 1,
        exclusions: 1,
        meanAnalysisMs: 300,
      },
      { name: 'Team C', participants: 1, ...emptyTotals },
    ],
  })
  assert.equal(db.calls.filter((path) => path === 'review-' + id(1)).length, 1)
  assert.deepEqual([...db.rows], before)
  const output = JSON.stringify(summary)
  assert.doesNotMatch(output, /PRIVATE|private\.invalid|actor-|ownerId|peerId|token|decisions|documents/)
  for (let number = 1; number <= 5; number++) assert(!output.includes(id(number)))
})

test('completion uses issuance minus creation, excludes missing or invalid times, and preserves zero', async () => {
  const db = memory()
  const variants = [
    { createdAt: iso(NOW - 5000), report: { issuedAt: iso(NOW - 2000) } },
    { createdAt: iso(NOW - 5000), report: { issuedAt: iso(NOW - 5000) } },
    { report: undefined },
    { createdAt: null, report: { issuedAt: iso(NOW - 1000) } },
    { report: { issuedAt: iso(NOW + 1) } },
    { createdAt: iso(NOW), report: { issuedAt: iso(NOW - 1) } },
    { report: { issuedAt: 'invalid-time' } },
    { status: 'peer', report: { issuedAt: iso(NOW - 5000) } },
    { createdAt: iso(NOW - 31 * 86400000), report: { issuedAt: iso(NOW - 1) } },
  ]
  db.index(
    'actor-a',
    variants.map((_, index) => index + 1),
  )
  variants.forEach((variant, index) =>
    db.save(record(index + 1, 'actor-a', { status: 'signed', analysis: undefined, ...variant })),
  )
  const summary = await pilotSummary({
    database: db.database,
    participants: [participant('actor-a')],
    now: NOW,
  })
  assert.equal(summary.totals.reviews, 9)
  assert.equal(summary.totals.signed, 8)
  assert.equal(summary.totals.meanCompletionMs, 1500)
  assert.equal(summary.totals.meanAnalysisMs, null)
  assert.equal(summary.coverage.incomplete, true)
})

test('missing measurements remain null and invalid measurements cannot dilute means or overflow', async () => {
  const db = memory()
  const values = [undefined, null, '100', -1, NaN, Infinity, Number.MAX_VALUE, 0, 20]
  db.index(
    'actor-a',
    values.map((_, index) => index + 1),
  )
  values.forEach((durationMs, index) =>
    db.save(record(index + 1, 'actor-a', { analysis: { metrics: { durationMs } } })),
  )
  const summary = await pilotSummary({
    database: db.database,
    participants: [participant('actor-a')],
    now: NOW,
  })
  assert.equal(summary.totals.meanAnalysisMs, 10)
  assert.equal(summary.totals.meanCompletionMs, null)
  assert.equal(summary.coverage.incomplete, true)
  db.index('actor-a', [1, 2])
  const missing = await pilotSummary({
    database: db.database,
    participants: [participant('actor-a')],
    now: NOW,
  })
  assert.equal(missing.totals.meanAnalysisMs, null)
  assert.equal(missing.coverage.incomplete, false)
})

test('expired indexes, expired entries, expired reviews, and deleted records are omitted', async () => {
  const db = memory()
  db.index('actor-a', [1, 2, { id: id(3), expiresAt: iso(NOW) }, 4])
  db.index('actor-b', [5])
  db.rows.get('index-actor-b').value.expiresAt = iso(NOW)
  db.save(record(1))
  db.save(record(2, 'actor-a', { expiresAt: iso(NOW) }))
  db.save(record(3))
  db.save(record(5, 'actor-b'))
  const summary = await pilotSummary({
    database: db.database,
    participants: [participant('actor-a'), participant('actor-b')],
    now: NOW,
  })
  assert.equal(summary.totals.reviews, 1)
  assert.equal(summary.coverage.incomplete, false)
  assert(!db.calls.includes('review-' + id(3)))
  assert(!db.calls.includes('review-' + id(5)))
})

test('malformed indexes and rows cannot trigger arbitrary storage reads', async () => {
  const db = memory()
  db.rows.set('index-actor-a', { value: { expiresAt: expiry, rows: 'not-an-array' } })
  db.rows.set('index-actor-b', { value: { expiresAt: 'bad', rows: [] } })
  db.index('actor-c', [
    null,
    { id: '../private', expiresAt: expiry },
    { id: id(1), expiresAt: 'bad' },
    { id: id(2) },
    3,
  ])
  db.save(record(3, 'actor-c'))
  const summary = await pilotSummary({
    database: db.database,
    participants: ['actor-a', 'actor-b', 'actor-c'].map((actor) => participant(actor)),
    now: NOW,
  })
  assert.equal(summary.totals.reviews, 1)
  assert.equal(summary.coverage.incomplete, true)
  assert.deepEqual(
    db.calls.filter((path) => path.startsWith('review-')),
    ['review-' + id(3)],
  )
})

test('record identity and actual ownership or peer membership are checked after deduplication', async () => {
  const db = memory()
  db.index('outsider', [1, 2, 3, 4, 5, 6, 7])
  db.index('peer', [1, 8])
  db.save(record(1, 'lead', { peerId: 'peer' }))
  db.save(record(2, 'not-a-participant'))
  db.rows.set('review-' + id(3), { value: record(999, 'outsider') })
  db.save(record(4, 'outsider', { expiresAt: 'invalid' }))
  db.save(record(5, 'outsider', { status: 'unknown' }))
  db.save(record(6, 'outsider', { ownerId: null }))
  db.rows.set('review-' + id(7), { value: null })
  db.save(record(8, 'external-lead', { peerId: 'peer' }))
  const summary = await pilotSummary({
    database: db.database,
    participants: [
      participant('outsider', 'Team C'),
      participant('peer', 'Team B'),
      participant('lead'),
    ],
    now: NOW,
  })
  assert.equal(summary.totals.reviews, 2)
  assert.equal(summary.cohorts[0].reviews, 1)
  assert.equal(summary.cohorts[1].reviews, 1)
  assert.equal(summary.cohorts[2].reviews, 0)
  assert.equal(summary.coverage.incomplete, true)
  assert.equal(db.calls.filter((path) => path === 'review-' + id(1)).length, 1)
})

test('partial storage failures retain successful aggregates and never return error details', async () => {
  const db = memory()
  db.index('actor-a', [1, 2])
  db.index('actor-b', [3])
  db.save(record(1))
  db.failures.add('index-actor-b')
  db.failures.add('review-' + id(2))
  const summary = await pilotSummary({
    database: db.database,
    participants: [participant('actor-a'), participant('actor-b')],
    now: NOW,
  })
  assert.equal(summary.totals.reviews, 1)
  assert.equal(summary.coverage.incomplete, true)
  assert.equal(summary.coverage.participants, 2)
  assert.doesNotMatch(JSON.stringify(summary), /PRIVATE|actor-|Error|error/)
})

test('unique review reads and concurrency are capped and overflow honestly marks coverage partial', async () => {
  const db = memory()
  const participants = []
  for (let actor = 0; actor < 21; actor++) {
    const key = 'actor-' + actor
    participants.push(participant(key))
    const numbers = Array.from({ length: 30 }, (_, index) => actor * 30 + index + 1)
    db.index(key, numbers)
    numbers.forEach((number) => db.save(record(number, key)))
  }
  const summary = await pilotSummary({ database: db.database, participants, now: NOW })
  assert.equal(summary.totals.reviews, 600)
  assert.equal(summary.coverage.records, 600)
  assert.equal(summary.coverage.incomplete, true)
  assert.equal(db.calls.length, 621)
  assert.equal(db.maxActive, 4)
  const cappedIds = new Set(db.calls.filter((path) => path.startsWith('review-')))
  assert.equal(cappedIds.size, 600)
  assert(!cappedIds.has('review-' + id(601)))
})

test('participant and index-row bounds apply even to stale or duplicate entries', async () => {
  const db = memory()
  const participants = Array.from({ length: 61 }, (_, index) => participant('actor-' + index))
  db.index(
    'actor-0',
    Array(30)
      .fill({ id: id(1), expiresAt: iso(NOW) })
      .concat([2]),
  )
  db.save(record(2, 'actor-0'))
  const summary = await pilotSummary({ database: db.database, participants, now: NOW })
  assert.equal(summary.coverage.participants, 60)
  assert.equal(summary.coverage.incomplete, true)
  assert.equal(summary.totals.reviews, 0)
  assert.equal(db.calls.length, 60)
  assert(!db.calls.includes('index-actor-60'))
})

test('unactivated accounts, malformed actors, and conflicting cohorts cannot leak identities', async () => {
  const db = memory()
  const participants = [
    participant('actor-a', '__proto__'),
    participant('actor-a', '__proto__'),
    participant('actor-b', 'Team B'),
    participant('actor-b', 'Team C'),
    participant('actor-c', 'x'.repeat(81)),
    participant('actor-d', 'Team\nD'),
    participant('actor-e', ' Team E '),
    participant('../bad'),
    participant('actor-f', 'Team F', 'pending'),
    participant(null),
    participant(undefined),
    null,
  ]
  const summary = await pilotSummary({ database: db.database, participants, now: NOW })
  assert.equal(summary.coverage.participants, 5)
  assert.deepEqual(
    summary.cohorts.map(({ name, participants }) => [name, participants]),
    [
      ['Team E', 1],
      ['Unassigned', 3],
      ['__proto__', 1],
    ],
  )
  assert.equal(summary.coverage.incomplete, true)
  assert.equal(db.calls.length, 5)
  assert.doesNotMatch(JSON.stringify(summary), /private.invalid|actor-|\.\.\/bad|Team\\nD/)
})

test('corrupt observation lists are bounded and stale or duplicate decisions are not overcounted', async () => {
  const db = memory()
  db.index('actor-a', [1, 2])
  const observations = [{ id: 'one' }, { id: 'one' }, null]
  const decisions = { one: { verdict: 'edit' }, stale: { verdict: 'exclude' } }
  for (let index = 3; index < 40; index++) {
    observations.push({ id: 'observation-' + index })
    decisions['observation-' + index] = { verdict: 'exclude' }
  }
  db.save(record(1, 'actor-a', { analysis: { observations }, decisions }))
  db.save(record(2, 'actor-a', { analysis: { observations: 'invalid' }, decisions: [] }))
  const summary = await pilotSummary({
    database: db.database,
    participants: [participant('actor-a')],
    now: NOW,
  })
  assert.equal(summary.totals.edits, 1)
  assert.equal(summary.totals.exclusions, 29)
  assert.equal(summary.coverage.incomplete, true)
})

test('invalid dependencies or generation time fail before storage access', async () => {
  const db = memory()
  await assert.rejects(pilotSummary({ database: db.database, participants: null, now: NOW }), TypeError)
  await assert.rejects(pilotSummary({ database: {}, participants: [], now: NOW }), TypeError)
  for (const now of [NaN, Infinity, '2026-12-19', 1e30])
    await assert.rejects(pilotSummary({ database: db.database, participants: [], now }), TypeError)
  assert.deepEqual(db.calls, [])
})
