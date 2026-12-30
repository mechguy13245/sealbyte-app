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

const OWNER = 'owner@example.invalid'
const MEMBER = 'member@example.invalid'
const RECIPIENT = 'recipient@example.invalid'
const OTHER = 'other@example.invalid'
const HOUR = 3600000
const release = {
  title: '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2',
  revision: '53.4.0',
  mode: 'standard',
  documents: [
    { name: 'lists.apache.org', text: 'With  6 +1 votes (4 binding) the release is approved' },
  ],
}
const draft = {
  title: release.title,
  revision: release.revision,
  mode: release.mode,
  docs: release.documents,
  name: '',
  text: '',
  type: '',
}

// Codes identify independent Google users, so simultaneous callbacks cannot
// accidentally share mutable provider identity state. No provider is contacted.
function fakeProvider() {
  const identities = new Map()
  const codes = new Map()
  const starts = []
  const exchanges = []
  const signOuts = []
  const providerToken = 'offline-provider-token-' + randomUUID()
  const url = 'https://provider.invalid/auth/v1/authorize?provider=google'
  function code(email, change = () => {}) {
    if (!identities.has(email))
      identities.set(email, {
        id: randomUUID(),
        email,
        email_confirmed_at: new Date().toISOString(),
        identities: [{ provider: 'google', identity_data: { email, email_verified: true } }],
      })
    const data = {
      user: structuredClone(identities.get(email)),
      session: { provider_token: providerToken },
    }
    change(data)
    const value = randomUUID()
    codes.set(value, data)
    return value
  }
  function providerFactory(auth, savedVerifier) {
    const verifier = randomUUID() + randomUUID()
    return {
      getVerifier: () => verifier,
      client: {
        signInWithOAuth(input) {
          starts.push(input)
          return { data: { url } }
        },
        exchangeCodeForSession(value) {
          exchanges.push({ code: value, verifier: savedVerifier })
          const data = codes.get(value)
          assert.ok(data, 'The fake provider must receive a registered authorization code')
          codes.delete(value)
          return { data }
        },
        signOut(input) {
          signOuts.push(input)
          return {}
        },
      },
    }
  }
  return { code, providerFactory, providerToken, url, starts, exchanges, signOuts }
}

async function setup(t, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sb-access-management-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const provider = fakeProvider()
  const environment = {
    SEALBYTE_OWNER_EMAILS: OWNER,
    SEALBYTE_ALLOWED_EMAILS: MEMBER,
    ...env,
    SEALBYTE_DIR: dir,
  }
  let config
  let database
  let handler
  let origin
  const hooks = {}
  const writes = []
  const storage = {
    async read(path) {
      await hooks.read?.(path)
      return database.read(path)
    },
    async write(path, value, previous) {
      await hooks.write?.(path, value, previous)
      writes.push({ path, previous })
      return database.write(path, value, previous)
    },
    async remove(path, previous) {
      await hooks.remove?.(path, previous)
      return database.remove(path, previous)
    },
    sweepDisk() {
      return database.sweepDisk()
    },
  }
  function recreate() {
    config = settings(environment)
    config.auth = { url: 'https://provider.invalid', enabled: ['google'] }
    if (origin) config.origin = origin
    database = store(config)
    handler = createHandler(config, { database: storage, providerFactory: provider.providerFactory })
  }
  recreate()
  const server = createServer((req, res) => handler(req, res))
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  origin = 'http://127.0.0.1:' + server.address().port
  config.origin = origin

  function browser(cookies = {}) {
    let workspace
    async function send(action, payload = {}, headers = {}) {
      const response = await fetch(origin + '/api/work', {
        method: 'POST',
        headers: {
          origin,
          cookie: Object.entries(cookies)
            .map(([name, value]) => name + '=' + value)
            .join('; '),
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ action, workspace, ...payload }),
        signal: AbortSignal.timeout(10000),
      })
      const data = await response.json()
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      for (const header of response.headers.getSetCookie()) {
        assert.match(header, /HttpOnly; SameSite=Strict/)
        const [name, value] = header.split(';')[0].split('=')
        if (header.includes('Max-Age=0')) delete cookies[name]
        else cookies[name] = value
      }
      if (action === 'list' && response.status === 200) workspace = data.workspace
      return { status: response.status, data }
    }
    async function post(action, payload = {}, status = 200) {
      const response = await send(action, payload)
      assert.equal(response.status, status, action + ': ' + JSON.stringify(response.data))
      return response.data
    }
    return { post, send, cookies }
  }
  async function signIn(email = OWNER, options = {}, client = browser()) {
    await client.post('list')
    await client.post('authStart', { method: 'google', ...options })
    await client.post('authFinish', { method: 'google', code: provider.code(email) })
    await client.post('list')
    return client
  }
  async function records() {
    const files = (await readdir(join(dir, 'records'))).filter((name) => name.endsWith('.bin'))
    return Promise.all(
      files.map(async (file) => {
        const path = file.slice(0, -4)
        return { path, ...(await database.read(path)) }
      }),
    )
  }
  async function directory() {
    const rows = (await records()).filter((row) => row.value?.members && row.value?.invitations)
    assert.equal(rows.length, 1, 'One persisted access directory must contain members and invitations')
    return rows[0]
  }
  return {
    browser,
    signIn,
    provider,
    hooks,
    writes,
    origin,
    dir,
    environment,
    recreate,
    records,
    directory,
    get database() {
      return database
    },
  }
}

async function manage(owner, action, payload = {}) {
  const { version } = await owner.post('accessList')
  assert.ok(version !== undefined, 'The directory exposes its current version')
  return owner.post(action, { ...payload, version })
}

