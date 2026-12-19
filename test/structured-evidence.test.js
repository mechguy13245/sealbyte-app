import assert from 'node:assert/strict'
import test from 'node:test'
import holdout from '../evaluation/holdout.json' with { type: 'json' }
import { analyze } from '../lib/engine.js'
import { embed, MODEL } from '../lib/model.js'
import { packageTest } from '../lib/test-summary.js'

// Retrospective regression checks. Use the original excerpts or isolate a source.
async function review({ title, revision, mode, documents }) {
  const { observations } = await analyze({ title, revision, mode, documents }, { embed, model: MODEL })
  return Object.fromEntries(observations.map((item) => [item.id, item]))
}

const packages = holdout.filter(({ documents }) =>
  documents.some(({ text }) => text.split('\t').length === 7 && !text.includes('\n')),
)
const votes = holdout.filter(({ documents }) => /\[vote\]/i.test(documents[0].text))

test('package results cite the complete row and identify the tested version, not the trigger', async () => {
  assert.ok(packages.length)
  for (const row of packages) {
    const quote = row.documents[1].text
    const result = quote.split('\t').at(-1).trim()
    assert.deepEqual(packageTest(quote), { version: row.revision, result })
    assert.equal(packageTest(quote.slice(0, quote.lastIndexOf('\t'))), null)
    const { validation, approval } = await review(row)
    assert.equal(validation.kind, result === 'pass' ? 'supported' : 'gap')
    assert.deepEqual(validation.citations, [{ source: 1, quote }])
    assert.equal(approval.kind, 'gap')
    const trigger = quote.split('\t')[1].split('/')[1]
    if (trigger !== row.revision) {
      const other = await review({ ...row, revision: trigger })
      assert.equal(other.revision.kind, 'gap')
      assert.equal(other.validation.kind, 'gap')
    }
  }
})

test('expected passes without the unexpected failure count leave validation unresolved', async () => {
  const row = holdout.find(
    ({ documents: [{ text }] }) =>
      text.includes('# of expected passes') && !text.includes('# of unexpected failures'),
  )
  assert.equal((await review(row)).validation.kind, 'gap')
})

test('release notices separate a completed vote from testing and later work', async () => {
  assert.ok(votes.length)
  for (const row of votes) {
    const [, decision] = row.documents
    const { approval, validation, limitations, changes } = await review(row)
    assert.equal(validation.kind, 'gap')
    if (row.expected[2] === 'S') {
      assert.equal(approval.kind, 'supported')
      assert.deepEqual(approval.citations, [{ source: 1, quote: decision.text }])
    } else assert.equal(approval.kind, 'gap')
    if (limitations) {
      assert.equal(limitations.kind, 'supported')
      assert.deepEqual(limitations.citations, [
        { source: row.documents.length - 1, quote: row.documents.at(-1).text },
      ])
      assert.equal(changes.kind, 'gap')
    }
    if (/\bvote\b/i.test(decision.text)) {
      const isolated = await review({ ...row, documents: [decision] })
      assert.equal(isolated.approval.kind, 'gap')
      assert.equal(isolated.validation.kind, 'gap')
      if (isolated.limitations) assert.equal(isolated.limitations.kind, 'gap')
    }
  }
})

test('migration requirements and transfers document work without implying delivery', async () => {
  const migration = holdout.find(({ documents }) =>
    documents.some(({ text }) => /\brequired\b.*\bmigrate\b/.test(text)),
  )
  const transfer = holdout.find(({ documents }) =>
    documents.some(({ text }) => /^Withdrawn\n/.test(text)),
  )
  for (const row of [migration, transfer]) {
    const { limitations, changes, approval } = await review(row)
    assert.equal(limitations.kind, 'supported')
    assert.deepEqual(limitations.citations, [
      { source: 1, quote: row.documents[1].text.split('\n').at(-1) },
    ])
    assert.equal(changes.kind, 'gap')
    assert.equal(approval.kind, 'gap')
  }
  const [heading, entry] = transfer.documents
  const status = { ...entry, text: entry.text.split('\n')[0] }
  assert.equal((await review({ ...transfer, documents: [heading, status] })).limitations.kind, 'gap')
  assert.equal(
    (await review({ ...migration, documents: migration.documents.slice(1) })).limitations.kind,
    'gap',
  )
})

test('a repository audit establishes scope alone, including an explicit comparison range', async () => {
  const audits = holdout.filter(({ documents }) => documents[0].text.includes('audit of'))
  assert.ok(audits.length)
  for (const row of audits) {
    const { scope, approval, validation, changes, limitations } = await review(row)
    assert.equal(scope.kind, 'supported')
    assert.deepEqual(scope.citations, [{ source: 0, quote: row.documents[0].text }])
    for (const item of [approval, validation, changes, limitations]) assert.equal(item.kind, 'gap')
  }
})

test('terse changelog enhancements require release context and keep exact excerpts', async () => {
  const changelogs = holdout.filter(
    (row) => row.id.startsWith('hold-sqlite-') || row.id === 'hold-postgres-170',
  )
  assert.ok(changelogs.length >= 6)
  for (const row of changelogs) {
    const { changes } = await review(row)
    assert.equal(changes.kind, row.expected[4] === 'S' ? 'supported' : 'gap', row.id)
    if (changes.kind === 'supported')
      assert.ok(changes.citations.some((c) => row.documents[c.source].text.includes(c.quote)))
  }
  const standalone = changelogs.find((r) => r.id === 'hold-sqlite-3491')
  const withoutHeading = await review({ ...standalone, documents: standalone.documents.slice(1) })
  assert.equal(withoutHeading.changes.kind, 'gap')
})
