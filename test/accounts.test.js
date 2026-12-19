import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../api/work.js'
import { settings } from '../lib/config.js'
import { store } from '../lib/storage.js'
import { providerSettings } from '../lib/accounts.js'
import { accessSettings } from '../lib/access.js'

// Verbatim Apache Arrow release vote from public-records.test.js.
const release = {
  title: '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2',
  revision: '53.4.0',
  mode: 'standard',
}
const vote = {
  name: 'lists.apache.org',
  text: 'With  6 +1 votes (4 binding) the release is approved',
}
const draft = { ...release, docs: [vote], name: '', text: '', type: '' }
const empty = { draft: null, version: null }

async function setup(t, providerFactory, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sb-accounts-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const config = settings({ ...env, SEALBYTE_DIR: dir })
  if (providerFactory) config.auth = { url: 'https://provider.invalid', enabled: ['google'] }
  const database = store(config)
  const server = createServer(createHandler(config, { database, providerFactory }))
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = 'http://127.0.0.1:' + server.address().port
  config.origin = origin

  // Each browser keeps its own cookies and the scope from its last list response.
  function browser(cookies = {}) {
    let workspace
    async function post(action, payload = {}, status = 200) {
      const cookie = Object.entries(cookies)
        .map(([k, v]) => k + '=' + v)
        .join('; ')
      const response = await fetch(origin + '/api/work', {
        method: 'POST',
        headers: { origin, cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, workspace, ...payload }),
      })
      const data = await response.json()
      assert.equal(response.status, status, action + ': ' + (data.error || response.status))
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      for (const header of response.headers.getSetCookie()) {
        assert.match(header, /HttpOnly; SameSite=Strict/)
        const [name, value] = header.split(';')[0].split('=')
        if (header.includes('Max-Age=0')) delete cookies[name]
        else cookies[name] = value
      }
      if (action === 'list') workspace = data.workspace
      return data
    }
    return { post, cookies }
  }

  const folder = join(dir, 'records')
  async function record(type) {
    const files = (await readdir(folder)).filter((file) => file.startsWith(type + '-'))
    assert.equal(files.length, 1, type)
    return files[0].slice(0, -4)
  }
  async function expire(type) {
    const path = await record(type)
    const row = await database.read(path)
    await database.write(path, { ...row.value, expiresAt: new Date(0).toISOString() }, row.etag)
  }
  return { browser, origin, database, folder, record, expire, config }
}

async function keySession(browser, key) {
  const { post, cookies } = browser()
  await post('list')
  if (key) assert.deepEqual(await post('restoreKey', { key }), { signedIn: true })
  else key = (await post('makeKey')).key
  const { workspace, profile } = await post('list')
  assert.equal(profile.method, 'key')
  return { post, cookies, key, workspace }
}

test('promotion keeps the review, switches scope and signs out to a fresh private workspace', async (t) => {
  const { browser } = await setup(t)
  const { post, cookies } = browser()
  await post('makeKey', {}, 403)
  const guest = await post('list')
  assert.equal(guest.profile, null)
  assert.deepEqual(guest.methods, [])
  assert.ok(cookies.sealbyte_v1)
  await post('authStart', { method: 'google' }, 403)
  await post('getDraft', {}, 403)
  await post('saveDraft', { draft, version: null }, 403)
  const { record } = await post('create', { ...release, documents: [vote] })
  const priorGuest = browser({ ...cookies })
  const { key } = await post('makeKey')
  assert.ok(cookies.sealbyte_account)
  assert.equal(cookies.sealbyte_v1, undefined)
  assert.deepEqual((await priorGuest.post('list')).records, [])
  await post('get', { id: record.id }, 409)
  await post('getDraft', { workspace: undefined }, 409)
  const signed = await post('list')
  assert.notEqual(signed.workspace, guest.workspace)
  assert.equal(signed.profile.method, 'key')
  assert.deepEqual(
    signed.records.map((r) => r.id),
    [record.id],
  )
  const other = await keySession(browser, key)
  assert.notEqual(other.workspace, signed.workspace)
  await other.post('signOut', { workspace: signed.workspace }, 409)
  const revoked = browser({ ...cookies })
  assert.deepEqual(await post('signOut'), { signedOut: true })
  assert.equal(cookies.sealbyte_account, undefined)
  const privateList = await post('list')
  assert.equal(privateList.profile, null)
  assert.notEqual(privateList.workspace, guest.workspace)
  assert.deepEqual(privateList.records, [])
  await post('get', { id: record.id }, 404)
  assert.equal((await revoked.post('list')).profile, null)
  assert.equal(revoked.cookies.sealbyte_account, undefined)
  assert.equal((await other.post('get', { id: record.id })).record.id, record.id)
})

