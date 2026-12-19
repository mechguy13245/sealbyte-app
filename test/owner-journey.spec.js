import { test as base, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import { launch } from '../scripts/serve.js'

// Real application, official Supabase SDK, local OAuth provider. Every account
// and review in this file is an isolated test fixture, never a customer record.
const owner = 'owner@example.invalid'
const member = 'member@example.invalid'
const recipient = 'recipient@example.invalid'
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const field = (scope, name) => scope.getByLabel(name, { exact: true })
const section = (scope, name) => scope.getByRole('region', { name, exact: true })

function localProvider(origin) {
  const users = new Map()
  const codes = new Map()
  const state = { email: owner, exchanges: 0 }
  const server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, origin)
    const query = Object.fromEntries(searchParams)
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (pathname === '/auth/v1/authorize' && req.method === 'GET') {
      if (
        query.redirect_to !== origin + '/auth/callback' ||
        query.provider !== 'google' ||
        query.code_challenge_method !== 's256' ||
        !query.code_challenge
      )
        return reply(400, { message: 'Unexpected offline sign-in request' })
      if (state.cancel) {
        state.cancel = false
        res.writeHead(302, { Location: query.redirect_to + '?error=access_denied' })
        return res.end()
      }
      if (!users.has(state.email))
        users.set(state.email, {
          id: randomUUID(),
          email: state.email,
          email_confirmed_at: new Date().toISOString(),
          app_metadata: { provider: 'email', providers: ['email', 'google'] },
          identities: [
            { provider: 'google', identity_data: { email: state.email, email_verified: true } },
          ],
        })
      const code = randomUUID()
      codes.set(code, { challenge: query.code_challenge, user: users.get(state.email) })
      res.writeHead(302, { Location: query.redirect_to + '?code=' + code })
      return res.end()
    }
    if (pathname === '/auth/v1/token' && query.grant_type === 'pkce' && req.method === 'POST') {
      state.exchanges++
      const { auth_code, code_verifier } = await json(req)
      const saved = codes.get(auth_code)
      codes.delete(auth_code)
      if (
        !saved ||
        createHash('sha256')
          .update(code_verifier || '')
          .digest('base64url') !== saved.challenge
      )
        return reply(400, { message: 'Expired or invalid code' })
      return reply(200, {
        user: saved.user,
        provider_token: 'offline-google',
        access_token: 'offline-access',
        refresh_token: 'offline-refresh',
        expires_in: 3600,
      })
    }
    if (pathname === '/auth/v1/logout' && req.method === 'POST') return reply(200, {})
    return reply(404, { message: 'Unexpected offline provider request' })
  })
  return { server, state }
}

const close = (server) =>
  new Promise((resolve) => {
    server.close(resolve)
    server.closeAllConnections()
  })
const test = base.extend({
  app: async ({ context }, use, info) => {
    const dir = info.outputPath('workspace')
    const app = await launch({
      PORT: '0',
      SEALBYTE_DIR: dir,
      SEALBYTE_OWNER_EMAILS: owner,
      SEALBYTE_ALLOWED_EMAILS: member,
    })
    const { server, state } = localProvider(app.origin)
    try {
      await new Promise((resolve, reject) =>
        server.once('error', reject).listen(0, '127.0.0.1', resolve),
      )
      const url = 'http://localhost:' + server.address().port
      app.config.auth = { url, key: 'offline-only', enabled: ['google'] }
      const localOnly = (route) =>
        [app.origin, url].includes(new URL(route.request().url()).origin)
          ? route.continue()
          : route.abort()
      await context.route('**/*', localOnly)
      await use({ ...app, provider: state, localOnly })
    } finally {
      await Promise.all([close(server), close(app.server)])
      await rm(dir, { recursive: true, force: true })
    }
  },
})
test.use({ headless: true, actionTimeout: 7000, navigationTimeout: 10000, serviceWorkers: 'block' })

