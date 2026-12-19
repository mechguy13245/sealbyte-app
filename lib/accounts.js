import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { mac, session } from './config.js'
import { DAY, fail } from './storage.js'
import { intakeDraft } from './intake.js'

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
  const enabled = ['google', 'email'].filter((m) => methods.split(',').includes(m))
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

export function accounts(config, database, providerFactory = provider) {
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
  async function start(res, identity) {
    const token = fresh()
    const expiresAt = expiry(30 * DAY)
    await write('login-' + mac(config, 'login', token), { ...identity, expiresAt })
    setCookie(res, 'account', token, 30 * 86400)
  }
  async function identify(req, res, payload) {
    const token = cookie(req, 'account')
    if (token) {
      const path = 'login-' + mac(config, 'login', token)
      const row = await read(path)
      if (live(row)) {
        const { actor, email, method, expiresAt, proof } = row.value
        let valid = true
        if (method === 'key') {
          const key = await read('backup-' + actor)
          valid = live(key) && key.value.proof === proof
        }
        if (valid)
          return {
            actor,
            path,
            row,
            profile: { method, email, expiresAt },
            scope: mac(config, 'scope', token),
          }
      }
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
      if (!profile && payload.draft) intakeDraft(payload.draft)
      const key = 'sbr_' + actor + '.' + fresh()
      const proof = mac(config, 'backup', key)
      const previous = await read('backup-' + actor)
      if (live(previous) && previous.value.proof !== ctx.row?.value.proof) scopeChanged()
      await write('backup-' + actor, { proof, expiresAt: expiry(30 * DAY) }, previous?.etag)
      await start(res, { actor, method: 'key', proof })
      if (ctx.row) await remove(ctx.path, ctx.row.etag)
      // The private browser workspace was promoted. A later sign-out must not reopen it.
      setCookie(res, 'v1', '', 0)
      return { key }
    }
    if (payload.action === 'restoreKey') {
      const match = /^sbr_([\w-]{43})\.[\w-]{43}$/.exec(payload.key)
      const key = match && (await read('backup-' + match[1]))
      if (!live(key) || key.value.proof !== mac(config, 'backup', payload.key))
        fail(403, 'This recovery key is invalid or has expired.')
      await start(res, { actor: match[1], method: 'key', proof: key.value.proof })
      return { signedIn: true }
    }
    const auth = config.auth
    if (!auth) fail(403, 'Sign-in is unavailable.')
    const path = 'challenge-' + actor
    const previous = await read(path)
    if (payload.action === 'authStart') {
      const { method, email } = payload
      if (!auth.enabled.includes(method)) fail(403, 'This sign-in method is unavailable.')
      const { client, getVerifier } = await providerFactory(auth)
      let url
      if (method === 'email') {
        if (!z.email().max(254).safeParse(email).success) fail(400, 'Enter a valid email address.')
        const { error } = await client.signInWithOtp({
          email,
          options: { emailRedirectTo: config.origin + '/auth/confirm' },
        })
        if (error) fail(503, 'Unable to send a sign-in link. Try again later.')
      } else {
        const { data, error } = await client.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: config.origin + '/auth/callback', skipBrowserRedirect: true },
        })
        if (error || !data?.url?.startsWith(auth.url + '/auth/v1/authorize?'))
          fail(503, 'Google sign-in is unavailable.')
        url = data.url
      }
      const verifier = getVerifier()
      if (!verifier) fail(503, 'Could not start sign-in.')
      await write(path, { method, verifier, expiresAt: expiry(15 * 60000) }, previous?.etag)
      return { url, sent: method === 'email' }
    }
    if (payload.action === 'authFinish') {
      if (
        !live(previous) ||
        previous.value.method !== payload.method ||
        !auth.enabled.includes(payload.method) ||
        !z.string().min(16).max(1024).safeParse(payload.code).success
      )
        fail(403, 'Start sign-in again and open the latest link in this browser.')
      await remove(path, previous.etag)
      const { client } = await providerFactory(auth, previous.value.verifier)
      const { data, error } = await client.exchangeCodeForSession(payload.code)
      const user = data?.user
      if (
        error ||
        !user?.email_confirmed_at ||
        !user.email ||
        !z.uuid().safeParse(user.id).success ||
        user.is_anonymous
      )
        fail(403, 'Sign-in expired. Request a new link and try again.')
      await client.signOut({ scope: 'local' })
      await start(res, {
        actor: mac(config, 'account', auth.url + '|' + user.id),
        email: user.email,
        method: payload.method,
      })
      return { signedIn: true }
    }
    fail(400, 'Unknown account action.')
  }
  return { identify, action }
}
