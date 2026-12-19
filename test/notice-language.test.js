import assert from 'node:assert/strict'
import test from 'node:test'
import rows from '../evaluation/replication.json' with { type: 'json' }
import { analyze } from '../lib/engine.js'
import { embed, MODEL } from '../lib/model.js'

// Retrospective coverage, added after the independent replication measurement.
async function findings(id, sourceOnly) {
  const { title, revision, mode, documents } = rows.find((row) => row.id === id)
  const input = {
    title,
    revision,
    mode,
    documents: sourceOnly === undefined ? documents : [documents[sourceOnly]],
  }
  const { observations } = await analyze(input, { embed, model: MODEL })
  for (const observation of observations) {
    for (const { source, quote } of observation.citations)
      assert.ok(input.documents[source].text.includes(quote))
  }
  return Object.fromEntries(observations.map((o) => [o.id, o.kind]))
}
test('a repository boundary or diff does not establish a successful outcome', async () => {
  for (const id of [
    'fresh-k2-scope',
    'fresh-jupiter-scope',
    'fresh-miden-diff',
    'fresh-uma-dispute-router',
  ]) {
    const result = await findings(id)
    assert.equal(result.scope, 'supported', id)
    assert.equal(result.validation, 'gap')
    assert.equal(result.approval, 'gap')
  }
})
test('a vote with a complete tally requires its original release motion', async () => {
  assert.equal((await findings('fresh-lucene-980-rc1')).approval, 'supported')
  assert.equal((await findings('fresh-lucene-980-rc1', 1)).approval, 'gap')
  const failed = await findings('fresh-lucene-900-rc2')
  assert.equal(failed.approval, 'gap')
  assert.equal(failed.limitations, 'supported')
})
test('documented default changes and upgrade prerequisites have separate evidence', async () => {
  for (const id of ['fresh-debian-bookworm', 'fresh-freebsd-142', 'fresh-openssh-99']) {
    const row = await findings(id)
    assert.equal(row.changes, 'supported')
    assert.equal(row.limitations, 'supported')
    assert.equal(row.approval, 'gap')
  }
})