async function signedIn(page, app, email = owner, route = '') {
  app.provider.email = email
  await page.goto(app.origin + '/' + (route ? '#' + route : ''))
  await button(page.getByRole('main'), 'Continue with Google').click()
  await expect(button(page, 'My workspace')).toBeVisible()
}
async function ownerScreen(page, app) {
  await signedIn(page, app)
  await page.getByRole('navigation').getByRole('link', { name: 'Owner', exact: true }).click()
  await expect(button(page, 'Create invitation')).toBeEnabled()
}
async function post(page, app, action, payload = {}) {
  const headers = { origin: app.origin }
  const { workspace } = await (
    await page.request.post(app.origin + '/api/work', {
      headers,
      data: { action: 'list', history: false },
    })
  ).json()
  return page.request.post(app.origin + '/api/work', {
    headers,
    data: { action, workspace, ...payload },
  })
}
async function invitation(page, app, email = recipient, extra = {}) {
  const { version } = await (await post(page, app, 'accessList')).json()
  const response = await post(page, app, 'createInvitation', {
    email,
    version,
    expiresInHours: 72,
    ...extra,
  })
  await expect(response).toBeOK()
  return response.json()
}
async function queueReview(page, app, title = 'Offline Apache Arrow review') {
  const response = await post(page, app, 'create', {
    title,
    revision: '53.4.0',
    documents: [
      { name: 'lists.apache.org', text: '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2' },
    ],
  })
  await expect(response).toBeOK()
  return (await response.json()).record
}
async function isolatedPage(browser, app) {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  await page.route('**/*', app.localOnly)
  return page
}
function requests(page, app) {
  const result = []
  page.on('request', (request) => {
    if (request.url() === app.origin + '/api/work' && request.method() === 'POST')
      result.push({ ...request.postDataJSON(), visibleUrl: page.url() })
  })
  return result
}

test('owner can approve, update cohorts, copy and revoke invitations on a narrow keyboard layout', async ({
  page,
  app,
}) => {
  await page.setViewportSize({ width: 320, height: 760 })
  const calls = requests(page, app)
  await ownerScreen(page, app)
  await field(page, 'Google account email').fill(recipient)
  await field(page, 'Account cohort').fill('Offline team A')
  page.once('dialog', (dialog) => dialog.dismiss())
  await button(page, 'Approve account').press('Enter')
  expect(calls.filter((call) => call.action === 'approveAccount')).toHaveLength(0)
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, 'Approve account').press('Enter')
  const directory = section(page, 'Access directory')
  await expect(directory).toContainText(recipient)
  await expect(directory).toContainText('Offline team A')
  const recipientRow = directory.getByRole('listitem').filter({ hasText: recipient })
  await button(recipientRow, 'Edit approval').press('Enter')
  await expect(field(page, 'Google account email')).toBeFocused()
  await field(page, 'Account cohort').fill('Offline team B')
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, 'Approve account').click()
  await expect(recipientRow).toContainText('Offline team B')
  await field(page, 'Invitation email').fill('new@example.invalid')
  await field(page, 'Invitation cohort').fill('Offline team C')
  await field(page, 'Expires in hours').fill('24')
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value) => {
          window.copiedInvitation = value
        },
      },
    }),
  )
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, 'Create invitation').press('Enter')
  await button(page, 'Copy invitation').press('Enter')
  const copied = await page.evaluate(() => window.copiedInvitation)
  expect(copied).toMatch(new RegExp('^' + app.origin + '/#welcome/[A-Za-z0-9_-]+$'))
  await expect(page.locator('body')).not.toContainText(copied.split('/').at(-1))
  await expect(page.locator('a[href*="welcome/"]')).toHaveCount(0)
  await expect(section(page, 'Invitations')).toContainText('pending')
  page.once('dialog', (dialog) => dialog.accept())
  await button(section(page, 'Invitations'), 'Revoke invitation').click()
  await expect(section(page, 'Invitations')).toContainText('revoked')
  await expect(button(page, 'Copy invitation')).toHaveCount(0)
  page.once('dialog', (dialog) => dialog.accept())
  await button(recipientRow, 'Revoke access').click()
  await expect(recipientRow).toContainText('revoked')
  await expect(section(page, 'Access audit')).toContainText(recipient)
  await expect(
    button(directory.getByRole('listitem').filter({ hasText: owner }), 'Revoke access'),
  ).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
})

