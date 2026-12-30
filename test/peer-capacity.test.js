import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { settings } from '../lib/config.js'
import { store } from '../lib/storage.js'
import { workspace } from '../lib/service.js'

const quote = 'Release rc-104 passed 34 regression tests.'
const release = {
  title: 'Synthetic release',
  revision: 'rc-104',
  mode: 'light',
  documents: [{ name: 'notes.md', text: quote }],
}

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'sb-peer-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const config = settings({ SEALBYTE_DIR: dir })
  const database = store(config)
  const { request } = workspace(config, {
    database,
    infer: async () => ({
      summary: 'Tests passed.',
      observations: [
        {
          id: 'o1',
          title: 'Tests',
          category: 'testing',
          kind: 'supported',
          draft: 'Tests passed.',
          citations: [{ source: 0, quote }],
        },
      ],
      metrics: {},
    }),
  })
  async function invite(lead) {
    let { record } = await request('create', release, lead)
    const { id } = record
    ;({ record } = await request('run', { id, version: record.version }, lead))
    ;({ record } = await request(
      'decide',
      { id, version: record.version, observationId: 'o1', verdict: 'accept' },
      lead,
    ))
    const { token } = await request('submit', { id, version: record.version, name: 'Lead' }, lead)
    return { id, token }
  }
  return { request, database, invite, config }
}

test('legacy peer history permits a 31st join and leaves all 30 lead slots available', async (t) => {
  const { request, database, invite } = await fixture(t)
  for (let i = 0; i < 30; i++) await request('join', await invite('lead-' + i), 'peer')
  const { value, etag } = await database.read('index-peer')
  for (const row of value.rows) delete row.role
  await database.write('index-peer', value, etag)
  const invitation = await invite('next')
  await Promise.all([request('join', invitation, 'peer'), request('create', release, 'peer')])
  for (let i = 1; i < 30; i++) await request('create', release, 'peer')
  await assert.rejects(request('create', release, 'peer'), { status: 429, message: /review you lead/ })
  const { records } = await request('list', {}, 'peer')
  assert.equal(records.length, 61)
  assert.equal(records.filter((row) => row.role === 'peer').length, 31)
})

test('full peer history preserves pending reviews and rotates only signed entries', async (t) => {
  const { request, invite, database, config } = await fixture(t)
  const joined = []
  for (let i = 0; i < 60; i++) {
    const { record } = await request('join', await invite('lead-' + i), 'peer')
    joined.push(record)
  }
  const invitation = await invite('next')
  await assert.rejects(request('join', invitation, 'peer'), { status: 429, message: /Finish one/ })
  const { id, version } = joined[1]
  await request('sign', { id, version, name: 'Peer' }, 'peer')
  const failed = workspace(config, {
    database: {
      ...database,
      write(path, ...args) {
        if (path === 'review-' + invitation.id) throw Error('Join failed')
        return database.write(path, ...args)
      },
    },
  })
  await assert.rejects(failed.request('join', invitation, 'peer'), /Join failed/)
  const restored = await request('list', {}, 'peer')
  assert.equal(restored.records.length, 60)
  assert(restored.records.some((row) => row.id === id))
  await request('join', invitation, 'peer')
  const { records } = await request('list', {}, 'peer')
  assert.equal(records.length, 60)
  assert(records.some((row) => row.id === joined[0].id))
  assert(records.some((row) => row.id === invitation.id))
  assert(!records.some((row) => row.id === id))
  assert.equal((await request('get', { id }, 'peer')).record.status, 'signed')
  assert.equal((await request('list', {}, 'lead-1')).records[0].id, id)
})