test('restoring a key switches histories without merging the private workspace', async (t) => {
  const { browser } = await setup(t)
  const owner = await keySession(browser)
  const { post } = browser()
  const guest = await post('list')
  const { record } = await post('create', { ...release, documents: [vote] })
  await post('restoreKey', { key: owner.key })
  await post('saveDraft', { draft, version: null }, 409)
  const signed = await post('list')
  assert.equal(signed.profile.method, 'key')
  assert.deepEqual(signed.records, [])
  await post('get', { id: record.id }, 404)
  assert.deepEqual(await owner.post('getDraft'), empty)
  await post('signOut')
  await post('get', { id: record.id }, 409)
  const restored = await post('list')
  assert.equal(restored.workspace, guest.workspace)
  assert.equal(restored.profile, null)
  assert.deepEqual(
    restored.records.map((r) => r.id),
    [record.id],
  )
})

test('drafts persist encrypted across sessions without consent or submission IDs', async (t) => {
  const { browser, database, folder, record } = await setup(t)
  const owner = await keySession(browser)
  assert.deepEqual(await owner.post('getDraft'), empty)
  const saved = await owner.post('saveDraft', {
    version: null,
    draft: {
      ...draft,
      allowExternal: true,
      reasoning: true,
      sharing: 'review',
      requestId: randomUUID(),
      previousId: randomUUID(),
    },
  })
  assert.ok(saved.version)
  const path = await record('draft')
  const bytes = await readFile(join(folder, path + '.bin'))
  assert.ok(!bytes.includes(vote.text))
  assert.ok(!bytes.includes(draft.title))
  assert.deepEqual((await database.read(path)).value.draft, draft)
  const other = await keySession(browser, owner.key)
  assert.deepEqual(await other.post('getDraft'), { draft, version: saved.version })
  const unrelated = await keySession(browser)
  assert.deepEqual(await unrelated.post('getDraft'), empty)
  await unrelated.post('saveDraft', { draft: null, version: saved.version }, 409)
  const edited = { ...draft, mode: 'light' }
  const next = await other.post('saveDraft', { draft: edited, version: saved.version })
  assert.notEqual(next.version, saved.version)
  await owner.post('saveDraft', { draft, version: saved.version }, 409)
  await owner.post('saveDraft', { draft: null, version: saved.version }, 409)
  assert.deepEqual(await owner.post('getDraft'), { draft: edited, version: next.version })
  assert.deepEqual(await owner.post('saveDraft', { draft: null, version: next.version }), {
    version: null,
  })
  assert.deepEqual(await other.post('getDraft'), empty)
  assert.equal(await database.read(path), null)
})

test('rotation invalidates the prior key, old sessions and the previous workspace scope', async (t) => {
  const { browser } = await setup(t)
  const owner = await keySession(browser)
  const other = await keySession(browser, owner.key)
  const saved = await owner.post('saveDraft', { draft, version: null })
  const { key } = await owner.post('makeKey')
  assert.notEqual(key, owner.key)
  await owner.post('getDraft', {}, 409)
  const current = await owner.post('list')
  assert.notEqual(current.workspace, owner.workspace)
  await other.post('getDraft', {}, 409)
  assert.equal(other.cookies.sealbyte_account, undefined)
  assert.equal((await other.post('list')).profile, null)
  await other.post('restoreKey', { key: owner.key }, 403)
  const restored = await keySession(browser, key)
  assert.deepEqual(await restored.post('getDraft'), { draft, version: saved.version })
})

