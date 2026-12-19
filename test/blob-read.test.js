import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BlobError, BlobNotFoundError } from '@vercel/blob'
import { store } from '../lib/storage.js'

const failure = (code) => new BlobError('Failed to fetch blob: ' + code + ' Error')

test('a transient private read returns the original encrypted record and write condition', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sealbyte-storage-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const secret = randomBytes(32)
  const rows = JSON.parse(await readFile(new URL('../evaluation/development.json', import.meta.url)))
  const entry = rows.find((row) => row.id === 'dev-gcc-gcc')
  assert.ok(entry)
  const local = store({ dir, secret })
  const localTag = await local.write('review-test', entry)
  assert.deepEqual(await local.read('review-test'), { value: entry, etag: localTag })
  const bytes = await readFile(join(dir, 'records', 'review-test.bin'))
  let reads = 0
  const service = store({ secret }, async (path, options) => {
    assert.equal(path, 'evidence/v1/review-test.bin')
    assert.equal(options.access, 'private')
    assert.equal(options.useCache, false)
    if (++reads === 1) throw failure(503)
    return { stream: new Response(bytes).body, blob: { etag: 'W/"latest"' } }
  })
  assert.deepEqual(await service.read('review-test'), { value: entry, etag: '"latest"' })
  assert.equal(reads, 2)
})

test('private reads stop after two retries and preserve the final error', async () => {
  let reads = 0
  const service = store({}, async () => {
    throw failure([500, 502, 504][reads++])
  })
  await assert.rejects(service.read('review-test'), /504/)
  assert.equal(reads, 3)
})

test('missing, forbidden, throttled and unreadable records never trigger retries', async () => {
  for (const status of [401, 403, 404, 429, 'corrupt']) {
    let reads = 0
    const service = store({ secret: randomBytes(32) }, async () => {
      reads++
      if (status === 404) throw new BlobNotFoundError()
      if (status === 'corrupt') return { stream: new Response('bad').body, blob: { etag: 'one' } }
      throw failure(status)
    })
    if (status === 404) assert.equal(await service.read('review-test'), null)
    else await assert.rejects(service.read('review-test'))
    assert.equal(reads, 1)
  }
})
