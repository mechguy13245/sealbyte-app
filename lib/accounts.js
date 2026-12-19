import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { mac, session } from './config.js'
import { DAY, fail } from './storage.js'
import { intakeDraft } from './intake.js'
import { normalizedEmail } from './access.js'
import { admission } from './admission.js'

const fresh = () => randomBytes(32).toString('base64url')
const expiry = (ms) => new Date(Date.now() + ms).toISOString()
const live = (row) => row && Date.parse(row.value.expiresAt) > Date.now()
const scopeChanged = () => fail(409, 'The active workspace changed. Reload before continuing.')

export function providerSettings(env) {
  const {
    SEALBYTE_AUTH_URL: url,
    SEALBYTE_AUTH_PUBLISHABLE_KEY: key,
    SEALBYTE_AUTH_METHODS: methods = '',
  } = env
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url) || !/^sb_publishable_[\w-]+$/.test(key)) return
  const requested = methods.split(',').map((m) => m.trim())
  const enabled = ['google'].filter((m) => requested.includes(m))
  if (enabled.length) return { url, key, enabled }
}

// Keep the provider's access and refresh tokens out of the browser and SealByte storage.
// A request-scoped PKCE client has no other browser or app sessions to sign out.
async function provider(auth, verifier) {
  const { createClient } = await import('@supabase/supabase-js')
  const values = new Map()
  const storageKey = 'sealbyte'
  const name = storageKey + '-code-verifier'
  if (verifier) values.set(name, verifier)
  const { auth: client } = createClient(auth.url, auth.key, {
    auth: {
      flowType: 'pkce',
      storageKey,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: true,
      storage: {
        getItem: (k) => values.get(k) ?? null,
        setItem: (k, v) => values.set(k, v),
        removeItem: (k) => values.delete(k),
      },
    },
  })
  return { client, getVerifier: () => values.get(name) }
}

