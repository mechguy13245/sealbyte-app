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

async function setup(t, providerFactory) {
  const dir = await mkdtemp(join(tmpdir(), 'sb-accounts-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const config = settings({ SEALBYTE_DIR: dir })
  if (providerFactory) config.auth = { url: 'https://provider.invalid', enabled: ['google', 'email'] }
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
  return { browser, origin, database, folder, record, expire }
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
  const url = 'https://provider.invalid/auth/v1/authorize?provider=google'
  const verifier = randomUUID() + randomUUID()
  const starts = []
  const exchanges = []
  const signOuts = []
  function providerFactory(auth, savedVerifier) {
    return {
      getVerifier: () => verifier,
      client: {
        signInWithOtp(input) {
          starts.push(input)
          return {}
        },
        signInWithOAuth(input) {
          starts.push(input)
          return { data: { url } }
        },
        exchangeCodeForSession(code) {
          exchanges.push({ code, verifier: savedVerifier })
          return { data: { user } }
        },
        signOut(options) {
          signOuts.push(options)
        },
      },
    }
  }
  return { providerFactory, user, url, verifier, starts, exchanges, signOuts }
}

for (const method of ['email', 'google']) {
  test(method + ' PKCE binds the verifier to one browser and consumes it once', async (t) => {
    const provider = fakeProvider()
    const { browser, origin, record, database } = await setup(t, provider.providerFactory)
    const { post, cookies } = browser()
    const guest = await post('list')
    assert.deepEqual(guest.methods, ['google', 'email'])
    const { email } = provider.user
    const start = await post('authStart', { method, email })
    if (method === 'email') {
      assert.deepEqual(start, { sent: true })
      assert.deepEqual(provider.starts, [
        { email, options: { emailRedirectTo: origin + '/auth/confirm' } },
      ])
    } else {
      assert.deepEqual(start, { sent: false, url: provider.url })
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
  const start = { method: 'email', email: provider.user.email }
  const finish = { method: 'email', code: randomUUID() }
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
    { draft: { ...draft, docs: [{ name: '', text: vote.text.repeat(700) }] } },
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
