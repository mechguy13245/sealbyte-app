import assert from 'node:assert/strict'
import test from 'node:test'
import replication from '../evaluation/replication.json' with { type: 'json' }
import { analyze } from '../lib/engine.js'
import { embed, MODEL } from '../lib/model.js'

const jobs = replication.filter(({ documents }) => documents[0].text.startsWith('Results for #'))
const workflows = replication.filter(({ url }) => url.includes('/actions/runs/'))

async function review({ title, revision, mode, documents }) {
  const { observations } = await analyze({ title, revision, mode, documents }, { embed, model: MODEL })
  const [identity, validation, approval] = observations
  assert.equal(approval.kind, 'gap')
  return { identity, validation }
}

test('openQA identifies the complete build and cites the overall outcome, including failures', async () => {
  assert.equal(jobs.length, 3)
  for (const row of jobs) {
    const { identity, validation } = await review(row)
    const quote = row.documents[0].text
    assert.equal(identity.kind, 'supported')
    assert.deepEqual(identity.citations, [{ source: 0, quote }])
    assert.equal(validation.kind, row.expected[1] === 'S' ? 'supported' : 'gap')
    assert.deepEqual(validation.citations, [{ source: 0, quote }])
    if (quote.endsWith('failed')) assert.match(validation.title, /failed/i)
  }
})

test('neither the openQA header and counts nor a detached result establish a pass', async () => {
  const row = jobs.find(({ expected }) => expected[1] === 'S')
  const [doc] = row.documents
  const split = doc.text.lastIndexOf('\n')
  for (const text of [doc.text.slice(0, split), doc.text.slice(split + 1)]) {
    const { identity, validation } = await review({ ...row, documents: [{ ...doc, text }] })
    assert.equal(identity.kind, text.startsWith('Results for #') ? 'supported' : 'gap')
    assert.equal(validation.kind, 'gap')
  }
})

test('Actions cites both status and test context and leaves a missing push revision unnamed', async () => {
  assert.equal(workflows.length, 3)
  for (const row of workflows) {
    const { identity, validation } = await review(row)
    assert.equal(identity.kind, row.expected[0] === 'S' ? 'supported' : 'gap')
    assert.equal(validation.kind, row.expected[1] === 'S' ? 'supported' : 'gap')
    if (identity.kind === 'gap') assert.match(validation.draft, /does not name/)
    if (validation.kind === 'gap') assert.match(validation.title, /failed/i)
    assert.deepEqual(
      validation.citations,
      row.documents
        .map(({ text: quote }, source) => ({ source, quote }))
        .filter(({ quote }) => /Status\n|on: push/.test(quote)),
    )
  }
})

test('a push with success, completed jobs or a duration alone cannot establish test success', async () => {
  const split = workflows.find(({ documents }) => documents[0].text.includes('Status\nSuccess'))
  for (const doc of split.documents) {
    const { validation } = await review({ ...split, documents: [doc] })
    assert.equal(validation.kind, 'gap')
  }
  const failed = workflows.find(({ expected }) => expected[1] === 'G')
  const withoutStatus = failed.documents.filter(({ text }) => !text.startsWith('Status'))
  assert.equal((await review({ ...failed, documents: withoutStatus })).validation.kind, 'gap')
  const combined = workflows.find(({ documents }) =>
    documents.some(({ text }) => text.includes('Artifacts\n')),
  )
  const doc = combined.documents[1]
  const text = doc.text.slice(0, doc.text.indexOf('\nArtifacts'))
  const { validation } = await review({ ...combined, documents: [{ ...doc, text }] })
  assert.equal(validation.kind, 'gap')
})

test('semantic review of split workflow exports keeps both outcome and context', async () => {
  for (const { title, revision, mode, documents } of workflows) {
    let called = false
    const data = await analyze(
      { title, revision, mode, documents, allowExternal: true, reasoning: true },
      {
        embed,
        model: MODEL,
        generate: async ({ prompt }) => {
          called = true
          const { topics, passages } = JSON.parse(prompt)
          for (const topic of topics) for (const index of topic.cited) assert.ok(passages[index])
          // An unusable suggestion must leave the original evidence intact.
          return { reviews: [{}] }
        },
      },
    )
    assert.ok(called)
    const [identity, validation] = data.observations
    assert.ok(identity.citations.length <= 1)
    for (const entry of validation.citations)
      assert.ok(documents[entry.source].text.includes(entry.quote))
    if (
      documents.some((d) => d.text.includes('Status')) &&
      documents.every((d) => !d.text.includes('Artifacts'))
    )
      assert.equal(validation.citations.length, 2)
  }
})