async function invitation(h, owner, email = RECIPIENT, payload = {}) {
  const created = await manage(owner, 'createInvitation', { email, ...payload })
  const url = new URL(created.url)
  assert.equal(url.origin, h.origin)
  assert.equal(url.pathname, '/')
  assert.equal(url.search, '')
  assert.match(url.hash, /^#welcome\/[\w-]+$/)
  const token = url.hash.slice('#welcome/'.length)
  assert.ok(token.length >= 32)
  assert.ok(created.id)
  assert.ok(Number.isFinite(Date.parse(created.expiresAt)))
  return { ...created, token }
}

test('OAuth retry restores server-bound admission after wrong-account failure without exposing its token', async (t) => {
  const h = await setup(t)
  const owner = await h.signIn()
  const returnTo = 'invite/' + randomUUID() + '/' + 'r'.repeat(43)
  const link = await invitation(h, owner, RECIPIENT, { returnTo })
  const recipient = h.browser()
  await recipient.post('list')
  await recipient.post('authStart', { method: 'google', invitation: link.token })
  await recipient.post('authFinish', { method: 'google', code: h.provider.code(OTHER) }, 403)
  const continuation = (await h.records()).find((row) => row.path.startsWith('continuation-'))
  assert.ok(continuation)
  assert.ok(!JSON.stringify(continuation.value).includes(link.token))
  assert.equal(continuation.value.returnTo, returnTo)
  const unrelated = h.browser()
  await unrelated.post('list')
  await unrelated.post('authStart', { method: 'google', resume: true }, 403)
  await recipient.post('authStart', {
    method: 'google',
    resume: true,
    invitation: 'x'.repeat(43),
    returnTo: 'https://example.invalid',
  })
  assert.deepEqual(
    await recipient.post('authFinish', { method: 'google', code: h.provider.code(RECIPIENT) }),
    {
      signedIn: true,
      returnTo,
    },
  )
  assert.equal(await h.database.read(continuation.path), null)
  await recipient.post('list')
  await recipient.post('invitationInfo', { token: link.token }, 403)
})

test('retry continuations expire and revalidate invitation revocation', async (t) => {
  for (const expired of [true, false])
    await t.test(expired ? 'expired continuation' : 'revoked invitation', async (t) => {
      const h = await setup(t)
      const owner = await h.signIn()
      const link = await invitation(h, owner)
      const recipient = h.browser()
      await recipient.post('list')
      await recipient.post('authStart', { method: 'google', invitation: link.token })
      const continuation = (await h.records()).find((row) => row.path.startsWith('continuation-'))
      if (expired)
        await h.database.write(
          continuation.path,
          { ...continuation.value, expiresAt: new Date(0).toISOString() },
          continuation.etag,
        )
      else await manage(owner, 'revokeInvitation', { id: link.id })
      const started = h.provider.starts.length
      await recipient.post('authStart', { method: 'google', resume: true }, 403)
      assert.equal(h.provider.starts.length, started)
      assert.equal(recipient.cookies.sealbyte_account, undefined)
      if (expired)
        assert.equal((await recipient.post('invitationInfo', { token: link.token })).available, true)
    })
})

test('a continuation write outage rolls back the new OAuth challenge', async (t) => {
  const h = await setup(t)
  const member = h.browser()
  await member.post('list')
  h.hooks.write = async (path) => {
    if (path.startsWith('continuation-'))
      throw Object.assign(Error('Storage unavailable.'), { status: 503 })
  }
  await member.post('authStart', { method: 'google', returnTo: 'onboarding' }, 503)
  assert.equal((await h.records()).filter((row) => row.path.startsWith('challenge-')).length, 0)
  assert.equal(member.cookies.sealbyte_account, undefined)
})

function values(value) {
  return Array.isArray(value) ? value : Object.values(value)
}

function noPrivateFields(value, forbidden = []) {
  const serialized = JSON.stringify(value)
  for (const item of forbidden) assert.ok(!serialized.includes(item), 'Response leaked ' + item)
  const visit = (item) => {
    if (!item || typeof item !== 'object') return
    for (const [key, child] of Object.entries(item)) {
      assert.doesNotMatch(
        key,
        /^(token|tokenHash|proof|verifier|provider_token|refresh_token|actor|generation)$/i,
      )
      visit(child)
    }
  }
  visit(value)
}

function pauseNextWrite(h, predicate) {
  const reached = Promise.withResolvers()
  const release = Promise.withResolvers()
  let paused = false
  h.hooks.write = async (path, value, previous) => {
    if (paused || !predicate(path, value, previous)) return
    paused = true
    reached.resolve({ path, value, previous })
    await release.promise
  }
  return {
    reached: reached.promise,
    release: () => {
      release.resolve()
      delete h.hooks.write
    },
  }
}

test('bootstrap owners are admitted separately from initial members and remain Google-only', async (t) => {
  const h = await setup(t, {
    SEALBYTE_OWNER_EMAILS: ' OWNER@EXAMPLE.INVALID ',
    SEALBYTE_ALLOWED_EMAILS: '',
  })
  const guest = h.browser()
  const denied = await guest.post('list')
  assert.deepEqual(denied.access, { required: true, allowed: false, role: null, owner: false })
  const owner = await h.signIn()
  const state = await owner.post('list')
  assert.deepEqual(state.access, { required: true, allowed: true, role: 'owner', owner: true })
  const directory = await owner.post('accessList')
  assert.equal(directory.members.find((row) => row.email === OWNER).role, 'owner')
  assert.equal(directory.members.find((row) => row.email === OWNER).source, 'bootstrap')
  await guest.post('authStart', { method: 'google' })
  await guest.post(
    'authFinish',
    {
      method: 'google',
      code: h.provider.code(OTHER),
      email: OWNER,
      role: 'owner',
    },
    403,
  )
  assert.equal(guest.cookies.sealbyte_account, undefined)
  assert.equal((await guest.post('list')).access.owner, false)
})

test('owner configuration alone enables restricted access', async (t) => {
  const h = await setup(t, { SEALBYTE_ALLOWED_EMAILS: undefined })
  const guest = h.browser()
  assert.deepEqual((await guest.post('list')).access, {
    required: true,
    allowed: false,
    role: null,
    owner: false,
  })
  await guest.post('makeKey', {}, 403)
  await guest.post('create', release, 403)
  assert.equal((await (await h.signIn()).post('list')).access.owner, true)
})

test('temporary owner configuration preserves independent member approval and revocation', async (t) => {
  for (const status of ['approved', 'revoked']) {
    await t.test(status, async (t) => {
      const h = await setup(t, { SEALBYTE_ALLOWED_EMAILS: status === 'revoked' ? MEMBER : '' })
      const administrator = await h.signIn()
      await manage(administrator, status === 'approved' ? 'approveAccount' : 'revokeAccount', {
        email: MEMBER,
        cohort: 'Before ownership',
      })
      const before = (await h.directory()).value.members.find((member) => member.email === MEMBER)
      h.environment.SEALBYTE_OWNER_EMAILS = OWNER + ',' + MEMBER
      h.recreate()
      const temporaryOwner = await h.signIn(MEMBER)
      assert.equal((await temporaryOwner.post('list')).access.role, 'owner')
      await manage(temporaryOwner, 'approveAccount', { email: MEMBER, cohort: 'During ownership' })
      const invitation = await manage(temporaryOwner, 'createInvitation', { email: MEMBER })
      await temporaryOwner.post('acceptInvitation', {
        token: new URL(invitation.url).hash.split('/')[1],
      })
      const during = (await h.directory()).value.members.find((member) => member.email === MEMBER)
      assert.equal(during.status, before.status)
      assert.equal(during.source, before.source)
      assert.equal(during.generation, before.generation)
      h.environment.SEALBYTE_OWNER_EMAILS = OWNER
      h.recreate()
      const result = await temporaryOwner.post('list')
      assert.equal(result.access.allowed, status === 'approved')
      assert.equal(result.access.role, status === 'approved' ? 'member' : null)
      await temporaryOwner.post('accessList', {}, 403)
      const directory = await administrator.post('accessList')
      assert.equal(directory.members.find((member) => member.email === MEMBER).status, status)
    })
  }
})

test('bootstrap owner authority requires a verified Google OAuth identity', async (t) => {
  const cases = {
    'email-only identity': ({ user }) => {
      user.identities = [{ provider: 'email' }]
    },
    'missing Google provider token': ({ session }) => {
      delete session.provider_token
    },
    'unverified Google identity': ({ user }) => {
      user.identities[0].identity_data.email_verified = false
    },
    'different Google email': ({ user }) => {
      user.identities[0].identity_data.email = OTHER
    },
  }
  for (const [name, change] of Object.entries(cases))
    await t.test(name, async (t) => {
      const h = await setup(t)
      const guest = h.browser()
      await guest.post('list')
      await guest.post('authStart', { method: 'google' })
      await guest.post('authFinish', { method: 'google', code: h.provider.code(OWNER, change) }, 403)
      assert.equal(guest.cookies.sealbyte_account, undefined)
      await guest.post('accessList', {}, 403)
      assert.deepEqual(h.provider.signOuts, [{ scope: 'local' }])
    })
})

test('members and guests cannot use any owner action or discover the directory', async (t) => {
  const h = await setup(t)
  const owner = await h.signIn()
  const member = await h.signIn(MEMBER)
  const guest = h.browser()
  await guest.post('list')
  const invite = await invitation(h, owner)
  const directory = await owner.post('accessList')
  const actions = {
    accessList: {},
    approveAccount: { email: OTHER, role: 'owner' },
    revokeAccount: { email: OWNER },
    createInvitation: { email: OTHER },
    revokeInvitation: { id: invite.id },
    pilotSummary: {},
  }
  for (const client of [member, guest]) {
    for (const [action, payload] of Object.entries(actions)) {
      const result = await client.post(action, { ...payload, version: directory.version }, 403)
      noPrivateFields(result, [OWNER, RECIPIENT, invite.token])
    }
    const state = await client.post('list')
    for (const field of ['members', 'invitations', 'audit']) assert.equal(state[field], undefined)
    noPrivateFields(state, [OWNER, RECIPIENT, invite.token])
  }
  assert.deepEqual((await member.post('list')).access, {
    required: true,
    allowed: true,
    role: 'member',
    owner: false,
  })
  assert.deepEqual(await owner.post('accessList'), directory)
})

test('an initially approved address is not an owner when no bootstrap owner is configured', async (t) => {
  const h = await setup(t, { SEALBYTE_OWNER_EMAILS: '', SEALBYTE_ALLOWED_EMAILS: OWNER })
  const member = await h.signIn()
  assert.equal((await member.post('list')).access.role, 'member')
  await member.post('accessList', {}, 403)
  await member.post('approveAccount', { email: OTHER, version: null, role: 'owner' }, 403)
})

test('approval, cohort, revocation and audit survive recreation of the handler and encrypted store', async (t) => {
  const h = await setup(t)
  let owner = await h.signIn()
  const initial = await owner.post('accessList')
  assert.deepEqual(
    await manage(owner, 'approveAccount', {
      email: ' RECIPIENT@EXAMPLE.INVALID ',
      cohort: 'Pilot team one',
    }),
    { updated: true },
  )
  let current = await owner.post('accessList')
  assert.notEqual(current.version, initial.version)
  const member = current.members.find((row) => row.email === RECIPIENT)
  assert.equal(member.role, 'member')
  assert.equal(member.status, 'approved')
  assert.equal(member.source, 'managed')
  assert.equal(member.cohort, 'Pilot team one')
  assert.ok(Number.isFinite(Date.parse(member.updatedAt)))
  assert.ok(current.audit.some((entry) => entry.actorEmail === OWNER && entry.targetEmail === RECIPIENT))
  h.recreate()
  owner = h.browser({ ...owner.cookies })
  await owner.post('list')
  assert.deepEqual(await owner.post('accessList'), current)
  const approved = await h.signIn(RECIPIENT)
  assert.equal((await approved.post('list')).access.allowed, true)
  await manage(owner, 'revokeAccount', { email: RECIPIENT })
  current = await owner.post('accessList')
  assert.equal(current.members.find((row) => row.email === RECIPIENT).status, 'revoked')
  h.recreate()
  h.database.sweepDisk()
  assert.deepEqual(await owner.post('accessList'), current)
  assert.equal((await approved.post('list')).profile, null)
  const files = (await readdir(join(h.dir, 'records'))).filter((name) => name.endsWith('.bin'))
  for (const file of files) {
    const bytes = await readFile(join(h.dir, 'records', file))
    for (const text of [OWNER, RECIPIENT, 'Pilot team one', h.provider.providerToken])
      assert.ok(!bytes.includes(text), 'Private access metadata must be encrypted on disk')
  }
})

test('all management mutations require the current directory version', async (t) => {
  const h = await setup(t)
  const owner = await h.signIn()
  const invite = await invitation(h, owner)
  const before = await owner.post('accessList')
  await manage(owner, 'approveAccount', { email: OTHER })
  const current = await owner.post('accessList')
  const mutations = [
    ['approveAccount', { email: RECIPIENT }],
    ['revokeAccount', { email: MEMBER }],
    ['createInvitation', { email: RECIPIENT }],
    ['revokeInvitation', { id: invite.id }],
  ]
  for (const [action, payload] of mutations) {
    await owner.post(action, { ...payload, version: before.version }, 409)
    await owner.post(action, payload, 409)
    assert.deepEqual(await owner.post('accessList'), current)
  }
})

test(
  'concurrent owner edits use real conditional writes and never lose the winning update',
  { timeout: 15000 },
  async (t) => {
    const h = await setup(t)
    const first = await h.signIn()
    const second = await h.signIn()
    await manage(first, 'approveAccount', { email: MEMBER })
    const before = await first.post('accessList')
    const directory = await h.directory()
    const gate = pauseNextWrite(h, (path) => path === directory.path)
    t.after(gate.release)
    const pending = first.send('approveAccount', { email: RECIPIENT, version: before.version })
    const paused = await gate.reached
    assert.equal(paused.previous, directory.etag)
    h.recreate()
    const winner = await second.send('approveAccount', { email: OTHER, version: before.version })
    gate.release()
    const loser = await pending
    assert.equal(winner.status, 200)
    assert.equal(loser.status, 409)
    const after = await second.post('accessList')
    assert.equal(after.members.find((row) => row.email === OTHER).status, 'approved')
    assert.equal(
      after.members.find((row) => row.email === RECIPIENT),
      undefined,
    )
    assert.equal(
      after.audit.some((row) => row.targetEmail === RECIPIENT),
      false,
    )
    assert.notEqual(after.version, before.version)
  },
)

test('the sole bootstrap owner and every additional bootstrap owner cannot be revoked or demoted', async (t) => {
  for (const emails of [OWNER, OWNER + ',' + OTHER])
    await t.test(emails, async (t) => {
      const h = await setup(t, { SEALBYTE_OWNER_EMAILS: emails })
      const owner = await h.signIn()
      for (const email of emails.split(',')) {
        let before = await owner.post('accessList')
        const result = await owner.send('revokeAccount', { email, version: before.version })
        assert.ok([400, 403, 409].includes(result.status), JSON.stringify(result))
        assert.deepEqual(await owner.post('accessList'), before)
        const approval = await owner.send('approveAccount', {
          email,
          role: 'member',
          version: before.version,
        })
        assert.ok([200, 400, 403, 409].includes(approval.status), JSON.stringify(approval))
        before = await owner.post('accessList')
        const protectedMember = before.members.find((row) => row.email === email)
        assert.equal(protectedMember.role, 'owner')
        assert.equal(protectedMember.status, 'approved')
        assert.equal(protectedMember.source, 'bootstrap')
      }
      assert.equal((await owner.post('list')).access.owner, true)
    })
})

test('explicit revocation overrides initial approval and reapproval cannot revive any old session', async (t) => {
  const h = await setup(t)
  const owner = await h.signIn()
  const member = await h.signIn(MEMBER)
  await member.post('saveDraft', { draft, version: null })
  const { record } = await member.post('create', release)
  const stale = h.browser({ ...member.cookies })
  await stale.post('list')
  const untouched = h.browser({ ...member.cookies })
  const before = await h.database.read('review-' + record.id)
  await manage(owner, 'revokeAccount', { email: MEMBER })
  await stale.post('remove', { id: record.id, version: record.version }, 409)
  assert.equal(stale.cookies.sealbyte_account, undefined)
  assert.equal((await stale.post('list')).access.allowed, false)
  await stale.post('getDraft', {}, 403)
  await stale.post('authStart', { method: 'google' })
  await stale.post('authFinish', { method: 'google', code: h.provider.code(MEMBER) }, 403)
  await manage(owner, 'approveAccount', { email: MEMBER })
  h.recreate()
  const invalid = await untouched.post('list')
  assert.equal(invalid.profile, null)
  assert.equal(invalid.access.allowed, false)
  assert.equal(untouched.cookies.sealbyte_account, undefined)
  assert.deepEqual(await h.database.read('review-' + record.id), before)
  const fresh = await h.signIn(MEMBER)
  assert.equal((await fresh.post('get', { id: record.id })).record.id, record.id)
  assert.deepEqual((await fresh.post('getDraft')).draft, draft)
})

test('owner access and approval never grant another person’s private history or draft', async (t) => {
  const h = await setup(t)
  const member = await h.signIn(MEMBER)
  await member.post('saveDraft', { draft, version: null })
  const { record } = await member.post('create', release)
  const owner = await h.signIn()
  await manage(owner, 'approveAccount', { email: RECIPIENT })
  const recipient = await h.signIn(RECIPIENT)
  for (const client of [owner, recipient]) {
    assert.deepEqual((await client.post('list')).records, [])
    assert.deepEqual(await client.post('getDraft'), { draft: null, version: null })
    await client.post('get', { id: record.id }, 404)
  }
})

test('invitation information is public, email-free, single-use and durable across recreation', async (t) => {
  const h = await setup(t)
  const owner = await h.signIn()
  const createdAt = Date.now()
  const invite = await invitation(h, owner, RECIPIENT, { cohort: 'Pilot team two' })
  assert.ok(Date.parse(invite.expiresAt) >= createdAt + 72 * HOUR - 1000)
  assert.ok(Date.parse(invite.expiresAt) <= Date.now() + 72 * HOUR + 1000)
  const guest = h.browser()
  await guest.post('list')
  const info = await guest.post('invitationInfo', { token: invite.token })
  assert.deepEqual(info, { available: true, expiresAt: invite.expiresAt, destination: 'onboarding' })
  noPrivateFields(info, [RECIPIENT, OWNER, invite.token])
  h.recreate()
  assert.deepEqual(await guest.post('invitationInfo', { token: invite.token }), info)
  await guest.post('authStart', { method: 'google', invitation: invite.token })
  assert.deepEqual(
    await guest.post('authFinish', {
      method: 'google',
      code: h.provider.code(RECIPIENT),
    }),
    { signedIn: true, returnTo: 'onboarding' },
  )
  assert.equal((await guest.post('list')).access.role, 'member')
  await guest.post('invitationInfo', { token: invite.token }, 403)
  await guest.post('acceptInvitation', { token: invite.token }, 403)
  const directory = await owner.post('accessList')
  const accepted = directory.invitations.find((row) => row.id === invite.id)
  assert.equal(accepted.status, 'accepted')
  assert.ok(Number.isFinite(Date.parse(accepted.acceptedAt)))
  assert.equal(directory.members.find((row) => row.email === RECIPIENT).cohort, 'Pilot team two')
  noPrivateFields(directory, [invite.token, h.provider.providerToken])
  assert.equal(JSON.stringify(await h.records()).includes(h.provider.providerToken), false)
  h.recreate()
  assert.equal((await guest.post('list')).access.allowed, true)
  assert.equal(
    (await owner.post('accessList')).invitations.find((row) => row.id === invite.id).status,
    'accepted',
  )
})

test('a wrong Google account does not consume or reveal the intended recipient’s invitation', async (t) => {
  for (const email of [OTHER, MEMBER])
    await t.test(email, async (t) => {
      const h = await setup(t)
      const owner = await h.signIn()
      const invite = await invitation(h, owner)
      const wrong = h.browser()
      await wrong.post('list')
      await wrong.post('authStart', { method: 'google', invitation: invite.token })
      const rejected = await wrong.post(
        'authFinish',
        { method: 'google', code: h.provider.code(email), email: RECIPIENT },
        403,
      )
      noPrivateFields(rejected, [RECIPIENT, invite.token])
      assert.equal(wrong.cookies.sealbyte_account, undefined)
      assert.equal((await wrong.post('list')).profile, null)
      assert.equal((await wrong.post('invitationInfo', { token: invite.token })).available, true)
      const member = await h.signIn(RECIPIENT, { invitation: invite.token })
      assert.equal((await member.post('list')).access.allowed, true)
      assert.equal(
        (await owner.post('accessList')).invitations.find((row) => row.id === invite.id).status,
        'accepted',
      )
    })
})

test('replacing or revoking an invitation invalidates old links and in-flight OAuth challenges', async (t) => {
  for (const operation of ['replace', 'revokeInvitation', 'revokeAccount'])
    await t.test(operation, async (t) => {
      const h = await setup(t)
      const owner = await h.signIn()
      const old = await invitation(h, owner)
      const guest = h.browser()
      await guest.post('list')
      const missing = await guest.post('invitationInfo', { token: 'x'.repeat(43) }, 403)
      await guest.post('authStart', { method: 'google', invitation: old.token })
      let replacement
      if (operation === 'replace') replacement = await invitation(h, owner)
      else
        await manage(
          owner,
          operation,
          operation === 'revokeAccount' ? { email: RECIPIENT } : { id: old.id },
        )
      assert.deepEqual(await guest.post('invitationInfo', { token: old.token }, 403), missing)
      await guest.post('authFinish', { method: 'google', code: h.provider.code(RECIPIENT) }, 403)
      assert.equal(guest.cookies.sealbyte_account, undefined)
      const after = await owner.post('accessList')
      assert.equal(after.invitations.find((row) => row.id === old.id).status, 'revoked')
      h.recreate()
      assert.deepEqual(await guest.post('invitationInfo', { token: old.token }, 403), missing)
      if (replacement) {
        assert.notEqual(replacement.token, old.token)
        assert.equal((await guest.post('invitationInfo', { token: replacement.token })).available, true)
        await h.signIn(RECIPIENT, { invitation: replacement.token }, guest)
      }
    })
})

test('expired invitations fail before cleanup, including OAuth started while the invitation was live', async (t) => {
  const h = await setup(t)
  const owner = await h.signIn()
  const invite = await invitation(h, owner, RECIPIENT, { expiresInHours: 1 })
  const guest = h.browser()
  await guest.post('list')
  const missing = await guest.post('invitationInfo', { token: 'x'.repeat(43) }, 403)
  await guest.post('authStart', { method: 'google', invitation: invite.token })
  const row = await h.directory()
  values(row.value.invitations).find((entry) => entry.id === invite.id).expiresAt = new Date(
    0,
  ).toISOString()
  await h.database.write(row.path, row.value, row.etag)
  assert.deepEqual(await guest.post('invitationInfo', { token: invite.token }, 403), missing)
  await guest.post('authFinish', { method: 'google', code: h.provider.code(RECIPIENT) }, 403)
  assert.equal(guest.cookies.sealbyte_account, undefined)
  assert.equal(
    (await owner.post('accessList')).invitations.find((entry) => entry.id === invite.id).status,
    'expired',
  )
  assert.ok(await h.database.read(row.path), 'Expiration is enforced without deleting the directory')
})

test(
  'an invitation that expires while the login is staged cannot commit admission',
  { timeout: 15000 },
  async (t) => {
    const h = await setup(t)
    const owner = await h.signIn()
    const invite = await invitation(h, owner)
    const guest = h.browser()
    await guest.post('list')
    const row = await h.directory()
    const deadline = Date.now() + 1000
    values(row.value.invitations).find((entry) => entry.id === invite.id).expiresAt = new Date(
      deadline,
    ).toISOString()
    const version = await h.database.write(row.path, row.value, row.etag)
    await guest.post('authStart', { method: 'google', invitation: invite.token })
    const gate = pauseNextWrite(h, (path) => path.startsWith('login-'))
    t.after(gate.release)
    const pending = guest.send('authFinish', { method: 'google', code: h.provider.code(RECIPIENT) })
    await gate.reached
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now() + 20)))
    gate.release()
    assert.equal((await pending).status, 403)
    assert.equal(guest.cookies.sealbyte_account, undefined)
    assert.equal((await h.database.read(row.path)).etag, version)
    assert.equal((await guest.post('list')).access.allowed, false)
    await guest.post('invitationInfo', { token: invite.token }, 403)
    const logins = (await h.records()).filter((entry) => entry.path.startsWith('login-'))
    assert.equal(
      logins.some((entry) => entry.value.email === RECIPIENT),
      false,
    )
  },
)