test('stale directory changes reload without silently repeating a mutation', async ({
  page,
  app,
  context,
}) => {
  await ownerScreen(page, app)
  const other = await context.newPage()
  try {
    await other.goto(app.origin + '/#owner')
    await expect(button(other, 'Approve account')).toBeEnabled()
    await field(other, 'Google account email').fill('other@example.invalid')
    other.once('dialog', (dialog) => dialog.accept())
    await button(other, 'Approve account').click()
    await expect(section(other, 'Access directory')).toContainText('other@example.invalid')
    const calls = requests(page, app)
    await field(page, 'Google account email').fill(recipient)
    page.once('dialog', (dialog) => dialog.accept())
    await button(page, 'Approve account').click()
    await expect(page.getByRole('alert')).toContainText('latest directory is loaded')
    await expect(field(page, 'Google account email')).toHaveValue(recipient)
    await expect(section(page, 'Access directory')).toContainText('other@example.invalid')
    await expect(section(page, 'Access directory')).not.toContainText(recipient)
    expect(calls.filter((call) => call.action === 'approveAccount')).toHaveLength(1)
    page.once('dialog', (dialog) => dialog.accept())
    await button(page, 'Approve account').click()
    await expect(section(page, 'Access directory')).toContainText(recipient)
    expect(calls.filter((call) => call.action === 'approveAccount')).toHaveLength(2)
  } finally {
    await other.close()
  }
})

test('a lost mutation response disables changes until the owner reloads the directory', async ({
  page,
  app,
}) => {
  await ownerScreen(page, app)
  await page.route('**/api/work', async (route) => {
    if (route.request().postDataJSON().action !== 'approveAccount') return route.continue()
    await route.fetch()
    return route.abort('connectionfailed')
  })
  await field(page, 'Google account email').fill(recipient)
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, 'Approve account').click()
  await expect(page.getByRole('alert')).toContainText('Connection interrupted')
  await expect(button(page, 'Approve account')).toBeDisabled()
  await expect(button(page, 'Create invitation')).toBeDisabled()
  await button(page, 'Reload directory').click()
  await expect(section(page, 'Access directory')).toContainText(recipient)
  await expect(button(page, 'Approve account')).toBeEnabled()
})

test('admission is explicit, scrubbed, account-bound and leads to real empty onboarding', async ({
  page,
  app,
  browser,
}) => {
  await ownerScreen(page, app)
  const link = await invitation(page, app, recipient, { cohort: 'Offline invited team' })
  const invited = await isolatedPage(browser, app)
  try {
    const calls = requests(invited, app)
    await invited.goto(link.url)
    await expect(invited).toHaveURL(app.origin + '/#welcome')
    await expect(invited.getByRole('heading', { name: 'You’re invited to SealByte' })).toBeVisible()
    expect(app.provider.exchanges).toBe(1)
    expect(calls.every((call) => ['list', 'invitationInfo'].includes(call.action))).toBe(true)
    await expect(invited.locator('body')).not.toContainText(recipient)
    await expect(invited.locator('body')).not.toContainText(link.url.split('/').at(-1))
    await invited.reload()
    await expect(button(invited, 'Continue with Google')).toBeVisible()
    app.provider.email = 'wrong@example.invalid'
    await button(invited.getByRole('main'), 'Continue with Google').click()
    await expect(invited.getByRole('alert')).toBeVisible()
    await expect(button(invited, 'My workspace')).toHaveCount(0)
    app.provider.email = recipient
    await button(invited.getByRole('main'), 'Continue with Google').press('Enter')
    await expect(invited).toHaveURL(app.origin + '/#onboarding')
    await expect(
      invited.getByRole('heading', { name: 'Get started with your first review' }),
    ).toBeVisible()
    await expect(invited.getByText('No retained reviews started by you yet')).toBeVisible()
    await expect(invited.getByRole('link', { name: 'Start your first review' })).toBeVisible()
    await expect(
      invited.getByRole('navigation').getByRole('link', { name: 'Owner', exact: true }),
    ).toHaveCount(0)
    const starts = calls.filter((call) => call.action === 'authStart')
    expect(starts).toHaveLength(2)
    expect(starts[0].invitation).toBe(link.url.split('/').at(-1))
    expect(starts[0].returnTo).toBe('onboarding')
    expect(starts[0].visibleUrl).toBe(app.origin + '/#welcome')
    expect(starts[1].resume).toBe(true)
    expect(starts[1]).not.toHaveProperty('invitation')
    for (const finish of calls.filter((call) => call.action === 'authFinish')) {
      expect(finish.visibleUrl).toBe(app.origin + '/')
      expect(finish).not.toHaveProperty('returnTo')
      expect(finish).not.toHaveProperty('invitation')
    }
    await invited.getByRole('link', { name: 'Start your first review' }).click()
    await expect(field(invited, 'Evidence notes')).toBeVisible()
    await invited.goto(link.url)
    await expect(invited.getByRole('alert')).toBeVisible()
    await expect(button(invited, 'Accept invitation')).toHaveCount(0)
  } finally {
    await invited.close()
  }
})

