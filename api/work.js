import { settings, mac } from '../lib/config.js'
import { workspace } from '../lib/service.js'
import { accounts, providerSettings } from '../lib/accounts.js'
import { fail, store } from '../lib/storage.js'
import { MODEL } from '../lib/model.js'
import { workspaceAccess } from '../lib/access.js'
import { admission } from '../lib/admission.js'
import { pilotSummary } from '../lib/pilot.js'

function reply(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(data))
}
// Room for 150,000 characters of evidence after JSON escaping and UTF-8 encoding.
const limit = 1024 * 1024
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
  const database = options?.database || store(config)
  const jobs = workspace(config, { ...options, database })
  const directory = admission(config, database)
  const identity = accounts(config, database, options?.providerFactory, directory)
  const managementActions = new Set([
    'accessList',
    'approveAccount',
    'revokeAccount',
    'createInvitation',
    'revokeInvitation',
  ])
  const accountActions = new Set([
    'makeKey',
    'restoreKey',
    'getDraft',
    'saveDraft',
    'authStart',
    'authFinish',
    'signOut',
  ])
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
      const ctx = await identity.identify(req, res, payload)
      const { actor, scope, profile } = ctx
      const access = workspaceAccess(config, profile)
      if (!actor && payload.action !== 'verify') fail(403, 'Session ended. Reload to open a workspace.')
      if (
        !access.allowed &&
        !['list', 'authStart', 'authFinish', 'signOut', 'verify', 'invitationInfo'].includes(
          payload.action,
        )
      )
        fail(403, 'Sign in with an approved Google account to use SealByte.')
      if (payload.action !== 'list' && (profile || payload.workspace) && payload.workspace !== scope)
        fail(409, 'The active workspace changed. Reload before continuing.')
      const ip = config.hosted
        ? req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip']
        : req.socket.remoteAddress
      const network = mac(config, 'limit', String(ip))
      if (payload.action === 'invitationInfo') {
        await jobs.rate(network, 'invitation')
        return reply(res, 200, await directory.invitationInfo(payload.token))
      }
      if (payload.action === 'acceptInvitation') {
        await jobs.rate(network, 'invitation')
        return reply(res, 200, await directory.accept(ctx, payload.token))
      }
      if (managementActions.has(payload.action)) {
        if (!access.owner) fail(403, 'Only a SealByte owner can manage access and pilot measurements.')
        await jobs.rate(network, 'management')
        return reply(res, 200, await directory.manage(ctx, payload))
      }
      if (payload.action === 'pilotSummary') {
        const participants = await directory.participants(ctx)
        await jobs.rate(network, 'management')
        return reply(res, 200, await pilotSummary({ database, participants }))
      }
      if (accountActions.has(payload.action))
        return reply(
          res,
          200,
          await identity.action(ctx, payload, res, () => jobs.rate(network, 'account')),
        )
      const input =
        payload.action === 'list' && !access.allowed ? { ...payload, history: false } : payload
      const result = await jobs.request(payload.action, input, actor, network)
      if (payload.action === 'list')
        Object.assign(result, {
          profile,
          workspace: scope,
          methods: config.auth?.enabled.filter((method) => method === 'google') ?? [],
          access,
        })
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
      config.auth = providerSettings(process.env)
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