test('invitation lifetime, cohort and recipient validation cannot mutate the directory', async (t) => {
  const h = await setup(t)
  const owner = await h.signIn()
  const before = await owner.post('accessList')
  for (const payload of [
    { expiresInHours: 0 },
    { expiresInHours: -1 },
    { expiresInHours: 169 },
    { expiresInHours: 'tomorrow' },
    { cohort: 'x'.repeat(81) },
    { email: '*' },
    { email: 'a@example.invalid;b@example.invalid' },
  ]) {
    await owner.post('createInvitation', { email: RECIPIENT, ...payload, version: before.version }, 400)
    assert.deepEqual(await owner.post('accessList'), before)
  }
  await owner.post(
    'approveAccount',
    { email: RECIPIENT, cohort: 'x'.repeat(81), version: before.version },
    400,
  )
  assert.deepEqual(await owner.post('accessList'), before)
  const maximum = await invitation(h, owner, RECIPIENT, { expiresInHours: 168, cohort: 'x'.repeat(80) })
  assert.ok(Date.parse(maximum.expiresAt) > Date.now() + 167 * HOUR)
})

test('an approved signed-in recipient accepts an invitation without starting another provider login', async (t) => {
  const h = await setup(t)
  const owner = await h.signIn()
  const member = await h.signIn(MEMBER)
  const wrong = await h.signIn(OWNER)
  const invite = await invitation(h, owner, MEMBER, { returnTo: 'new', cohort: 'Pilot team three' })
  const calls = h.provider.exchanges.length
  const cookie = member.cookies.sealbyte_account
  await wrong.post('acceptInvitation', { token: invite.token }, 403)
  assert.equal((await member.post('invitationInfo', { token: invite.token })).available, true)
  assert.deepEqual(await member.post('acceptInvitation', { token: invite.token, returnTo: 'history' }), {
    accepted: true,
    returnTo: 'new',
  })
  assert.equal(h.provider.exchanges.length, calls)
  assert.equal(member.cookies.sealbyte_account, cookie)
  assert.equal((await member.post('list')).access.allowed, true)
  await member.post('acceptInvitation', { token: invite.token }, 403)
  const directory = await owner.post('accessList')
  assert.equal(directory.members.find((row) => row.email === MEMBER).cohort, 'Pilot team three')
  assert.equal(directory.invitations.find((row) => row.id === invite.id).status, 'accepted')
})