test('an already signed-in recipient accepts without a second Google exchange', async ({
  page,
  app,
  browser,
}) => {
  await ownerScreen(page, app)
  const link = await invitation(page, app, member, { returnTo: 'new' })
  const invited = await isolatedPage(browser, app)
  try {
    await signedIn(invited, app, member)
    const exchanges = app.provider.exchanges
    const calls = requests(invited, app)
    await invited.goto(link.url)
    await expect(button(invited, 'Accept invitation')).toBeVisible()
    await expect(button(invited, 'Continue with Google')).toHaveCount(0)
    await button(invited, 'Accept invitation').press('Enter')
    await expect(invited).toHaveURL(app.origin + '/#new')
    await expect(field(invited, 'Evidence notes')).toBeVisible()
    expect(app.provider.exchanges).toBe(exchanges)
    expect(calls.filter((call) => call.action === 'acceptInvitation')).toHaveLength(1)
    expect(calls.some((call) => call.action === 'authStart')).toBe(false)
  } finally {
    await invited.close()
  }
})

// A report link needs no sign-in, so only admission and peer links continue after Google.
for (const kind of ['admission', 'invite']) {
  test(`Google cancellation retries the original ${kind} continuation directly`, async ({
    page,
    app,
    browser,
  }) => {
    await ownerScreen(page, app)
    const link = kind === 'admission' ? await invitation(page, app, recipient) : null
    const privateHash = `${kind}/${randomUUID()}/${'t'.repeat(43)}`
    const invited = await isolatedPage(browser, app)
    try {
      const calls = requests(invited, app)
      app.provider.email = kind === 'admission' ? recipient : member
      app.provider.cancel = true
      await invited.goto(link?.url || app.origin + '/#' + privateHash)
      await button(invited.getByRole('main'), 'Continue with Google').click()
      await expect(invited.getByRole('alert')).toContainText('cancelled')
      await expect(invited).toHaveURL(app.origin + '/')
      await button(invited.getByRole('main'), 'Continue with Google').click()
      await expect(invited).toHaveURL(app.origin + '/#' + (kind === 'admission' ? 'onboarding' : kind))
      expect(calls.filter((call) => call.action === 'authStart').at(-1).resume).toBe(true)
      if (kind !== 'admission')
        expect(await invited.evaluate(() => history.state.privateRoute)).toBe(privateHash)
      else
        await expect(
          invited.getByRole('heading', { name: 'Get started with your first review' }),
        ).toBeVisible()
    } finally {
      await invited.close()
    }
  })
}

