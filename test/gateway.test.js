import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settings } from '../lib/config.js'
import { externalEditor, GatewayLimit } from '../lib/gateway.js'
import { workspace } from '../lib/service.js'
import { intake } from '../lib/intake.js'

const vars = {
  MASTRA_MODEL: 'anthropic/claude-sonnet-5.5',
  MASTRA_GATEWAY_API_KEY: 'test-placeholder',
  MASTRA_PROJECT_ID: '8f0e3edd-006d-4919-bc7b-bf8f45a341f8',
}
const request = { system: 'Select', prompt: '[]' }
const choice = { edits: [{ id: 'revision', excerpt: 'Release rc-180.' }] }
async function config(t, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'gateway-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return settings({ SEALBYTE_DIR: dir, ...vars, ...env })
}
function response(projectId) {
  return Response.json(
    {
      choices: [{ message: { content: JSON.stringify(choice) } }],
      usage: { prompt_tokens: 160, completion_tokens: 47 },
    },
    { headers: { 'x-gateway-project': projectId } },
  )
}

test('Mastra requires a complete configuration, with no partial fallback to another provider', async (t) => {
  for (const bad of [
    { MASTRA_PROJECT_ID: '' },
    { MASTRA_MODEL: 'no-provider' },
    { MASTRA_DAILY_LIMIT: '0' },
    { MASTRA_GATEWAY_API_KEY: '' },
  ]) {
    const settings = await config(t, { ...bad, AI_MODEL: 'another', AI_GATEWAY_API_KEY: 'different' })
    assert.equal(externalEditor(settings), undefined)
  }
})
test('Mastra reserves capacity first, checks the project and sends only the selection prompt', async (t) => {
  const settings = await config(t)
  const order = []
  const meter = {
    reserve: async () => {
      order.push('reserve')
      return '2026-11-01'
    },
    complete: async (day, usage) => {
      assert.equal(day, '2026-11-01')
      assert.equal(usage.completion_tokens, 47)
      order.push('complete')
    },
  }
  const send = async (url, options) => {
    order.push('send')
    assert.equal(url, 'https://gateway-api.mastra.ai/v1/chat/completions')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer ' + vars.MASTRA_GATEWAY_API_KEY)
    const data = JSON.parse(options.body)
    assert.equal(data.model, vars.MASTRA_MODEL)
    assert.equal(data.response_format.type, 'json_schema')
    assert.equal(data.response_format.json_schema.strict, true)
    assert.deepEqual(
      data.messages.map((r) => r.content),
      [request.system, request.prompt],
    )
    assert(!options.body.includes(vars.MASTRA_PROJECT_ID))
    return response(settings.projectId)
  }
  assert.deepEqual(await externalEditor(settings, { send, meter })(request), choice)
  assert.deepEqual(order, ['reserve', 'send', 'complete'])
  for (const wrong of ['other', '']) {
    await assert.rejects(
      externalEditor(settings, { send: async () => response(wrong), meter })(request),
      /project mismatch/,
    )
  }
  assert.equal(order.filter((x) => x === 'complete').length, 1)
})
test('budget exhaustion and unavailable production metering stop before an outbound request', async (t) => {
  const settings = { ...(await config(t)), hosted: true }
  let sends = 0
  const send = async () => {
    sends++
    return response(settings.projectId)
  }
  await assert.rejects(externalEditor(settings, { send })(request), /Missing usage/)
  await assert.rejects(
    externalEditor(settings, { send, meter: { reserve: async () => null } })(request),
    GatewayLimit,
  )
  await assert.rejects(
    externalEditor(settings, {
      send,
      meter: {
        reserve: async () => {
          throw Error('offline')
        },
      },
    })(request),
    /offline/,
  )
  assert.equal(sends, 0)
})
test('Mastra consent binds gateway, model and server project through retry', async (t) => {
  const settings = await config(t)
  const service = workspace(settings)
  const list = await service.request('list', {}, 'owner')
  assert.equal(list.gateway, 'Mastra')
  assert.equal(list.generator, vars.MASTRA_MODEL)
  const input = {
    title: 'Comparison',
    revision: 'rc-180',
    mode: 'light',
    documents: [{ name: 'release', text: 'Release rc-180.' }],
    allowExternal: true,
  }
  for (const change of [
    {},
    { editor: 'other', gateway: list.gateway },
    { gateway: 'other', editor: list.generator },
  ])
    await assert.rejects(service.request('create', { ...input, ...change }, 'owner'), { status: 409 })
  const { record } = await service.request(
    'create',
    { ...input, gateway: list.gateway, editor: list.generator },
    'owner',
  )
  assert.equal(record.editor, list.generator)
  for (const privateValue of [settings.projectId, settings.gatewayKey])
    assert(!JSON.stringify([list, record]).includes(privateValue))
  for (const change of [{ generator: 'other' }, { gateway: undefined }, { projectId: 'new' }])
    await assert.rejects(workspace({ ...settings, ...change }).request('run', record, 'owner'), {
      status: 409,
    })
  const { record: done } = await service.request('run', record, 'owner')
  assert.equal(done.status, 'review')
  assert.equal(done.analysis.metrics.generated, false)
})
test('common gateway, platform, database and signing credentials are rejected at intake', () => {
  for (const prefix of ['msk-gateway-', 'sk_', 'sb_secret_', 'signkey-prod-']) {
    assert.throws(
      () =>
        intake({
          title: 'Private',
          revision: 'rc-180',
          documents: [{ name: 'sample', text: prefix + 'x'.repeat(32) }],
        }),
      { status: 400 },
    )
  }
})