test('invitation and return destination are bound to the backend OAuth challenge', async (t) => {
  const h = await setup(t)
  const owner = await h.signIn()
  const invite = await invitation(h, owner, RECIPIENT, { returnTo: 'new' })
  const unrelated = await invitation(h, owner, OTHER, { returnTo: 'history' })
  const guest = h.browser()
  await guest.post('list')
  await guest.post('authStart', { method: 'google', invitation: invite.token })
  const result = await guest.post('authFinish', {
    method: 'google',
    code: h.provider.code(RECIPIENT),
    invitation: unrelated.token,
    returnTo: 'https://external.invalid/steal',
  })
  assert.deepEqual(result, { signedIn: true, returnTo: 'new' })
  await guest.post('list')
  const after = await owner.post('accessList')
  assert.equal(after.invitations.find((row) => row.id === invite.id).status, 'accepted')
  assert.equal(after.invitations.find((row) => row.id === unrelated.id).status, 'pending')
})

test('ordinary Google login preserves every permitted private return route from its challenge', async (t) => {
  const id = randomUUID()
  for (const returnTo of [
    'onboarding',
    'new',
    'history',
    'review/' + id,
    'invite/' + id + '/' + 'a'.repeat(43),
    'report/' + id + '/' + 'b'.repeat(43),
  ]) {
    await t.test(returnTo, async (t) => {
      const h = await setup(t)
      const member = h.browser()
      await member.post('list')
      await member.post('authStart', { method: 'google', returnTo })
      h.recreate()
      assert.deepEqual(
        await member.post('authFinish', {
          method: 'google',
          code: h.provider.code(MEMBER),
          returnTo: 'https://external.invalid',
        }),
        { signedIn: true, returnTo },
      )
    })
  }
})

