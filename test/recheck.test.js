import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { settings } from '../lib/config.js'
import { workspace } from '../lib/service.js'
import { analyze } from '../lib/engine.js'
import { intake } from '../lib/intake.js'

// Subject and result from https://lists.apache.org/thread/5nf1wnnxwsl85w1t9201fj6z8pk19043
const subject = '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2'
const vote = { name: 'Result', text: 'With  6 +1 votes (4 binding) the release is approved' }
const input = {
  title: 'Apache Arrow Rust',
  revision: '53.4.0',
  mode: 'light',
  documents: [{ name: 'Subject', text: subject }],
}
async function setup(t, infer, configOverrides = {}, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sealbyte-recheck-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const config = { ...settings({ SEALBYTE_DIR: dir }), ...configOverrides }
  const { request } = workspace(config, { infer })
  const {
    record: { id, version },
  } = await request('create', { ...input, ...overrides }, 'lead')
  const call = async (action, payload = {}, actor = 'lead') =>
    (await request(action, { id, ...payload }, actor)).record
  return { call, record: await call('run', { version }) }
}
test('a release vote closes a gap only after rechecking and an explicit lead decision', async (t) => {
  const { call, record } = await setup(t)
  const args = { version: record.version, observationId: 'approval' }
  assert.equal(record.analysis.observations.find((o) => o.id === 'approval').kind, 'gap')
  await assert.rejects(call('decide', { ...args, verdict: 'resolve', text: vote.text }), { status: 409 })
  await assert.rejects(call('recheck', args, 'outsider'), { status: 404 })
  await assert.rejects(call('recheck', { ...args, document: { ...vote, name: 'Subject' } }), {
    status: 400,
  })
  await assert.rejects(call('recheck', { ...args, document: { ...vote, text: subject } }), {
    status: 400,
  })
  const identity = await call('decide', { ...args, observationId: 'revision', verdict: 'accept' })
  const draft = await call('decide', { ...args, version: identity.version, verdict: 'accept' })
  const next = await call('recheck', { ...args, version: draft.version, document: vote })
  assert.notEqual(next.digest, record.digest)
  assert.equal(next.documents.length, 2)
  assert.equal(next.decisions.approval, undefined)
  assert.deepEqual(next.decisions.revision, identity.decisions.revision)
  const approval = next.analysis.observations.find((o) => o.id === 'approval')
  assert.equal(approval.kind, 'supported')
  assert.equal(approval.citations[0].source, 1)
  await assert.rejects(call('recheck', args), { status: 409 })
  const resolved = await call('decide', {
    ...args,
    version: next.version,
    verdict: 'resolve',
    text: vote.text,
  })
  assert.equal(resolved.decisions.approval.verdict, 'resolve')
  const complete = await call('decide', {
    version: resolved.version,
    observationId: 'validation',
    verdict: 'accept',
  })
  const submitted = await call('submit', { version: complete.version, name: 'Local reviewer' })
  await assert.rejects(call('recheck', { ...args, version: submitted.version }), { status: 409 })
})
test('failed or racing analysis cannot discard a prior decision', async (t) => {
  let attempt = 0,
    change
  const { call, record } = await setup(t, async (...args) => {
    attempt++
    if (attempt === 2) throw Error('interrupted')
    if (attempt === 3) await change()
    return analyze(...args)
  })
  const args = { version: record.version, observationId: 'approval', document: vote }
  await assert.rejects(call('recheck', args), { status: 503 })
  assert.deepEqual(await call('get'), record)
  change = () => call('decide', { ...args, verdict: 'accept' })
  await assert.rejects(call('recheck', args), { status: 409 })
  const updated = await call('get')
  assert.equal(updated.documents.length, 1)
  assert.equal(updated.decisions.approval.verdict, 'accept')
})
test('reasoning is opt-in and external rechecks need renewed consent', async (t) => {
  assert.throws(() => intake({ ...input, reasoning: true }), { status: 400 })
  const config = { gateway: 'Mastra', generator: 'test/model', gatewayKey: 'unused', projectId: 'local' }
  let runs = 0
  const { call, record } = await setup(
    t,
    async (data, options) => {
      assert.equal(data.reasoning, true)
      runs++
      return analyze(
        { ...data, allowExternal: false, reasoning: false },
        { ...options, generate: undefined },
      )
    },
    config,
    { allowExternal: true, reasoning: true, editor: config.generator, gateway: config.gateway },
  )
  const args = { version: record.version, observationId: 'approval', document: vote }
  assert.equal(record.reasoning, true)
  await assert.rejects(call('recheck', args), { status: 400 })
  assert.equal(runs, 1)
  await call('recheck', { ...args, allowExternal: true })
  assert.equal(runs, 2)
})