test('expired drafts, logins and recovery keys are rejected before disk cleanup', async (t) => {
  const { browser, expire } = await setup(t)
  const { post, key, cookies } = await keySession(browser)
  const saved = await post('saveDraft', { draft, version: null })
  await expire('draft')
  assert.deepEqual(await post('getDraft'), empty)
  await post('saveDraft', { draft, version: saved.version }, 409)
  await post('saveDraft', { draft, version: null })
  await expire('login')
  assert.equal((await post('list')).profile, null)
  assert.equal(cookies.sealbyte_account, undefined)
  const restored = await keySession(browser, key)
  await expire('backup')
  await restored.post('getDraft', {}, 409)
  await post('restoreKey', { key }, 403)
})

// The server creates a new provider client for each half of the PKCE exchange.
function fakeProvider() {
  const email = 'member@example.invalid'
  const user = { id: randomUUID(), email, email_confirmed_at: new Date().toISOString() }
  user.identities = [{ provider: 'google', identity_data: { email, email_verified: true } }]
  const session = { provider_token: 'offline-google-token' }
  const url = 'https://provider.invalid/auth/v1/authorize?provider=google'
  const verifier = randomUUID() + randomUUID()
  const starts = []
  const exchanges = []
  const signOuts = []
  function providerFactory(auth, savedVerifier) {
    return {
      getVerifier: () => verifier,
      client: {
        signInWithOAuth(input) {
          starts.push(input)
          return { data: { url } }
        },
        exchangeCodeForSession(code) {
          exchanges.push({ code, verifier: savedVerifier })
          return { data: { user, session } }
        },
        signOut(options) {
          signOuts.push(options)
        },
      },
    }
  }
  return { providerFactory, user, session, url, verifier, starts, exchanges, signOuts }
}

test('email-only and unverified identities cannot be relabelled as Google', async (t) => {
  for (const mode of ['email-only', 'linked-email-login', 'unverified-google', 'different-email']) {
    await t.test(mode, async (t) => {
      const provider = fakeProvider()
      provider.user.app_metadata = { provider: 'email', providers: ['email'] }
      if (mode === 'email-only') provider.user.identities = [{ provider: 'email' }]
      if (mode === 'linked-email-login') delete provider.session.provider_token
      if (mode === 'unverified-google') provider.user.identities[0].identity_data.email_verified = false
      if (mode === 'different-email')
        provider.user.identities[0].identity_data.email = 'other@example.invalid'
      const { browser } = await setup(t, provider.providerFactory, {
        SEALBYTE_ALLOWED_EMAILS: provider.user.email,
      })
      const member = browser()
      await member.post('list')
      await member.post('authStart', { method: 'google' })
      await member.post('authFinish', { method: 'google', code: randomUUID() }, 403)
      assert.equal(member.cookies.sealbyte_account, undefined)
      assert.equal((await member.post('list')).access.allowed, false)
      assert.deepEqual(provider.signOuts, [{ scope: 'local' }])
    })
  }
})

test('an email-origin identity can use its linked verified Google account', async (t) => {
  const provider = fakeProvider()
  provider.user.app_metadata = { provider: 'email', providers: ['email', 'google'] }
  provider.user.identities.push({ provider: 'email' })
  const { browser } = await setup(t, provider.providerFactory, {
    SEALBYTE_ALLOWED_EMAILS: provider.user.email,
  })
  const member = await googleSession(browser)
  assert.equal((await member.post('list')).access.allowed, true)
})

test('legacy Google labels require fresh verified Google authentication', async (t) => {
  const provider = fakeProvider()
  const { browser, database, record } = await setup(t, provider.providerFactory, {
    SEALBYTE_ALLOWED_EMAILS: provider.user.email,
  })
  const member = await googleSession(browser)
  const path = await record('login')
  const row = await database.read(path)
  delete row.value.googleOAuth
  await database.write(path, row.value, row.etag)
  const state = await member.post('list')
  assert.equal(state.access.allowed, false)
  assert.equal(state.profile, null)
  assert.equal(await database.read(path), null)
  assert.equal(member.cookies.sealbyte_account, undefined)
})