test('external and malformed return targets are rejected before provider login or invitation creation', async (t) => {
  const targets = [
    'https://external.invalid',
    '//external.invalid',
    '/\\external.invalid',
    'javascript:alert(1)',
    '../history',
    '/history',
    '#history',
    'review/not-a-uuid',
    'review/' + randomUUID() + '/extra',
    'invite/' + randomUUID() + '/short',
    'report/' + randomUUID() + '/a?next=https://external.invalid',
    'history\n',
  ]
  for (const returnTo of targets)
    await t.test(JSON.stringify(returnTo), async (t) => {
      const h = await setup(t)
      const owner = await h.signIn()
      const guest = h.browser()
      await guest.post('list')
      const starts = h.provider.starts.length
      await guest.post('authStart', { method: 'google', returnTo }, 400)
      assert.equal(h.provider.starts.length, starts)
      const before = await owner.post('accessList')
      await owner.post('createInvitation', { email: RECIPIENT, returnTo, version: before.version }, 400)
      assert.deepEqual(await owner.post('accessList'), before)
    })
})

test(
  'one invitation admits only one racing OAuth callback through storage conditional writes',
  { timeout: 15000 },
  async (t) => {
    const h = await setup(t)
    const owner = await h.signIn()
    const invite = await invitation(h, owner)
    const first = h.browser()
    const second = h.browser()
    for (const client of [first, second]) {
      await client.post('list')
      await client.post('authStart', { method: 'google', invitation: invite.token })
    }
    const row = await h.directory()
    const gate = pauseNextWrite(
      h,
      (path, value) =>
        path === row.path &&
        values(value.invitations).some((entry) => entry.id === invite.id && entry.status === 'accepted'),
    )
    t.after(gate.release)
    const pending = first.send('authFinish', { method: 'google', code: h.provider.code(RECIPIENT) })
    assert.equal((await gate.reached).previous, row.etag)
    h.recreate()
    const winner = await second.send('authFinish', {
      method: 'google',
      code: h.provider.code(RECIPIENT),
    })
    gate.release()
    const loser = await pending
    assert.equal(winner.status, 200)
    assert.ok([403, 409].includes(loser.status), JSON.stringify(loser))
    assert.equal(first.cookies.sealbyte_account, undefined)
    assert.equal((await first.post('list')).access.allowed, false)
    assert.equal((await second.post('list')).access.allowed, true)
    const after = await owner.post('accessList')
    assert.equal(
      after.invitations.filter((entry) => entry.id === invite.id && entry.status === 'accepted').length,
      1,
    )
    const acceptedAudit = after.audit.filter(
      (entry) => entry.invitationId === invite.id && /accept/i.test(entry.action),
    )
    assert.equal(acceptedAudit.length, 1)
    assert.ok(
      h.writes.filter((entry) => entry.path === row.path && entry.previous === row.etag).length >= 2,
    )
  },
)

