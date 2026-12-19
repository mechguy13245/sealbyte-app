import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { get, put, del, BlobError, BlobPreconditionFailedError, BlobNotFoundError } from '@vercel/blob'

export const DAY = 86400000
export function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}
const conflict = () => fail(409, 'This review changed. Reload the latest version.')
const etag = (bytes) => createHash('sha256').update(bytes).digest('hex')

function seal(key, path, value) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(path))
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), data])
}
function open(key, path, bytes) {
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
  decipher.setAAD(Buffer.from(path))
  decipher.setAuthTag(bytes.subarray(12, 28))
  return JSON.parse(
    Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'),
  )
}

function readDisk(path) {
  try {
    return readFileSync(path)
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}
// A transient read outage must not cause the caller to repeat a paid model run.
// Retry only the private GET. Decryption failures, throttling and writes are final.
async function privateBlob(getBlob, path, token) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await getBlob(path, { access: 'private', token, useCache: false })
    } catch (error) {
      if (error instanceof BlobNotFoundError) return null
      const transient =
        error instanceof BlobError && /Failed to fetch blob: 50[0234]\b/.test(error.message)
      if (!transient || attempt >= 2) throw error
      await wait(150 * 2 ** attempt)
    }
  }
}

export function store(config, getBlob = get, putBlob = put) {
  const { blobToken: token, dir, secret } = config
  const local = dir && join(dir, 'records')
  if (local) mkdirSync(local, { recursive: true, mode: 0o700 })
  const location = (key) => {
    if (!/^[\w-]{1,128}$/.test(key)) throw Error('Invalid storage key')
    return local ? join(local, key + '.bin') : 'evidence/v1/' + key + '.bin'
  }
  async function read(key) {
    const path = location(key)
    if (local) {
      const bytes = readDisk(path)
      return bytes && { value: open(secret, key, bytes), etag: etag(bytes) }
    }
    const obj = await privateBlob(getBlob, path, token)
    if (!obj) return null
    const bytes = Buffer.from(await new Response(obj.stream).arrayBuffer())
    // Compressed GET responses can mark the object tag weak. Blob conditions
    // expect the quoted object version returned by HEAD and PUT.
    const blobTag = obj.blob.etag.replace(/^W\//, '')
    return { value: open(secret, key, bytes), etag: blobTag }
  }
  async function write(key, value, previous) {
    const bytes = seal(secret, key, value)
    const path = location(key)
    if (local) {
      const before = readDisk(path)
      if (before ? etag(before) !== previous : !!previous) conflict()
      const temp = path + '.tmp'
      writeFileSync(temp, bytes, { mode: 0o600 })
      renameSync(temp, path)
      return etag(bytes)
    }
    // Access grants and revocation generations must survive review retention.
    // Only an explicit null deadline opts into durable control-plane storage.
    const lifetime =
      value.expiresAt === null
        ? {}
        : { ttlDays: Math.max(1, Math.ceil((Date.parse(value.expiresAt) - Date.now()) / DAY)) }
    try {
      const result = await putBlob(path, bytes, {
        token,
        access: 'private',
        ...lifetime,
        addRandomSuffix: false,
        allowOverwrite: Boolean(previous),
        ...(previous ? { ifMatch: previous } : {}),
      })
      return result.etag
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError || /already exists/i.test(error.message))
        conflict()
      throw error
    }
  }
  async function remove(key, previous) {
    if (!previous) conflict()
    const path = location(key)
    if (local) {
      const bytes = readDisk(path)
      if (!bytes || etag(bytes) !== previous) conflict()
      unlinkSync(path)
    } else {
      try {
        await del(path, { token, ifMatch: previous })
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) conflict()
        throw error
      }
    }
  }
  function sweepDisk() {
    if (!local) return
    for (const file of readdirSync(local)) {
      if (!file.endsWith('.bin')) continue
      const path = join(local, file)
      const value = open(secret, file.slice(0, -4), readFileSync(path))
      if (Date.parse(value.expiresAt) <= Date.now()) unlinkSync(path)
    }
  }
  return { read, write, remove, sweepDisk }
}