test('Google is the only configurable provider and production access fails closed', () => {
  const env = {
    SEALBYTE_AUTH_URL: 'https://abcdefghijklmnopqrst.supabase.co',
    SEALBYTE_AUTH_PUBLISHABLE_KEY: 'sb_publishable_test',
    SEALBYTE_AUTH_METHODS: 'google,email',
  }
  assert.deepEqual(providerSettings(env).enabled, ['google'])
  assert.equal(providerSettings({ ...env, SEALBYTE_AUTH_METHODS: 'email' }), undefined)
  assert.equal(providerSettings({ ...env, SEALBYTE_AUTH_METHODS: '' }), undefined)
  assert.equal(accessSettings({}, true).required, true)
  assert.equal(accessSettings({}, true).emails.size, 0)
  assert.equal(accessSettings({}, false).required, false)
  assert.equal(accessSettings({ SEALBYTE_ALLOWED_EMAILS: '' }, false).required, true)
  assert.deepEqual(
    [
      ...accessSettings(
        {
          SEALBYTE_ALLOWED_EMAILS:
            ' Member@Example.invalid,member@example.invalid\nowner@example.invalid ',
        },
        false,
      ).emails,
    ],
    ['member@example.invalid', 'owner@example.invalid'],
  )
  for (const value of ['*', '*@example.com', '@example.com', 'one@example.com;two@example.com'])
    assert.throws(() => accessSettings({ SEALBYTE_ALLOWED_EMAILS: value }, true))
})

async function googleSession(browser) {
  const client = browser()
  await client.post('list')
  await client.post('authStart', { method: 'google' })
  await client.post('authFinish', { method: 'google', code: randomUUID() })
  await client.post('list')
  return client
}

test('restricted guests cannot access review data, key actions or email sign-in', async (t) => {
  const provider = fakeProvider()
  const { browser } = await setup(t, provider.providerFactory, { SEALBYTE_ALLOWED_EMAILS: '' })
  const guest = browser()
  const state = await guest.post('list')
  assert.deepEqual(state.access, { required: true, allowed: false, role: null, owner: false })
  assert.deepEqual(state.records, [])
  assert.deepEqual(state.methods, ['google'])
  for (const action of [
    'create',
    'get',
    'run',
    'remove',
    'join',
    'recheck',
    'makeKey',
    'restoreKey',
    'getDraft',
    'saveDraft',
  ])
    await guest.post(action, { ...release, documents: [vote], id: randomUUID(), key: 'unused' }, 403)
  // A signed report link is the reader's access. Without a valid link nothing is revealed.
  await guest.post('shared', { id: randomUUID(), token: 'x'.repeat(43) }, 404)
  await guest.post('authStart', { method: 'email', email: provider.user.email }, 403)
  await guest.post('authFinish', { method: 'email', code: randomUUID() }, 403)
  assert.deepEqual(provider.starts, [])
  assert.deepEqual(provider.exchanges, [])
  assert.deepEqual(await guest.post('verify', { report: {}, signed: {} }), { valid: false })
})

test('only the confirmed approved Google email grants access and denial closes provider sessions', async (t) => {
  const provider = fakeProvider()
  const { browser, config } = await setup(t, provider.providerFactory, {
    SEALBYTE_ALLOWED_EMAILS: 'different@example.invalid',
  })
  const client = browser()
  await client.post('list')
  await client.post('authStart', { method: 'google' })
  const denied = await client.post(
    'authFinish',
    { method: 'google', code: randomUUID(), email: 'different@example.invalid' },
    403,
  )
  assert.match(denied.error, /not approved/)
  assert.equal(client.cookies.sealbyte_account, undefined)
  assert.deepEqual(provider.signOuts, [{ scope: 'local' }])
  assert.equal((await client.post('list')).access.allowed, false)
  config.access = accessSettings({ SEALBYTE_ALLOWED_EMAILS: ' MEMBER@EXAMPLE.INVALID ' }, false)
  const member = await googleSession(browser)
  const state = await member.post('list')
  assert.deepEqual(state.access, { required: true, allowed: true, role: 'member', owner: false })
  assert.equal(state.profile.method, 'google')
  await member.post('saveDraft', { draft, version: null })
  assert.deepEqual((await member.post('getDraft')).draft, draft)
})