test(
  'two signed-in recipients cannot consume the same invitation concurrently',
  { timeout: 15000 },
  async (t) => {
    const h = await setup(t)
    const owner = await h.signIn()
    const first = await h.signIn(MEMBER)
    const second = await h.signIn(MEMBER)
    const invite = await invitation(h, owner, MEMBER)
    const row = await h.directory()
    const gate = pauseNextWrite(
      h,
      (path, value) =>
        path === row.path &&
        values(value.invitations).some((entry) => entry.id === invite.id && entry.status === 'accepted'),
    )
    t.after(gate.release)
    const pending = first.send('acceptInvitation', { token: invite.token })
    await gate.reached
    h.recreate()
    const winner = await second.send('acceptInvitation', { token: invite.token })
    gate.release()
    const loser = await pending
    assert.equal(winner.status, 200)
    assert.ok([403, 409].includes(loser.status), JSON.stringify(loser))
    const after = await owner.post('accessList')
    assert.equal(
      after.audit.filter((entry) => entry.invitationId === invite.id && /accept/i.test(entry.action))
        .length,
      1,
    )
    for (const client of [first, second]) assert.equal((await client.post('list')).access.allowed, true)
  },
)

test('a replayed OAuth challenge is claimed once even when its conditional deletion fails', async (t) => {
  const h = await setup(t)
  const guest = h.browser()
  await guest.post('list')
  await guest.post('authStart', { method: 'google', returnTo: 'history' })
  const replay = h.browser({ ...guest.cookies })
  await replay.post('list')
  h.hooks.remove = (path) => {
    if (path.startsWith('challenge-'))
      throw Object.assign(Error('Injected storage outage'), { status: 503 })
  }
  const code = h.provider.code(MEMBER)
  await guest.post('authFinish', { method: 'google', code }, 503)
  assert.equal(h.provider.exchanges.length, 0)
  assert.equal(guest.cookies.sealbyte_account, undefined)
  delete h.hooks.remove
  await guest.post('authFinish', { method: 'google', code })
  await replay.post('authFinish', { method: 'google', code }, 403)
  assert.equal(h.provider.exchanges.length, 1)
})

test(
  'racing callbacks exchange one OAuth challenge only after winning its conditional claim',
  { timeout: 15000 },
  async (t) => {
    const h = await setup(t)
    const first = h.browser()
    await first.post('list')
    await first.post('authStart', { method: 'google', returnTo: 'history' })
    const second = h.browser({ ...first.cookies })
    await second.post('list')
    const reached = Promise.withResolvers()
    const release = Promise.withResolvers()
    let claimed = false
    h.hooks.remove = async (path, previous) => {
      if (claimed || !path.startsWith('challenge-')) return
      claimed = true
      assert.ok(previous, 'The claim must carry the storage version it read')
      reached.resolve()
      await release.promise
    }
    t.after(() => release.resolve())
    const code = h.provider.code(MEMBER)
    const pending = first.send('authFinish', { method: 'google', code })
    await reached.promise
    h.recreate()
    const winner = await second.send('authFinish', { method: 'google', code })
    release.resolve()
    const loser = await pending
    delete h.hooks.remove
    assert.equal(winner.status, 200)
    assert.ok([403, 409].includes(loser.status), JSON.stringify(loser))
    assert.equal(h.provider.exchanges.length, 1)
    assert.equal(first.cookies.sealbyte_account, undefined)
    assert.equal((await second.post('list')).access.allowed, true)
  },
)