export function accounts(
  config,
  database,
  providerFactory = provider,
  directory = admission(config, database),
) {
  const { read, write, remove } = database
  const name = (suffix) => (config.hosted ? '__Host-' : '') + 'sealbyte_' + suffix
  const cookie = (req, key) =>
    (req.headers.cookie || '')
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(name(key) + '='))
      ?.slice(name(key).length + 1)
  function setCookie(res, key, value, seconds) {
    const current = res.getHeader('Set-Cookie') || []
    const v =
      name(key) +
      '=' +
      value +
      '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
      seconds +
      (config.hosted ? '; Secure' : '')
    res.setHeader('Set-Cookie', [...[current].flat().filter((c) => !c.startsWith(name(key) + '=')), v])
  }
  async function start(res, identity, expiresAt = expiry(30 * DAY), commit) {
    const token = fresh()
    const path = 'login-' + mac(config, 'login', token)
    const etag = await write(path, { ...identity, expiresAt })
    try {
      await commit?.()
    } catch (error) {
      await remove(path, etag).catch(() => {})
      throw error
    }
    const remaining = Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000)
    setCookie(res, 'account', token, Math.max(0, remaining))
  }
  async function identify(req, res, payload) {
    const token = cookie(req, 'account')
    if (token) {
      const path = 'login-' + mac(config, 'login', token)
      const row = await read(path)
      if (live(row)) {
        const { actor, email, method, expiresAt, proof, googleOAuth, grantGeneration = 0 } = row.value
        const grant = method === 'google' ? await directory.lookup(email) : null
        let valid =
          method === 'google' &&
          googleOAuth === true &&
          config.auth?.enabled.includes('google') === true &&
          grant.allowed &&
          grant.generation === grantGeneration
        let deadline = expiresAt
        if (method === 'key') {
          const key = await read('backup-' + actor)
          valid = !config.access?.required && live(key) && key.value.proof === proof
          if (valid && key.value.expiresAt < deadline) deadline = key.value.expiresAt
        }
        if (valid)
          return {
            actor,
            path,
            row,
            profile: { method, email, expiresAt: deadline, ...(grant ? { role: grant.role } : {}) },
            scope: mac(config, 'scope', token),
          }
      }
      if (row) await remove(path, row.etag)
      setCookie(res, 'account', '', 0)
      if (payload.action !== 'list') scopeChanged()
    }
    let actor = session(config, req, res, payload.action === 'list')
    // A promoted workspace can no longer be opened with a copied guest cookie.
    if (actor && cookie(req, 'v1') && live(await read('backup-' + actor))) {
      actor = session(config, { headers: {} }, res, true)
      if (payload.action !== 'list') scopeChanged()
    }
    if (token) setCookie(res, 'account', '', 0)
    return { actor, profile: null, scope: actor && mac(config, 'scope', actor) }
  }
  async function draft(actor, payload) {
    const path = 'draft-' + actor
    const row = await read(path)
    const valid = live(row)
    const version = valid ? row.value.version : null
    if (payload.action === 'getDraft') return { draft: valid ? row.value.draft : null, version }
    if (payload.version !== version)
      fail(409, 'This draft changed in another tab. Reload to see the latest copy.')
    if (payload.draft === null) {
      if (row) await remove(path, row.etag)
      return { version: null }
    }
    const value = {
      version: randomUUID(),
      draft: intakeDraft(payload.draft),
      expiresAt: expiry(30 * DAY),
    }
    await write(path, value, row?.etag)
    return { version: value.version }
  }
  async function action(ctx, payload, res, rate) {
    const { actor, profile } = ctx
    if (!actor) fail(403, 'Open this workspace with browser cookies enabled.')
    if (payload.action === 'signOut') {
      if (ctx.row) await remove(ctx.path, ctx.row.etag)
      setCookie(res, 'account', '', 0)
      return { signedOut: true }
    }
    if (payload.action === 'saveDraft' || payload.action === 'getDraft') {
      if (!profile) fail(403, 'Save your workspace before syncing drafts.')
      return draft(actor, payload)
    }
    if (profile && !(profile.method === 'key' && payload.action === 'makeKey')) scopeChanged()
    await rate()
    if (payload.action === 'makeKey') {
      const initial = !profile && payload.draft ? intakeDraft(payload.draft) : null
      const key = 'sbr_' + actor + '.' + fresh()
      const proof = mac(config, 'backup', key)
      const previous = await read('backup-' + actor)
      if (live(previous) && previous.value.proof !== ctx.row?.value.proof) scopeChanged()
      const expiresAt = expiry(30 * DAY)
      // The backup pointer is the commit point. Until the draft and login
      // exist, no key becomes valid and the original guest cookie still works.
      await start(res, { actor, method: 'key', proof }, expiresAt, async () => {
        let staged
        if (initial) {
          staged = await write('draft-' + actor, { version: randomUUID(), draft: initial, expiresAt })
        }
        try {
          await write('backup-' + actor, { proof, expiresAt }, previous?.etag)
        } catch (error) {
          if (staged) await remove('draft-' + actor, staged).catch(() => {})
          throw error
        }
      })
      // Superseded sessions are already invalidated by the changed proof.
      if (ctx.row) await remove(ctx.path, ctx.row.etag).catch(() => {})
      // The private browser workspace was promoted. A later sign-out must not reopen it.
      setCookie(res, 'v1', '', 0)
      return { key }
    }
    if (payload.action === 'restoreKey') {
      const match = /^sbr_([\w-]{43})\.[\w-]{43}$/.exec(payload.key)
      const key = match && (await read('backup-' + match[1]))
      if (!live(key) || key.value.proof !== mac(config, 'backup', payload.key))
        fail(403, 'This recovery key is invalid or has expired.')
      await start(res, { actor: match[1], method: 'key', proof: key.value.proof }, key.value.expiresAt)
      return { signedIn: true }
    }
    const auth = config.auth
    if (!auth) fail(403, 'Sign-in is unavailable.')
    const path = 'challenge-' + actor
    const continuationPath = 'continuation-' + actor
    const previous = await read(path)
    if (payload.action === 'authStart') {
      const { method } = payload
      if (method !== 'google' || !auth.enabled.includes(method))
        fail(403, 'Use Google to sign in to SealByte.')
      const continuation = await read(continuationPath)
      if (payload.resume === true && !live(continuation))
        fail(
          403,
          'This sign-in attempt expired. Reopen the original invitation or private link to start again.',
        )
      const destination =
        payload.resume === true
          ? await directory.resume(continuation.value)
          : await directory.bind(payload)
      const { client, getVerifier } = await providerFactory(auth)
      const { data, error } = await client.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: config.origin + '/auth/callback', skipBrowserRedirect: true },
      })
      if (error || !data?.url?.startsWith(auth.url + '/auth/v1/authorize?'))
        fail(503, 'Google sign-in is unavailable.')
      const url = data.url
      const verifier = getVerifier()
      if (!verifier) fail(503, 'Could not start sign-in.')
      const flowId = randomUUID()
      const expiresAt = expiry(15 * 60000)
      const staged = await write(
        path,
        { method, verifier, flowId, ...destination, expiresAt },
        previous?.etag,
      )
      try {
        // Keep only the server-bound route and invitation proof for retry. The
        // OAuth challenge itself is still consumed once, even after failure.
        await write(continuationPath, { flowId, ...destination, expiresAt }, continuation?.etag)
      } catch (error) {
        await remove(path, staged).catch(() => {})
        throw error
      }
      return { url }
    }
    if (payload.action === 'authFinish') {
      if (
        payload.method !== 'google' ||
        !live(previous) ||
        previous.value.method !== payload.method ||
        !auth.enabled.includes(payload.method) ||
        !z.string().min(16).max(1024).safeParse(payload.code).success
      )
        fail(403, 'Start sign-in again with Google in this browser.')
      await remove(path, previous.etag)
      const { client } = await providerFactory(auth, previous.value.verifier)
      const { data, error } = await client.exchangeCodeForSession(payload.code)
      const user = data?.user
      // Dispose of the short-lived provider session even if its identity is unusable.
      if (data?.session || user) {
        const logout = await client.signOut({ scope: 'local' })
        if (logout?.error) fail(503, 'Could not finish sign-in. Try again.')
      }
      if (
        error ||
        !user?.email_confirmed_at ||
        !user.email ||
        !z.uuid().safeParse(user.id).success ||
        user.is_anonymous
      )
        fail(403, 'Sign-in expired. Start sign-in again with Google.')
      // A requested method is not authentication evidence. Require the provider's
      // OAuth response and its verified, linked Google identity. The primary
      // provider can remain "email" for accounts originally created in VidLash.
      const google = user.identities?.some(
        (identity) =>
          identity.provider === 'google' &&
          identity.identity_data?.email_verified === true &&
          normalizedEmail(identity.identity_data.email) === normalizedEmail(user.email),
      )
      if (!google || !data.session?.provider_token)
        fail(403, 'Use your approved Google account to sign in to SealByte.')
      const accountActor = mac(config, 'account', auth.url + '|' + user.id)
      const grant = await directory.prepare(user.email, accountActor, previous.value)
      await start(
        res,
        {
          actor: accountActor,
          email: normalizedEmail(user.email),
          method: 'google',
          googleOAuth: true,
          grantGeneration: grant.generation,
        },
        undefined,
        grant.commit,
      )
      const continuation = await read(continuationPath).catch(() => null)
      if (continuation?.value.flowId === previous.value.flowId)
        await remove(continuationPath, continuation.etag).catch(() => {})
      return { signedIn: true, ...(grant.returnTo ? { returnTo: grant.returnTo } : {}) }
    }
    fail(400, 'Unknown account action.')
  }
  return { identify, action }
}