for (const type of ['review', 'invite', 'report']) {
  // A report link opens without sign-in; its admission destination is still tested below.
  ;(type === 'report' ? test.skip : test)(
    'Google continuation preserves the server-bound ' + type + ' destination',
    async ({ page, app }) => {
      const id = randomUUID()
      const token = 'offline-private-destination-token'.padEnd(43, 'x')
      const route = type + '/' + id + (type === 'review' ? '' : '/' + token)
      const calls = requests(page, app)
      await signedIn(page, app, member, route)
      await expect(page).toHaveURL(app.origin + '/#' + (type === 'review' ? route : type))
      const start = calls.find((call) => call.action === 'authStart')
      expect(start.returnTo).toBe(route)
      if (type !== 'review') {
        expect(await page.evaluate(() => history.state.privateRoute)).toBe(route)
        await expect(page.locator('body')).not.toContainText(token)
        expect(calls.filter((call) => call.action === 'authFinish')[0].visibleUrl).toBe(app.origin + '/')
      }
      if (type === 'invite') await expect(button(page, 'Join review')).toBeVisible()
      else await expect(page.getByRole('alert')).toBeVisible()
    },
  )

  test(
    'admission restores its private ' + type + ' destination from the server',
    async ({ page, app, browser }) => {
      await ownerScreen(page, app)
      const token = 'offline-admission-destination-token'.padEnd(43, 'x')
      const target = type + '/' + randomUUID() + (type === 'review' ? '' : '/' + token)
      await field(page, 'Invitation email').fill(recipient)
      await field(page, 'After acceptance').selectOption('private')
      await field(page, 'Review destination').fill(app.origin + '/#' + target)
      await expect(field(page, 'Review destination')).toHaveAttribute('type', 'password')
      await page.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }),
      )
      page.once('dialog', (dialog) => dialog.accept())
      await button(page, 'Create invitation').click()
      await button(page, 'Copy invitation').click()
      const link = await field(page, 'Copy invitation manually').inputValue()
      const directory = await (await post(page, app, 'accessList')).json()
      expect(JSON.stringify(directory)).not.toContain(token)
      expect(directory.invitations[0].destination).toBe(type)
      const invited = await isolatedPage(browser, app)
      try {
        const calls = requests(invited, app)
        app.provider.email = recipient
        await invited.goto(link)
        await expect(button(invited.getByRole('main'), 'Continue with Google')).toBeVisible()
        await expect(invited.locator('body')).not.toContainText(token)
        const publicInfo = await (
          await post(invited, app, 'invitationInfo', { token: link.split('/').at(-1) })
        ).json()
        expect(publicInfo.destination).toBe(type)
        expect(JSON.stringify(publicInfo)).not.toContain(token)
        await button(invited.getByRole('main'), 'Continue with Google').click()
        await expect(button(invited, 'My workspace')).toBeVisible()
        await expect(invited).toHaveURL(app.origin + '/#' + (type === 'review' ? target : type))
        const start = calls.find((call) => call.action === 'authStart')
        expect(start.returnTo).toBe('onboarding')
        expect(start.invitation).toBe(link.split('/').at(-1))
        if (type !== 'review')
          expect(await invited.evaluate(() => history.state.privateRoute)).toBe(target)
        if (type === 'invite') await expect(button(invited, 'Join review')).toBeVisible()
        else await expect(invited.getByRole('alert')).toBeVisible()
      } finally {
        await invited.close()
      }
    },
  )
}

test('invitation destination rejects external links before creating an invitation', async ({
  page,
  app,
}) => {
  await ownerScreen(page, app)
  const calls = requests(page, app)
  await field(page, 'Invitation email').fill(recipient)
  await field(page, 'After acceptance').selectOption('private')
  await field(page, 'Review destination').fill('https://outside.example.invalid/#review/' + randomUUID())
  await button(page, 'Create invitation').click()
  await expect(page.getByRole('alert')).toContainText('from this SealByte workspace')
  expect(calls.some((call) => call.action === 'createInvitation')).toBe(false)
})

test('members cannot open owner pages or request the directory through UI navigation', async ({
  page,
  app,
}) => {
  await signedIn(page, app, member)
  const calls = requests(page, app)
  for (const route of ['owner', 'pilot']) {
    await page.goto(app.origin + '/#' + route)
    await expect(page.getByRole('heading', { name: 'Owner access required' })).toBeVisible()
  }
  expect(calls.every((call) => call.action === 'list')).toBe(true)
  const response = await post(page, app, 'accessList')
  expect(response.status()).toBe(403)
})

test('malformed private links are scrubbed before any validation error is rendered', async ({
  page,
  app,
}) => {
  for (const type of ['welcome', 'invite', 'report']) {
    await page.goto(app.origin + '/#' + type + '/private-token/malformed/extra')
    await expect(page).toHaveURL(app.origin + '/#' + type)
    await expect(page.locator('body')).not.toContainText('private-token')
    await page.reload()
    await expect(page).toHaveURL(app.origin + '/#' + type)
    await expect(page.locator('body')).not.toContainText('private-token')
  }
})

test('revocation closes an active member session and reapproval requires a fresh sign-in', async ({
  page,
  app,
  browser,
}) => {
  await ownerScreen(page, app)
  const invited = await isolatedPage(browser, app)
  try {
    await signedIn(invited, app, member)
    await queueReview(invited, app, 'Private retained member fixture')
    await button(page, 'Reload directory').click()
    const row = section(page, 'Access directory').getByRole('listitem').filter({ hasText: member })
    page.once('dialog', (dialog) => dialog.accept())
    await button(row, 'Revoke access').click()
    await expect(row).toContainText('revoked')
    await invited.reload()
    await expect(invited.getByRole('heading', { name: 'Sign in to SealByte' })).toBeVisible()
    await expect(invited.locator('body')).not.toContainText('Private retained member fixture')
    await button(row, 'Edit approval').click()
    page.once('dialog', (dialog) => dialog.accept())
    await button(page, 'Approve account').click()
    await expect(row).toContainText('approved')
    await invited.reload()
    await expect(invited.getByRole('heading', { name: 'Sign in to SealByte' })).toBeVisible()
    await button(invited.getByRole('main'), 'Continue with Google').click()
    await expect(invited.locator('.archive-row')).toHaveText([/Private retained member fixture/])
  } finally {
    await invited.close()
  }
})