test('directory storage read and approval write failures fail closed without partial changes', async (t) => {
  const h = await setup(t)
  const owner = await h.signIn()
  await manage(owner, 'approveAccount', { email: MEMBER })
  const before = await owner.post('accessList')
  const row = await h.directory()
  h.hooks.read = (path) => {
    if (path === row.path) throw Object.assign(Error('Injected storage outage'), { status: 503 })
  }
  for (const action of ['list', 'accessList', 'getDraft']) {
    const error = await owner.post(action, {}, 503)
    noPrivateFields(error, [OWNER, MEMBER])
  }
  delete h.hooks.read
  h.hooks.write = (path) => {
    if (path === row.path) throw Object.assign(Error('Injected storage outage'), { status: 503 })
  }
  await owner.post('approveAccount', { email: RECIPIENT, version: before.version }, 503)
  delete h.hooks.write
  assert.deepEqual(await owner.post('accessList'), before)
  const guest = h.browser()
  await guest.post('list')
  await guest.post('authStart', { method: 'google' })
  await guest.post('authFinish', { method: 'google', code: h.provider.code(RECIPIENT) }, 403)
  assert.equal(guest.cookies.sealbyte_account, undefined)
})

test('failed invitation claim persistence never grants admission or a session', async (t) => {
  for (const target of ['directory', 'login'])
    await t.test(target, async (t) => {
      const h = await setup(t)
      const owner = await h.signIn()
      const invite = await invitation(h, owner)
      const guest = h.browser()
      await guest.post('list')
      await guest.post('authStart', { method: 'google', invitation: invite.token })
      const row = await h.directory()
      const before = await owner.post('accessList')
      h.hooks.write = (path) => {
        if (target === 'directory' ? path === row.path : path.startsWith('login-'))
          throw Object.assign(Error('Injected storage outage'), { status: 503 })
      }
      await guest.post('authFinish', { method: 'google', code: h.provider.code(RECIPIENT) }, 503)
      delete h.hooks.write
      assert.equal(guest.cookies.sealbyte_account, undefined)
      assert.equal((await guest.post('list')).access.allowed, false)
      if (target === 'directory') {
        assert.deepEqual(await owner.post('accessList'), before)
        assert.equal((await guest.post('invitationInfo', { token: invite.token })).available, true)
      }
      const logins = (await h.records()).filter((entry) => entry.path.startsWith('login-'))
      assert.equal(
        logins.some((entry) => entry.value.email === RECIPIENT),
        false,
      )
    })
})

test('management and admission retain same-origin and per-browser workspace protections', async (t) => {
  const h = await setup(t)
  const first = await h.signIn()
  const second = await h.signIn()
  const { workspace } = await first.post('list')
  const before = await first.post('accessList')
  await second.post('approveAccount', { email: RECIPIENT, version: before.version, workspace }, 409)
  const crossOrigin = await first.send(
    'approveAccount',
    { email: RECIPIENT, version: before.version },
    { origin: 'https://external.invalid' },
  )
  assert.equal(crossOrigin.status, 403)
  assert.deepEqual(await first.post('accessList'), before)
  const invite = await invitation(h, first, OWNER)
  await second.post('acceptInvitation', { token: invite.token, workspace }, 409)
  assert.equal((await second.post('invitationInfo', { token: invite.token })).available, true)
})

test('legacy unrestricted guest, recovery-key, Google and draft flows remain available', async (t) => {
  const h = await setup(t, { SEALBYTE_OWNER_EMAILS: undefined, SEALBYTE_ALLOWED_EMAILS: undefined })
  const guest = h.browser()
  const initial = await guest.post('list')
  assert.equal(initial.access.required, false)
  assert.equal(initial.access.allowed, true)
  const { record } = await guest.post('create', release)
  const { key } = await guest.post('makeKey', { draft })
  await guest.post('list')
  const restored = h.browser()
  await restored.post('list')
  await restored.post('restoreKey', { key })
  await restored.post('list')
  assert.equal((await restored.post('get', { id: record.id })).record.id, record.id)
  assert.deepEqual((await restored.post('getDraft')).draft, draft)
  await restored.post('accessList', {}, 403)
  const google = h.browser()
  await google.post('list')
  await google.post('authStart', { method: 'google' })
  assert.deepEqual(await google.post('authFinish', { method: 'google', code: h.provider.code(OTHER) }), {
    signedIn: true,
  })
  await google.post('list')
  await google.post('saveDraft', { draft, version: null })
  assert.deepEqual((await google.post('getDraft')).draft, draft)
  await google.post('accessList', {}, 403)
  assert.deepEqual(await google.post('signOut'), { signedOut: true })
  assert.equal((await google.post('list')).profile, null)
})

// ── Open access for the people a release record is for ──────────────────────

async function signedFlow(h, lead) {
  let { record } = await lead.post('create', release)
  ;({ record } = await lead.post('run', { id: record.id, version: record.version }))
  for (const { id } of record.analysis.observations)
    ({ record } = await lead.post('decide', {
      id: record.id,
      version: record.version,
      observationId: id,
      verdict: 'accept',
    }))
  return record
}

test('anyone can request access, and owners see, approve or dismiss the request', async (t) => {
  const h = await setup(t)
  const guest = h.browser()
  await guest.post('list')
  const ask = {
    email: 'Dana@Protocol.example',
    name: 'Dana Ilori',
    organization: 'Tidewell',
    topic: 'Upgrade review',
    note: 'Release v2.4 goes to our Safe signers next week.',
  }
  assert.deepEqual(await guest.post('requestAccess', ask), { requested: true })
  await guest.post('requestAccess', { ...ask, email: 'not-an-email' }, 400)
  await guest.post('requestAccess', { ...ask, name: ' ' }, 400)
  // An approved address gets the same answer and leaves no request behind.
  assert.deepEqual(await guest.post('requestAccess', { ...ask, email: MEMBER }), { requested: true })
  const owner = await h.signIn()
  let { requests } = await owner.post('accessList')
  assert.equal(requests.length, 1)
  assert.deepEqual(
    { ...requests[0], id: undefined, createdAt: undefined, updatedAt: undefined },
    {
      ...ask,
      email: 'dana@protocol.example',
      id: undefined,
      source: 'app',
      status: 'pending',
      createdAt: undefined,
      updatedAt: undefined,
    },
  )
  // A repeated request updates the pending entry instead of adding another.
  await guest.post('requestAccess', { ...ask, note: 'Now with the audit report.' })
  ;({ requests } = await owner.post('accessList'))
  assert.equal(requests.length, 1)
  assert.equal(requests[0].note, 'Now with the audit report.')
  await manage(owner, 'approveAccount', { email: ask.email, cohort: 'Tidewell' })
  ;({ requests } = await owner.post('accessList'))
  assert.equal(requests[0].status, 'approved')
  await guest.post('requestAccess', { ...ask, email: 'signer@example.invalid' })
  ;({ requests } = await owner.post('accessList'))
  const pending = requests.find((item) => item.status === 'pending')
  const member = await h.signIn(MEMBER)
  await member.post('dismissRequest', { id: pending.id, version: 0 }, 403)
  await manage(owner, 'dismissRequest', { id: pending.id })
  ;({ requests } = await owner.post('accessList'))
  assert.equal(requests.find((item) => item.id === pending.id).status, 'dismissed')
  await manage(owner, 'dismissRequest', { id: pending.id }).catch(() => {})
  const { version } = await owner.post('accessList')
  await owner.post('dismissRequest', { id: pending.id, version }, 404)
})

