import { settings, session, mac } from '../lib/config.js'
import { workspace } from '../lib/service.js'
import { fail } from '../lib/storage.js'
import { MODEL } from '../lib/model.js'

function reply(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(data))
}
const limit = 384 * 1024
async function body(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']))
    fail(415, 'Use JSON for this request.')
  if (Number(req.headers['content-length']) > limit) fail(413, 'This request is too large.')
  let data
  try {
    data = req.body
    if (data === undefined) {
      const chunks = []
      let size = 0
      for await (const part of req) {
        size += part.length
        if (size > limit) fail(413, 'This request is too large.')
        chunks.push(part)
      }
      data = Buffer.concat(chunks)
    }
    if (Buffer.isBuffer(data) || typeof data === 'string') data = JSON.parse(String(data))
  } catch (error) {
    if (error.status === 413) throw error
    fail(400, 'Invalid JSON.')
  }
  if (typeof data?.action !== 'string') fail(400, 'Choose a workspace action.')
  if (Buffer.byteLength(JSON.stringify(data)) > limit) fail(413, 'This request is too large.')
  return data
}

export function createHandler(config, options) {
  const jobs = workspace(config, options)
  return async (req, res) => {
    try {
      if (req.method === 'GET')
        return reply(res, 200, {
          model: MODEL,
          revision: config.revision,
          publicKey: config.publicKey,
          ready: true,
          backgroundRecovery: !!options?.schedule,
        })
      if (req.method !== 'POST') return reply(res, 405, { error: 'POST required.' })
      if (req.headers.origin !== config.origin) fail(403, 'Open the workspace on its official domain.')
      const payload = await body(req)
      const actor = session(config, req, res, payload.action === 'list')
      const ip = config.hosted
        ? req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip']
        : req.socket.remoteAddress
      const network = mac(config, 'limit', String(ip))
      const result = await jobs.request(payload.action, payload, actor, network)
      reply(res, 200, result)
    } catch (error) {
      if ([400, 403, 404, 409, 413, 415, 429, 503].includes(error.status))
        return reply(res, error.status, { error: error.message })
      console.error('Workspace request failed', error.constructor?.name)
      reply(res, 503, { error: 'Workspace temporarily unavailable. Refresh to check saved work.' })
    }
  }
}

let handler
export default async function work(req, res) {
  try {
    if (!handler) {
      const config = settings()
      let schedule
      if (process.env.INNGEST_SIGNING_KEY && process.env.INNGEST_EVENT_KEY) {
        const { scheduler } = await import('../lib/recovery.js')
        schedule = scheduler()
      }
      handler = createHandler(config, { schedule })
    }
    await handler(req, res)
  } catch {
    reply(res, 503, { error: 'Production workspace is unavailable.' })
  }
}
