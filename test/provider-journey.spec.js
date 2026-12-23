import { test as base, expect } from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import { launch } from '../scripts/serve.js'

// Controlled, offline journeys. The app uses its real Supabase SDK against a
// loopback provider. No Google account, mailbox or hosted project is involved.
const email = 'member@example.invalid'
const google = 'Continue with Google'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const notes = (page) => page.getByLabel('Evidence notes', { exact: true })
const navigate = (page, name) => page.getByRole('navigation').getByRole('link', { name }).click()

function localProvider(origin) {
  const user = { id: randomUUID(), email, email_confirmed_at: new Date().toISOString() }
  user.app_metadata = { provider: 'email', providers: ['email', 'google'] }
  user.identities = [{ provider: 'google', identity_data: { email, email_verified: true } }]
  const codes = new Map()
  const state = { codes, exchanges: 0, logouts: [], deny: false, hold: false }
  const server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, origin)
    const query = Object.fromEntries(searchParams)
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (pathname === '/auth/v1/authorize' && req.method === 'GET') {
      const callback = origin + '/auth/callback'
      if (
        query.redirect_to !== callback ||
        query.provider !== 'google' ||
        query.code_challenge_method !== 's256' ||
        !query.code_challenge
      )
        return reply(400, { message: 'Unexpected sign-in request' })
      if (state.deny) {
        res.writeHead(302, { Location: callback + '?error=access_denied#error=access_denied' })
        return res.end()
      }
      const code = randomUUID()
      codes.set(code, query.code_challenge)
      const link = callback + '?code=' + code
      state.link = link
      if (state.hold) {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        return res.end('<a href="' + link + '">Return to SealByte</a>')
      }
      res.writeHead(302, { Location: link })
      return res.end()
    }
    if (pathname === '/auth/v1/token' && query.grant_type === 'pkce' && req.method === 'POST') {
      state.exchanges++
      const { auth_code, code_verifier } = await json(req)
      const challenge = codes.get(auth_code)
      codes.delete(auth_code)
      if (
        !challenge ||
        createHash('sha256')
          .update(code_verifier || '')
          .digest('base64url') !== challenge
      )
        return reply(400, { message: 'Expired or invalid code' })
      return reply(200, {
        user,
        provider_token: 'offline-google-token',
        access_token: 'offline-access',
        refresh_token: 'offline-refresh',
        expires_in: 3600,
      })
    }
    if (pathname === '/auth/v1/logout' && req.method === 'POST') {
      state.logouts.push(query.scope)
      return reply(200, {})
    }
    reply(404, { message: 'Unexpected provider request' })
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
    const app = await launch({ PORT: '0', SEALBYTE_DIR: dir, SEALBYTE_ALLOWED_EMAILS: email })
    const { server, state } = localProvider(app.origin)
    try {
      await new Promise((resolve, reject) =>
        server.once('error', reject).listen(0, '127.0.0.1', resolve),
      )
      // Use separate hosts so the browser doesn't send workspace cookies to the provider.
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
test.use({ headless: true, actionTimeout: 6000, navigationTimeout: 8000, serviceWorkers: 'block' })

// Public Apache Arrow release from public-records.test.js. Queue the review
// through the local API so these tests need neither inference nor a model build.
const subject = '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2'
async function queueReview(page, origin, title) {
  const post = (data) => page.request.post(origin + '/api/work', { headers: { origin }, data })
  const { workspace } = await (await post({ action: 'list', history: false })).json()
  const result = await post({
    action: 'create',
    workspace,
    title,
    revision: '53.4.0',
    documents: [{ name: 'lists.apache.org', text: subject }],
  })
  await expect(result).toBeOK()
}

function workRequests(page, origin) {
  const requests = []
  page.on('request', (request) => {
    if (request.url() !== origin + '/api/work' || request.method() !== 'POST') return
    requests.push({ ...request.postDataJSON(), url: page.url() })
  })
  return requests
}

async function noLegacyAccess(page) {
  await expect(
    page.getByRole('button', {
      name: /^(Sign in with email|Email me a link|Private session|Save workspace|Use a recovery key|Replace recovery key)$/,
    }),
  ).toHaveCount(0)
  await expect(page.getByLabel('Email address', { exact: true })).toHaveCount(0)
  await expect(page.getByText(/This browser profile holds your access key/)).toHaveCount(0)
  await expect(page.getByText(/Your private reviews stay in this browser/)).toHaveCount(0)
}

async function gated(page) {
  await expect(page.getByRole('heading', { name: 'Sign in to SealByte', exact: true })).toBeVisible()
  await expect(notes(page)).toHaveCount(0)
  await expect(page.locator('.archive-row')).toHaveCount(0)
  await noLegacyAccess(page)
}

async function signIn(page, app) {
  await button(page, 'Sign in').click()
  await expect(button(page.getByRole('dialog'), 'Sign in with email')).toHaveCount(0)
  await button(page.getByRole('dialog'), google).click()
  await expect(page).toHaveURL(app.origin + '/#history')
  await expect(page.getByRole('heading', { name: 'Review history' })).toBeVisible()
  await button(page, 'My workspace').click()
  await expect(page.getByRole('dialog')).toContainText(email)
  await button(page, 'Close dialog').click()
}

test.describe('controlled local Google provider', () => {
  test('approved Google account restores its history and draft after sign-out', async ({
    app,
    page,
  }) => {
    const requests = workRequests(page, app.origin)
    await page.goto(app.origin)
    await gated(page)
    await signIn(page, app)
    await expect(page.getByText('No reviews in this session')).toBeVisible()
    await queueReview(page, app.origin, 'Arrow account review')
    const landing = 'https://website.example.invalid/'
    await page.route(landing, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<a href="' + app.origin + '/#history">Open workspace</a>' }),
    )
    await page.goto(landing)
    await page.getByRole('link', { name: 'Open workspace' }).click()
    await expect(page.getByRole('heading', { name: 'Review history' })).toBeVisible()
    await expect(page.locator('.archive-row')).toHaveText([/Arrow account review/])
    expect(app.provider.exchanges).toBe(1)
    await navigate(page, 'New review')
    await notes(page).fill(subject)
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
    await navigate(page, 'Review history')
    await expect(page.locator('.archive-row')).toHaveText([/Arrow account review/])
    await navigate(page, 'New review')
    await expect(notes(page)).toHaveValue(subject)
    await page.reload()
    await expect(notes(page)).toHaveValue(subject)
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
    await button(page, 'My workspace').click()
    await noLegacyAccess(page)
    await button(page, 'Sign out').click()
    await gated(page)
    await navigate(page, 'Review history')
    await gated(page)
    await signIn(page, app)
    await expect(page.locator('.archive-row')).toHaveText([/Arrow account review/])
    await navigate(page, 'New review')
    await expect(notes(page)).toHaveValue(subject)
    // Codes are consumed only after the callback address has been scrubbed.
    expect(
      requests.filter((r) => r.action === 'authFinish').map(({ method, url }) => ({ method, url })),
    ).toEqual([
      { method: 'google', url: app.origin + '/' },
      { method: 'google', url: app.origin + '/' },
    ])
    expect(app.provider.exchanges).toBe(2)
    expect(app.provider.logouts).toEqual(['local', 'local'])
  })

  test('unapproved Google account stays gated and can retry after approval', async ({ app, page }) => {
    app.config.access.emails = new Set(['another@example.invalid'])
    const requests = workRequests(page, app.origin)
    await page.goto(app.origin)
    await button(page.getByRole('main'), google).click()
    await expect(page.getByRole('alert')).toContainText('Google account is not approved')
    await expect(page).toHaveURL(app.origin + '/')
    await gated(page)
    expect(app.provider.exchanges).toBe(1)
    expect(app.provider.logouts).toEqual(['local'])
    expect(requests.every((r) => ['list', 'authStart', 'authFinish'].includes(r.action))).toBe(true)
    await button(page, 'Retry').click()
    await gated(page)
    await expect(page.getByRole('alert')).toHaveCount(0)
    app.config.access.emails.add(email)
    await button(page.getByRole('main'), google).click()
    await expect(button(page, 'My workspace')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Review history' })).toBeVisible()
    expect(app.provider.exchanges).toBe(2)
  })

  test('Google cancellation clears the callback and keeps retry behind the gate', async ({
    app,
    page,
  }) => {
    app.provider.deny = true
    await page.goto(app.origin)
    await button(page.getByRole('main'), google).click()
    await expect(page.getByRole('alert')).toContainText('Google sign-in was cancelled')
    await expect(page).toHaveURL(app.origin + '/')
    expect(app.provider.exchanges).toBe(0)
    await button(page, 'Retry').click()
    await gated(page)
    app.provider.deny = false
    await signIn(page, app)
  })

  test('expired Google code is rejected once and cannot be exchanged twice', async ({ page, app }) => {
    app.provider.hold = true
    await page.goto(app.origin)
    await button(page.getByRole('main'), google).click()
    await expect(page.getByRole('link', { name: 'Return to SealByte' })).toBeVisible()
    const link = app.provider.link
    app.provider.codes.clear()
    await page.getByRole('link', { name: 'Return to SealByte' }).click()
    await expect(page.getByRole('alert')).toContainText('Sign-in expired')
    await expect(page).toHaveURL(app.origin + '/')
    await gated(page)
    await page.goto(link)
    await expect(page.getByRole('alert')).toContainText('Start sign-in again with Google')
    expect(app.provider.exchanges).toBe(1)
    await page.reload()
    await gated(page)
  })

  test('Google callbacks and sign-out are browser-specific while account history follows sign-in', async ({
    page,
    app,
    browser,
  }) => {
    app.provider.hold = true
    await page.goto(app.origin)
    await button(page.getByRole('main'), google).click()
    await expect(page.getByRole('link', { name: 'Return to SealByte' })).toBeVisible()
    const link = app.provider.link
    const other = await browser.newPage({ serviceWorkers: 'block' })
    try {
      await other.route('**/*', app.localOnly)
      await other.goto(link)
      await expect(other.getByRole('alert')).toContainText('Start sign-in again with Google')
      await expect(other).toHaveURL(app.origin + '/')
      await gated(other)
      expect(app.provider.exchanges).toBe(0)
      await page.getByRole('link', { name: 'Return to SealByte' }).click()
      await expect(button(page, 'My workspace')).toBeVisible()
      await queueReview(page, app.origin, 'Arrow account review')
      await other.reload()
      await gated(other)
      app.provider.hold = false
      await signIn(other, app)
      await expect(other.locator('.archive-row')).toHaveText([/Arrow account review/])
      await button(other, 'My workspace').click()
      await button(other, 'Sign out').click()
      await gated(other)
      await page.reload()
      await expect(button(page, 'My workspace')).toBeVisible()
      await expect(page.locator('.archive-row')).toHaveText([/Arrow account review/])
      expect(app.provider.exchanges).toBe(2)
      expect(app.provider.logouts).toEqual(['local', 'local'])
    } finally {
      await other.close()
    }
  })

  for (const suffix of [
    '?code=old-email-code#access_token=legacy-token',
    '?error=access_denied&error_description=internal-details#error=access_denied',
    '#access_token=legacy-token&refresh_token=legacy-refresh',
  ]) {
    test(
      'legacy email callback is scrubbed without an exchange: ' + suffix.split('=')[0],
      async ({ page, app }) => {
        const requests = workRequests(page, app.origin)
        await page.goto(app.origin + '/auth/confirm' + suffix)
        await expect(page.getByRole('alert')).toContainText(
          'Email sign-in is no longer available. Continue with an approved Google account.',
        )
        await expect(page).toHaveURL(app.origin + '/')
        await expect(
          page.getByText(/internal-details|legacy-token|legacy-refresh|old-email-code/),
        ).toHaveCount(0)
        await gated(page)
        expect(requests.map((r) => r.action)).toEqual(['list'])
        expect(app.provider.exchanges).toBe(0)
        await button(page, 'Retry').click()
        await gated(page)
        await expect(page.getByRole('alert')).toHaveCount(0)
      },
    )
  }

  test('private routes are gated before loading history, drafts or invitations', async ({
    app,
    page,
  }) => {
    const requests = workRequests(page, app.origin)
    for (const route of ['new', 'history', 'review/id', 'reassess/id', 'invite/id/token']) {
      await page.goto(app.origin + '/#' + route)
      await gated(page)
      await expect(button(page, 'Join review')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Review history' })).toHaveCount(0)
    }
    expect(requests.map((r) => r.action)).toEqual(Array(5).fill('list'))
    // A shared report link is its own access: no sign-in gate, and a bad link reveals nothing.
    await page.goto(app.origin + '/#report/' + crypto.randomUUID() + '/' + 'x'.repeat(43))
    await expect(page.getByRole('alert')).toContainText(/unavailable or expired/)
    await expect(page.getByRole('heading', { name: 'Sign in to SealByte', exact: true })).toHaveCount(0)
    await button(page, 'Sign in').click()
    await expect(page.getByRole('dialog')).toContainText('Only approved Google accounts')
    await noLegacyAccess(page)
  })

  test('verification and plans remain publicly usable on mobile', async ({ page, app }) => {
    await page.setViewportSize({ width: 320, height: 760 })
    const requests = workRequests(page, app.origin)
    await page.goto(app.origin)
    await gated(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await navigate(page, 'Plans')
    await expect(page.getByRole('heading', { name: 'Plans & pricing' })).toBeVisible()
    await navigate(page, 'Verify report')
    await expect(page.getByRole('heading', { name: 'Verify report' })).toBeVisible()
    await page.getByLabel('Signed report file').setInputFiles({
      name: 'invalid-report.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ report: {}, signed: {} })),
    })
    await button(page, 'Verify report').click()
    await expect(page.getByRole('alert')).toContainText('Signature invalid')
    expect(requests.some((r) => r.action === 'verify')).toBe(true)
    expect(requests.every((r) => ['list', 'verify'].includes(r.action))).toBe(true)
    await navigate(page, 'New review')
    await gated(page)
    await signIn(page, app)
    await button(page, 'My workspace').click()
    await noLegacyAccess(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await button(page, 'Sign out').click()
    await gated(page)
  })

  test('missing Google configuration shows an unavailable gate without guest or key fallback', async ({
    app,
    page,
  }) => {
    app.config.auth = undefined
    await page.goto(app.origin)
    await gated(page)
    await expect(button(page.getByRole('main'), google)).toBeDisabled()
    await expect(page.getByRole('status')).toContainText('Google sign-in is currently unavailable')
    await button(page, 'Sign in').click()
    await expect(button(page.getByRole('dialog'), google)).toBeDisabled()
    await noLegacyAccess(page)
    expect(app.provider.exchanges).toBe(0)
  })

  test('list connection failure offers retry without exposing an intake form', async ({ app, page }) => {
    let fail = true
    await page.route('**/api/work', (route) => {
      if (fail && route.request().postDataJSON()?.action === 'list') {
        fail = false
        return route.abort()
      }
      return route.continue()
    })
    await page.goto(app.origin)
    await expect(page.getByRole('alert')).toContainText('Connection interrupted')
    await expect(notes(page)).toHaveCount(0)
    await expect(button(page, 'Workspace')).toBeDisabled()
    await button(page, 'Retry').click()
    await gated(page)
    await signIn(page, app)
  })

  test('a failed Google start can be retried from the gate', async ({ app, page }) => {
    let fail = true
    await page.route('**/api/work', (route) => {
      if (fail && route.request().postDataJSON()?.action === 'authStart') {
        fail = false
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Google sign-in is unavailable.' }),
        })
      }
      return route.continue()
    })
    await page.goto(app.origin)
    await button(page.getByRole('main'), google).click()
    await expect(page.getByRole('alert')).toContainText('Google sign-in is unavailable')
    await gated(page)
    expect(app.provider.exchanges).toBe(0)
    await button(page.getByRole('main'), google).click()
    await expect(button(page, 'My workspace')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Review history' })).toBeVisible()
  })

  test('revoked Google approval hides the account history and draft on reload', async ({
    app,
    page,
  }) => {
    await page.goto(app.origin)
    await signIn(page, app)
    await queueReview(page, app.origin, 'Arrow account review')
    await navigate(page, 'New review')
    await notes(page).fill(subject)
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
    app.config.access.emails.clear()
    await page.reload()
    await gated(page)
    await navigate(page, 'Review history')
    await gated(page)
    await expect(button(page, 'My workspace')).toHaveCount(0)
    await expect(page.getByText(/Arrow account review|Saved draft restored|Draft saved/)).toHaveCount(0)
  })

  test('unrestricted local Google sign-in keeps guest and account work separate', async ({
    app,
    page,
  }) => {
    app.config.access = { required: false, emails: new Set() }
    await queueReview(page, app.origin, 'Arrow guest review')
    await page.goto(app.origin + '/#history')
    const rows = page.locator('.archive-row')
    await expect(rows).toHaveText([/Arrow guest review/])
    await signIn(page, app)
    await expect(page.getByText('No reviews in this session')).toBeVisible()
    await queueReview(page, app.origin, 'Arrow account review')
    await navigate(page, 'New review')
    await notes(page).fill(subject)
    await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
    await button(page, 'My workspace').click()
    await button(page, 'Sign out').click()
    await expect(notes(page)).toHaveValue('')
    await navigate(page, 'Review history')
    await expect(rows).toHaveText([/Arrow guest review/])
    await signIn(page, app)
    await expect(rows).toHaveText([/Arrow account review/])
    await navigate(page, 'New review')
    await expect(notes(page)).toHaveValue(subject)
  })

  test('unrestricted local recovery remains usable and is hidden when access is restricted', async ({
    app,
    page,
  }) => {
    app.config.access = { required: false, emails: new Set() }
    app.config.auth = undefined
    await page.goto(app.origin)
    await notes(page).fill(subject)
    await button(page, 'Private session').click()
    await expect(button(page, 'Sign in with email')).toHaveCount(0)
    await expect(button(page, google)).toHaveCount(0)
    await button(page, 'Save workspace').click()
    const key = await page.getByLabel('Recovery key', { exact: true }).inputValue()
    await button(page, 'I saved my key').click()
    await expect(notes(page)).toHaveValue(subject)
    await button(page, 'My workspace').click()
    await expect(button(page, 'Replace recovery key')).toBeVisible()
    await button(page, 'Sign out').click()
    await expect(notes(page)).toHaveValue('')
    await button(page, 'Private session').click()
    await button(page, 'Use a recovery key').click()
    await page.getByLabel('Recovery key', { exact: true }).fill(key)
    await button(page, 'Open workspace').click()
    await expect(button(page, 'My workspace')).toBeVisible()
    await navigate(page, 'New review')
    await expect(notes(page)).toHaveValue(subject)
    app.config.access = { required: true, emails: new Set([email]) }
    await page.reload()
    await gated(page)
    await expect(button(page.getByRole('main'), google)).toBeDisabled()
  })
})