test('the public website can submit access requests and nothing else', async (t) => {
  const site = 'https://www.sealbyte.example'
  const h = await setup(t, { SEALBYTE_WEBSITE_ORIGINS: site })
  const call = (origin, body, method = 'POST') =>
    fetch(h.origin + '/api/work', {
      method,
      headers: { origin, 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
    })
  const preflight = await call(site, null, 'OPTIONS')
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), site)
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST')
  assert.equal((await call('https://attacker.example', null, 'OPTIONS')).status, 403)
  const request = { action: 'requestAccess', email: 'lead@protocol.example', name: 'Dana Ilori' }
  const accepted = await call(site, request)
  assert.equal(accepted.status, 200)
  assert.deepEqual(await accepted.json(), { requested: true })
  assert.equal(accepted.headers.get('access-control-allow-origin'), site)
  assert.equal(accepted.headers.getSetCookie().length, 0)
  for (const action of ['list', 'verify', 'shared', 'authStart'])
    assert.equal((await call(site, { action })).status, 403, action)
  assert.equal((await call('https://attacker.example', request)).status, 403)
  const owner = await h.signIn()
  const { requests } = await owner.post('accessList')
  assert.equal(requests[0].source, 'website')
  for (let n = 1; n < 10; n++) assert.equal((await call(site, request)).status, 200)
  const limited = await call(site, request)
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('access-control-allow-origin'), site)
})

test('a lead admits one named peer as a reviewer who can review but not start reviews', async (t) => {
  const h = await setup(t)
  const lead = await h.signIn(MEMBER)
  const record = await signedFlow(h, lead)
  const submit = { id: record.id, version: record.version, name: 'Morgan Lead' }
  await lead.post('submit', { ...submit, peerEmail: MEMBER }, 400)
  await lead.post('submit', { ...submit, peerEmail: 'not-an-email' }, 400)
  const sent = await lead.post('submit', { ...submit, peerEmail: RECIPIENT })
  assert.ok(sent.token)
  assert.equal(sent.peer.email, RECIPIENT)
  assert.equal(sent.peer.admitted, false)
  const admission = new URL(sent.peer.url).hash.slice('#welcome/'.length)
  const peer = h.browser()
  await peer.post('list')
  const info = await peer.post('invitationInfo', { token: admission })
  assert.equal(info.destination, 'invite')
  assert.equal(info.kind, 'peer')
  assert.equal(info.invitedBy, MEMBER)
  // The admission link works only for the named Google account.
  const intruder = h.browser()
  await intruder.post('list')
  await intruder.post('authStart', { method: 'google', invitation: admission })
  await intruder.post('authFinish', { method: 'google', code: h.provider.code(OTHER) }, 403)
  await peer.post('authStart', { method: 'google', invitation: admission })
  const finished = await peer.post('authFinish', { method: 'google', code: h.provider.code(RECIPIENT) })
  assert.equal(finished.returnTo, 'invite/' + record.id + '/' + sent.token)
  const session = await peer.post('list')
  assert.equal(session.access.role, 'reviewer')
  assert.equal(session.access.reviewer, true)
  assert.equal(session.access.allowed, true)
  const joined = await peer.post('join', { id: record.id, token: sent.token })
  assert.equal(joined.record.role, 'peer')
  const blocked = await peer.send('create', release)
  assert.equal(blocked.status, 403)
  assert.match(blocked.data.error, /review releases you are invited to/)
  const signed = await peer.post('sign', {
    id: record.id,
    version: joined.record.version,
    name: 'Riley Peer',
  })
  assert.equal(signed.record.status, 'signed')
  const owner = await h.signIn()
  const list = await owner.post('accessList')
  const reviewer = list.members.find((member) => member.email === RECIPIENT)
  assert.equal(reviewer.role, 'reviewer')
  assert.equal(reviewer.source, 'peer')
  const entry = list.invitations.find((item) => item.email === RECIPIENT)
  assert.equal(entry.kind, 'peer')
  assert.equal(entry.invitedBy, MEMBER)
  assert.ok(list.audit.some((item) => item.action === 'peerInvitationCreated'))
  // An owner can grant the reviewer a full workspace.
  await manage(owner, 'approveAccount', { email: RECIPIENT })
  assert.equal((await peer.post('list')).access.role, 'member')
  // A peer who already has access needs no admission link.
  const second = await signedFlow(h, lead)
  const again = await lead.post('submit', {
    id: second.id,
    version: second.version,
    name: 'Morgan Lead',
    peerEmail: OWNER,
  })
  assert.deepEqual(again.peer, { admitted: true, email: OWNER })
})

test('a signed report opens from its link without an approved account, until revoked', async (t) => {
  const h = await setup(t)
  const lead = await h.signIn(MEMBER)
  const record = await signedFlow(h, lead)
  const sent = await lead.post('submit', { id: record.id, version: record.version, name: 'Morgan Lead' })
  const peer = await h.signIn(OWNER)
  const joined = await peer.post('join', { id: record.id, token: sent.token })
  const signed = await peer.post('sign', {
    id: record.id,
    version: joined.record.version,
    name: 'Riley Peer',
  })
  await lead.post('share', { id: record.id, version: signed.record.version, days: 5 }, 400)
  const shared = await lead.post('share', { id: record.id, version: signed.record.version, days: 7 })
  const lifetime = Date.parse(shared.record.shareExpiresAt) - Date.now()
  assert.ok(lifetime > 6.9 * 24 * HOUR && lifetime <= 7 * 24 * HOUR, 'a seven-day link')
  const stranger = h.browser()
  const session = await stranger.post('list')
  assert.equal(session.access.allowed, false)
  const edition = await stranger.post('shared', { id: record.id, token: shared.token })
  assert.equal(edition.report.title, release.title)
  assert.ok(edition.signed.signature)
  assert.ok(Array.isArray(edition.report.sources))
  await stranger.post('shared', { id: record.id, token: 'x'.repeat(43) }, 404)
  await stranger.post('get', { id: record.id }, 403)
  await lead.post('unshare', { id: record.id, version: shared.record.version })
  await stranger.post('shared', { id: record.id, token: shared.token }, 404)
})

test('access requests preserve contextual joiners and reject hidden controls', async (t) => {
  const h = await setup(t)
  const guest = h.browser()
  await guest.post('list')
  const ask = {
    email: 'lead@protocol.example',
    name: 'علی\u200Cرضا',
    organization: 'क्\u200Dष',
    note: 'Review 👩🏽\u200D💻',
  }
  for (const field of ['name', 'organization', 'note']) {
    for (const bad of ['a\u202Eb', 'a\u200Bb', '\u200C']) {
      const response = await guest.post('requestAccess', { ...ask, [field]: bad }, 400)
      assert.match(response.error, /hidden control characters/)
    }
  }
  await guest.post('requestAccess', ask)
  const owner = await h.signIn()
  const { requests } = await owner.post('accessList')
  for (const field of Object.keys(ask)) assert.equal(requests[0][field], ask[field])
})