test('removing an approved email revokes old sessions before any private read or write', async (t) => {
  const provider = fakeProvider()
  const { browser, config, database } = await setup(t, provider.providerFactory, {
    SEALBYTE_ALLOWED_EMAILS: provider.user.email,
  })
  const member = await googleSession(browser)
  await member.post('saveDraft', { draft, version: null })
  const { record } = await member.post('create', { ...release, documents: [vote] })
  const before = await database.read('review-' + record.id)
  const copied = browser({ ...member.cookies })
  config.access.emails.clear()
  await member.post('remove', { id: record.id, version: record.version }, 409)
  const denied = await member.post('list')
  assert.equal(denied.profile, null)
  assert.equal(denied.access.allowed, false)
  assert.deepEqual(denied.records, [])
  await member.post('getDraft', {}, 403)
  await member.post('get', { id: record.id }, 403)
  assert.deepEqual(await database.read('review-' + record.id), before)
  config.access.emails.add(provider.user.email)
  assert.equal((await copied.post('list')).profile, null)
})

test('legacy email logins are invalidated even when their email is approved', async (t) => {
  const provider = fakeProvider()
  const { browser, database, record } = await setup(t, provider.providerFactory, {
    SEALBYTE_ALLOWED_EMAILS: provider.user.email,
  })
  const member = await googleSession(browser)
  const path = await record('login')
  const row = await database.read(path)
  await database.write(path, { ...row.value, method: 'email' }, row.etag)
  const state = await member.post('list')
  assert.equal(state.profile, null)
  assert.equal(state.access.allowed, false)
  assert.equal(member.cookies.sealbyte_account, undefined)
  assert.equal(await database.read(path), null)
  await member.post('getDraft', {}, 403)
})

test('turning on restricted access closes guest and recovery-key access without deleting evidence', async (t) => {
  const provider = fakeProvider()
  const { browser, config, database } = await setup(t, provider.providerFactory)
  const guest = browser()
  await guest.post('list')
  const { record } = await guest.post('create', { ...release, documents: [vote] })
  const before = await database.read('review-' + record.id)
  const { key } = await guest.post('makeKey')
  await guest.post('list')
  config.access = accessSettings({ SEALBYTE_ALLOWED_EMAILS: provider.user.email }, false)
  const state = await guest.post('list')
  assert.deepEqual(state.access, { required: true, allowed: false, role: null, owner: false })
  assert.equal(state.profile, null)
  assert.deepEqual(state.records, [])
  await guest.post('restoreKey', { key }, 403)
  await guest.post('get', { id: record.id }, 403)
  assert.deepEqual(await database.read('review-' + record.id), before)
})

for (const method of ['google']) {
  test(method + ' PKCE binds the verifier to one browser and consumes it once', async (t) => {
    const provider = fakeProvider()
    const { browser, origin, record, database } = await setup(t, provider.providerFactory)
    const { post, cookies } = browser()
    const guest = await post('list')
    assert.deepEqual(guest.methods, ['google'])
    const { email } = provider.user
    const start = await post('authStart', { method, email })
    {
      assert.deepEqual(start, { url: provider.url })
      assert.deepEqual(provider.starts, [
        {
          provider: 'google',
          options: { redirectTo: origin + '/auth/callback', skipBrowserRedirect: true },
        },
      ])
    }
    assert.equal(cookies.sealbyte_account, undefined)
    const challenge = await record('challenge')
    assert.equal((await database.read(challenge)).value.verifier, provider.verifier)
    const code = randomUUID()
    const other = browser()
    await other.post('list')
    await other.post('authFinish', { method, code }, 403)
    await post('authFinish', { method: method === 'google' ? 'email' : 'google', code }, 403)
    assert.deepEqual(provider.exchanges, [])
    const replay = browser({ ...cookies })
    await replay.post('list')
    assert.deepEqual(await post('authFinish', { method, code }), { signedIn: true })
    assert.ok(cookies.sealbyte_account)
    assert.equal(await database.read(challenge), null)
    await replay.post('authFinish', { method, code }, 403)
    assert.deepEqual(provider.exchanges, [{ code, verifier: provider.verifier }])
    assert.deepEqual(provider.signOuts, [{ scope: 'local' }])
    const signed = await post('list')
    assert.notEqual(signed.workspace, guest.workspace)
    assert.equal(signed.profile.email, email)
    assert.equal(signed.profile.method, method)
    await post('signOut')
    assert.equal((await post('list')).workspace, guest.workspace)
  })
}