test('invited Team A completes its first Google-only review, exports and appears in owner aggregates', async ({
  page,
  app,
  browser,
}, info) => {
  test.setTimeout(60000)
  await ownerScreen(page, app)
  await field(page, 'Invitation email').fill(recipient)
  await field(page, 'Invitation cohort').fill('Team A')
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value) => {
          window.copiedInvitation = value
        },
      },
    }),
  )
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, 'Create invitation').click()
  await button(page, 'Copy invitation').click()
  const admission = await page.evaluate(() => window.copiedInvitation)
  const lead = await isolatedPage(browser, app)
  const peer = await isolatedPage(browser, app)
  const reader = await isolatedPage(browser, app)
  // Public Apache Arrow release vote, also used by public-journey.spec.js.
  const subject = '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2'
  const vote = 'With  6 +1 votes (4 binding) the release is approved'
  const title = 'Offline Team A first review'
  try {
    await signedIn(lead, app, recipient, admission.split('#')[1])
    await expect(lead).toHaveURL(app.origin + '/#onboarding')
    await lead.getByRole('link', { name: 'Start your first review' }).click()
    await field(lead, 'Evidence notes').fill(subject + '\n' + vote)
    await field(lead, 'Review title').fill(title)
    await expect(field(lead, 'Revision')).toHaveValue('53.4.0')
    await lead.getByRole('radio', { name: /Light/ }).check()
    await button(lead, 'Run AI review').click()
    await expect(button(lead, 'Accept')).toHaveCount(3, { timeout: 20000 })
    await expect(lead.locator('#finding-approval blockquote p')).toHaveText(vote)
    for (const topic of ['revision', 'validation', 'approval']) {
      const finding = lead.locator('#finding-' + topic)
      await button(finding, 'Accept').click()
      await expect(button(finding, 'Change decision')).toBeVisible()
    }
    await field(lead, 'Lead reviewer').fill('Offline lead')
    await button(lead, 'Send for peer review').click()
    const peerLink = await field(lead, 'Peer invitation link').inputValue()
    await signedIn(peer, app, member, peerLink.split('#')[1])
    await expect(peer).toHaveURL(app.origin + '/#invite')
    await button(peer, 'Join review').click()
    await field(peer, 'Peer reviewer').fill('Offline peer')
    await button(peer, 'Sign report').click()
    await expect(button(peer, 'Download JSON')).toBeVisible()
    await lead.reload()
    await expect(button(lead, 'Download JSON')).toBeVisible()
    for (const format of ['JSON', 'PDF']) {
      const ready = lead.waitForEvent('download')
      await button(lead, 'Download ' + format).click()
      const download = await ready
      const path = info.outputPath('team-a-report.' + format.toLowerCase())
      await download.saveAs(path)
      const bytes = await readFile(path)
      if (format === 'PDF') expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
      else {
        const edition = JSON.parse(bytes.toString())
        expect(edition.report.title).toBe(title)
        expect(edition.report.leadName).toBe('Offline lead')
        expect(edition.report.peerName).toBe('Offline peer')
        expect((await (await post(lead, app, 'verify', edition)).json()).valid).toBe(true)
      }
    }
    await button(lead, 'Create report link').click()
    const reportLink = await field(lead, 'Read-only report link').inputValue()
    const readerInvitation = await invitation(page, app, 'reader@example.invalid', {
      returnTo: reportLink.split('#')[1],
    })
    await signedIn(reader, app, 'reader@example.invalid', readerInvitation.url.split('#')[1])
    await expect(reader).toHaveURL(app.origin + '/#report')
    await expect(button(reader, 'Download PDF')).toBeVisible()
    await expect(reader.locator('body')).not.toContainText(reportLink.split('/').at(-1))
    await lead.goto(app.origin + '/#onboarding')
    await expect(lead.getByText('1 signed report available · downloads are not tracked')).toBeVisible()
    await page.getByRole('link', { name: 'Pilot aggregates', exact: true }).click()
    const team = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: 'Team A', exact: true }) })
    await expect(team).toBeVisible()
    await expect(
      team
        .locator('.pilot-metrics > div')
        .filter({ has: page.getByText('Signed', { exact: true }) })
        .locator('dd'),
    ).toHaveText('1')
    await expect(page.getByRole('main')).not.toContainText(title)
    await expect(page.getByRole('main')).not.toContainText(subject)
    await expect(page.getByRole('main')).not.toContainText(vote)
    await expect(page.getByRole('main')).not.toContainText(recipient)
    const summary = await (await post(page, app, 'pilotSummary')).json()
    expect(summary.totals.reviews).toBe(1)
    expect(summary.totals.signed).toBe(1)
    expect(summary.totals.costUsd).toBeNull()
    expect(summary.totals.meanAnalysisMs).toBeGreaterThanOrEqual(0)
    expect(summary.cohorts.find((cohort) => cohort.name === 'Team A')).toMatchObject({
      reviews: 1,
      signed: 1,
    })
  } finally {
    await Promise.all([lead.close(), peer.close(), reader.close()])
  }
})

