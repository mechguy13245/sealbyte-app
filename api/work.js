import { settings, mac } from '../lib/config.js'
import { workspace } from '../lib/service.js'
import { accounts, providerSettings } from '../lib/accounts.js'
import { fail, store } from '../lib/storage.js'
import { MODEL } from '../lib/model.js'
import { workspaceAccess } from '../lib/access.js'
import { admission } from '../lib/admission.js'
import { pilotSummary } from '../lib/pilot.js'

function reply(res, status, data, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  })
  res.end(JSON.stringify(data))
}
// The public website may only submit access requests, without cookies.
const cors = (origin) => ({
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '600',
  Vary: 'Origin',
})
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
    'dismissRequest',
  ])
  const publicActions = [
    'list',
    'authStart',
    'authFinish',
    'signOut',
    'verify',
    'invitationInfo',
    'requestAccess',
    // A signed edition is read-only. Its unguessable, expiring token is the access.
    'shared',
  ]
  const networkOf = (req) =>
    mac(
      config,
      'limit',
      String(
        config.hosted
          ? req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip']
          : req.socket.remoteAddress,
      ),
    )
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
    const website = config.websiteOrigins?.has(req.headers.origin) ? req.headers.origin : null
    const headers = website ? cors(website) : {}
    try {
      if (req.method === 'OPTIONS') {
        if (!website) return reply(res, 403, { error: 'Cross-origin requests are not allowed.' })
        res.writeHead(204, headers)
        return res.end()
      }
      if (req.method === 'GET')
        return reply(res, 200, {
          model: MODEL,
          revision: config.revision,
          publicKey: config.publicKey,
          ready: true,
          backgroundRecovery: !!options?.schedule,
        })
      if (req.method !== 'POST') return reply(res, 405, { error: 'POST required.' })
      if (req.headers.origin !== config.origin && !website)
        fail(403, 'Open the workspace on its official domain.')
      const payload = await body(req)
      if (website) {
        if (payload.action !== 'requestAccess') fail(403, 'Open the workspace on its official domain.')
        await jobs.rate(networkOf(req), 'request')
        return reply(res, 200, await directory.request({ ...payload, source: 'website' }), headers)
      }
      const ctx = await identity.identify(req, res, payload)
      const { actor, scope, profile } = ctx
      const access = workspaceAccess(config, profile)
      if (!actor && payload.action !== 'verify') fail(403, 'Session ended. Reload to open a workspace.')
      if (!access.allowed && !publicActions.includes(payload.action))
        fail(403, 'Sign in with an approved Google account to use SealByte.')
      if (access.reviewer && payload.action === 'create')
        fail(
          403,
          'Your account can review releases you are invited to. Ask a SealByte owner for a workspace to start your own reviews.',
        )
      if (payload.action !== 'list' && (profile || payload.workspace) && payload.workspace !== scope)
        fail(409, 'The active workspace changed. Reload before continuing.')
      const network = networkOf(req)
      if (payload.action === 'requestAccess') {
        await jobs.rate(network, 'request')
        return reply(res, 200, await directory.request({ ...payload, source: 'app' }))
      }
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
      if (payload.action === 'shared') await jobs.rate(network, 'shared')
      // Validate a named peer before freezing the draft, then admit only that account.
      const peer =
        payload.action === 'submit' && payload.peerEmail !== undefined && payload.peerEmail !== ''
          ? directory.peerEmail(ctx, payload.peerEmail)
          : null
      if (peer && access.reviewer) fail(403, 'Only workspace members can invite a peer reviewer.')
      const result = await jobs.request(payload.action, input, actor, network)
      if (peer && result.token) {
        try {
          result.peer = await directory.invitePeer(ctx, {
            email: peer,
            returnTo: 'invite/' + result.record.id + '/' + result.token,
            expiresAt: result.record.inviteExpiresAt,
          })
        } catch (error) {
          result.peer = {
            email: peer,
            error: error.status
              ? error.message
              : 'Peer access could not be prepared. Replace the invitation to try again.',
          }
        }
      }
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
        return reply(res, error.status, { error: error.message }, headers)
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