test('expired PKCE challenges and unconfirmed identities never grant a session', async (t) => {
  const provider = fakeProvider()
  const { browser, expire } = await setup(t, provider.providerFactory)
  const { post, cookies } = browser()
  const start = { method: 'google' }
  const finish = { method: 'google', code: randomUUID() }
  await post('list')
  await post('authStart', start)
  await expire('challenge')
  await post('authFinish', finish, 403)
  assert.deepEqual(provider.exchanges, [])
  await post('authStart', start)
  provider.user.email_confirmed_at = null
  await post('authFinish', finish, 403)
  await post('authFinish', finish, 403)
  assert.equal(provider.exchanges.length, 1)
  assert.deepEqual(provider.signOuts, [{ scope: 'local' }])
  assert.equal(cookies.sealbyte_account, undefined)
  assert.equal((await post('list')).profile, null)
})

test('a full review quota still allows recovery and does not grant another inference', async (t) => {
  const { browser, database, record } = await setup(t)
  const guest = browser()
  await guest.post('list')
  await guest.post('create', { ...release, documents: [vote] })
  const path = await record('rate')
  const row = await database.read(path)
  await database.write(path, { ...row.value, count: 50 }, row.etag)
  await guest.post('create', { ...release, documents: [vote] }, 429)
  const { key } = await guest.post('makeKey')
  const other = await keySession(browser, key)
  assert.equal((await other.post('list')).records.length, 1)
  await other.post('create', { ...release, documents: [vote] }, 429)
  const login = await record('authrate')
  const attempts = await database.read(login)
  await database.write(login, { ...attempts.value, count: 12 }, attempts.etag)
  const next = browser()
  await next.post('list')
  await next.post('restoreKey', { key }, 429)
  await other.post('signOut')
})

test('restoring a near-expiry key uses its actual deadline and promotion includes the draft', async (t) => {
  const { browser, database, record } = await setup(t)
  const guest = browser()
  await guest.post('list')
  await guest.post(
    'makeKey',
    { draft: { ...draft, docs: [{ name: '', text: 'x'.repeat(60001) }] } },
    400,
  )
  assert.equal((await guest.post('list')).profile, null)
  const { key } = await guest.post('makeKey', {
    draft: { ...draft, allowExternal: true, reasoning: true },
  })
  await guest.post('list')
  assert.deepEqual((await guest.post('getDraft')).draft, draft)
  const path = await record('backup')
  const row = await database.read(path)
  const expiresAt = new Date(Date.now() + 86400000).toISOString()
  await database.write(path, { ...row.value, expiresAt }, row.etag)
  const other = await keySession(browser, key)
  assert.equal((await other.post('list')).profile.expiresAt, expiresAt)
  assert.equal((await guest.post('list')).profile.expiresAt, expiresAt)
  assert.deepEqual((await other.post('getDraft')).draft, draft)
})

test('no account is persisted if the provider cannot close its temporary session', async (t) => {
  const provider = fakeProvider()
  const { browser } = await setup(t, (...args) => {
    const client = provider.providerFactory(...args)
    client.client.signOut = async ({ scope }) => {
      assert.equal(scope, 'local')
      return { error: new Error('Provider unavailable') }
    }
    return client
  })
  const { post, cookies } = browser()
  await post('list')
  await post('authStart', { method: 'google' })
  await post('authFinish', { method: 'google', code: randomUUID() }, 503)
  assert.equal(cookies.sealbyte_account, undefined)
  assert.equal((await post('list')).profile, null)
})
