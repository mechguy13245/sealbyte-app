import assert from 'node:assert/strict'
import test from 'node:test'
import development from '../evaluation/development.json' with { type: 'json' }
import { analyze } from '../lib/engine.js'
import { embed, MODEL } from '../lib/model.js'
import { packageTest } from '../lib/test-summary.js'

// Use the public excerpts verbatim. Some checks isolate a single source to
// verify what it can establish without the rest of the notice.
const record = (id) => development.find((row) => row.id === id)
async function review({ title, revision, mode, documents }, sources = documents) {
  const { observations } = await analyze(
    { title, revision, mode, documents: sources },
    { embed, model: MODEL },
  )
  return Object.fromEntries(observations.map((item) => [item.id, item]))
}

function supported(item, source, quote) {
  assert.equal(item.kind, 'supported', item.id)
  assert.deepEqual(item.citations, [{ source, quote }])
}

test('package results cite the full run, including the epoch or build suffix', async () => {
  for (const id of ['dev-ubuntu-file', 'dev-ubuntu-python-pip']) {
    const row = record(id)
    const text = row.documents[0].text
    const { revision, validation, approval } = await review(row)
    supported(revision, 0, text)
    supported(validation, 0, text)
    assert.ok(validation.draft.includes(row.revision))
    assert.equal(approval.kind, 'gap')
    const result = text.lastIndexOf('\n')
    assert.equal(packageTest(text.slice(0, result)), null)
    assert.equal(packageTest(text.slice(result + 1)), null)
  }
})

test('wrapped release motions and signed vote counts stay together and never imply testing', async () => {
  for (const id of ['dev-xtable', 'dev-graphar']) {
    const row = record(id)
    const { approval, validation } = await review(row)
    supported(approval, 0, row.documents[0].text)
    assert.equal(validation.kind, 'gap')
  }
  const cancelled = await review(record('dev-maka'))
  assert.equal(cancelled.approval.kind, 'gap')
  assert.equal(cancelled.approval.title, 'Release vote cancelled')
})

test('a vote result without a named motion needs its release subject', async () => {
  const row = record('dev-polaris')
  const [subject, result] = row.documents
  const { approval, validation } = await review(row)
  supported(approval, 1, result.text)
  assert.match(approval.draft, /does not name the selected revision/)
  assert.equal(validation.kind, 'gap')
  for (const source of [subject, result])
    assert.equal((await review(row, [source])).approval.kind, 'gap')
})

test('a completed audit names the reviewed repository without implying changes or approval', async () => {
  const row = record('dev-audit-837fb6b')
  const { scope, changes, approval } = await review(row)
  supported(scope, 0, row.documents[0].text)
  assert.equal(changes.kind, 'gap')
  assert.equal(approval.kind, 'gap')
})

test('fixing the testing package leaves the validation outcome unknown', async () => {
  const row = record('dev-go1-16-3')
  const { changes, validation, scope } = await review(row)
  supported(changes, 0, row.documents[0].text)
  assert.equal(validation.kind, 'gap')
  assert.equal(scope.kind, 'gap')
})

test('omitted fixes stay open while delivered fixes and user instructions cite different sentences', async () => {
  const omitted = await review(record('dev-go1-12-3'))
  assert.equal(omitted.changes.kind, 'gap')
  assert.equal(omitted.limitations.kind, 'supported')
  assert.match(omitted.limitations.citations[0].quote, /without its intended fix/)
  for (const id of ['dev-go1-12-4', 'dev-postgres-162']) {
    const row = record(id)
    const [fix, action] = row.documents.at(-1).text.split(/(?<=\.) /)
    const { changes, limitations, validation } = await review(row)
    supported(changes, row.documents.length - 1, fix)
    supported(limitations, row.documents.length - 1, action)
    assert.equal(validation.kind, 'gap')
  }
})

test('release entries distinguish new support and enhancement counts from a future default', async () => {
  const row = record('dev-sqlite-3460')
  const entry = row.documents[1]
  supported((await review(row)).changes, 1, entry.text)
  assert.equal((await review(row, [entry])).changes.kind, 'gap')
  const release = await review(record('dev-kube-130'))
  assert.equal(release.changes.kind, 'supported')
  assert.match(release.changes.citations[0].quote, /enhancements/)
  assert.equal((await review(record('dev-pandas-220'))).changes.kind, 'gap')
})

test('a package withdrawal with replacement guidance documents follow-up only', async () => {
  const row = record('dev-pypi-wheel')
  const [heading, status, guidance] = row.documents
  const { limitations, changes } = await review(row)
  supported(limitations, 1, status.text)
  assert.equal(changes.kind, 'gap')
  assert.equal((await review(row, [heading, guidance])).limitations.kind, 'gap')
  assert.equal((await review(row, [heading, status])).limitations.kind, 'gap')
})