test('onboarding uses actual retained review state and keeps an unfinished draft', async ({
  page,
  app,
}) => {
  await signedIn(page, app, member)
  const record = await queueReview(page, app)
  await page.goto(app.origin + '/#new')
  await field(page, 'Evidence notes').fill('Unfinished evidence retained in the private account draft.')
  await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
  await page.goto(app.origin + '/#onboarding')
  await expect(page.getByText('1 retained review started by you')).toBeVisible()
  await expect(section(page, 'Continue your review')).toContainText('Queued')
  await expect(
    section(page, 'Continue your review').getByRole('link', { name: 'Open review' }),
  ).toHaveAttribute('href', '#review/' + record.id)
  await expect(page.getByText('0 signed reports available · downloads are not tracked')).toBeVisible()
  await page.getByRole('link', { name: 'Start a new review' }).click()
  await expect(field(page, 'Evidence notes')).toHaveValue(
    'Unfinished evidence retained in the private account draft.',
  )
})

test('pilot exports bounded aggregates without evidence, account emails or fabricated cost', async ({
  page,
  app,
  browser,
}, info) => {
  await ownerScreen(page, app)
  const link = await invitation(page, app, recipient, { cohort: '=OFFLINE_TEAM()' })
  const invited = await isolatedPage(browser, app)
  try {
    await signedIn(invited, app, recipient, link.url.split('#')[1])
    await queueReview(invited, app, 'Private offline fixture title')
    await page.getByRole('link', { name: 'Pilot aggregates', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Pilot aggregates' })).toBeVisible()
    await expect(section(page, 'All retained reviews').getByText('1', { exact: true })).toHaveCount(1)
    await expect(section(page, 'Coverage and privacy')).toContainText(
      'Model billing is unavailable per review',
    )
    await expect(page.getByRole('main')).not.toContainText('Private offline fixture title')
    await expect(page.getByRole('main')).not.toContainText(recipient)
    const ready = page.waitForEvent('download')
    await button(page, 'Export aggregate CSV').press('Enter')
    const download = await ready
    const path = info.outputPath('pilot.csv')
    await download.saveAs(path)
    const csv = await readFile(path, 'utf8')
    expect(csv).toContain('"\'=OFFLINE_TEAM()"')
    expect(csv).toContain('"costUsd"')
    expect(csv).toContain('"coverageIncomplete"')
    expect(csv).toContain('Per-review billing unavailable')
    expect(csv).not.toContain(recipient)
    expect(csv).not.toContain('Private offline fixture title')
    expect(csv).not.toContain(link.url)
    expect(csv).not.toContain('lists.apache.org')
    await page.setViewportSize({ width: 320, height: 760 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.route('**/api/work', async (route) => {
      if (route.request().postDataJSON().action !== 'pilotSummary') return route.continue()
      const response = await route.fetch()
      const summary = await response.json()
      return route.fulfill({
        response,
        json: { ...summary, coverage: { ...summary.coverage, incomplete: true } },
      })
    })
    await button(page, 'Refresh totals').click()
    await expect(section(page, 'Coverage and privacy')).toContainText('Partial coverage')
  } finally {
    await invited.close()
  }
})
