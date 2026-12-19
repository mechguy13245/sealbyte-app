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
const mail = 'Sign in with email'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const notes = (page) => page.getByLabel('Evidence notes', { exact: true })
const navigate = (page, name) => page.getByRole('navigation').getByRole('link', { name }).click()

function localProvider(origin) {
  const user = { id: randomUUID(), email, email_confirmed_at: new Date().toISOString() }
  const codes = new Map()
  const state = { codes, exchanges: 0, logouts: [], deny: false }
  const server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, origin)
    const query = Object.fromEntries(searchParams)
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    const oauth = pathname === '/auth/v1/authorize' && req.method === 'GET'
    if (oauth || (pathname === '/auth/v1/otp' && req.method === 'POST')) {
      const input = oauth ? query : await json(req)
      const callback = origin + (oauth ? '/auth/callback' : '/auth/confirm')
      if (
        query.redirect_to !== callback ||
        (oauth ? input.provider !== 'google' : input.email !== email || !input.create_user) ||
        input.code_challenge_method !== 's256' ||
        !input.code_challenge
      )
        return reply(400, { message: 'Unexpected sign-in request' })
      if (!oauth && state.throttled) return reply(429, { message: 'Too many emails' })
      if (oauth && state.deny) {
        res.writeHead(302, { Location: callback + '?error=access_denied#error=access_denied' })
        return res.end()
      }
      const code = randomUUID()
      codes.set(code, input.code_challenge)
      const link = callback + '?code=' + code
      if (oauth) {
        res.writeHead(302, { Location: link })
        return res.end()
      }
      state.link = link
      return reply(200, {})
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
    const app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
    const { server, state } = localProvider(app.origin)
    try {
      await new Promise((resolve, reject) =>
        server.once('error', reject).listen(0, '127.0.0.1', resolve),
      )
      // Use separate hosts so the browser doesn't send workspace cookies to the provider.
      const url = 'http://localhost:' + server.address().port
      app.config.auth = { url, key: 'offline-only', enabled: ['google', 'email'] }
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
test.use({ actionTimeout: 6000, navigationTimeout: 8000, serviceWorkers: 'block' })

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

async function requestLink(page, provider) {
  await button(page, mail).click()
  await page.getByLabel('Email address').fill(email)
  await button(page, 'Email me a link').click()
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('Check your inbox')
  return provider.link
}

async function signIn(page, app, method) {
  await button(page, 'Sign in').click()
  if (method === 'google') await button(page, google).click()
  else await page.goto(await requestLink(page, app.provider))
  await expect(page).toHaveURL(app.origin + '/#history')
  await expect(page.getByRole('heading', { name: 'Review history' })).toBeVisible()
  await button(page, 'My workspace').click()
  await expect(page.getByRole('dialog')).toContainText(email)
  await button(page, 'Close dialog').click()
}

test.describe('controlled local provider', () => {
  for (const method of ['google', 'email']) {
    test(
      method + ' PKCE separates guest reviews and restores account history and draft on return',
      async ({ app, page }) => {
        const callbacks = []
        page.on('request', (request) => {
          if (request.url() !== app.origin + '/api/work' || request.method() !== 'POST') return
          const data = request.postDataJSON()
          if (data.action === 'authFinish') callbacks.push({ method: data.method, url: page.url() })
        })
        await queueReview(page, app.origin, 'Arrow guest review')
        await page.goto(app.origin + '/#history')
        const rows = page.locator('.archive-row')
        await expect(rows).toHaveText([/Arrow guest review/])

        await signIn(page, app, method)
        await expect(page.getByText('No reviews in this session')).toBeVisible()
        await queueReview(page, app.origin, 'Arrow account review')
        await navigate(page, 'New review')
        await notes(page).fill(subject)
        await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
        await page.reload()
        await expect(notes(page)).toHaveValue(subject)
        await expect(button(page, 'My workspace')).toBeVisible()
        expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])

        await button(page, 'My workspace').click()
        await button(page, 'Sign out').click()
        await expect(button(page, 'Sign in')).toBeVisible()
        await expect(notes(page)).toHaveValue('')
        await navigate(page, 'Review history')
        await page.reload()
        await expect(rows).toHaveText([/Arrow guest review/])
        await signIn(page, app, method)
        await expect(rows).toHaveText([/Arrow account review/])
        await navigate(page, 'New review')
        await expect(notes(page)).toHaveValue(subject)
        // Both callbacks must scrub the address before posting the code.
        expect(callbacks).toEqual([
          { method, url: app.origin + '/' },
          { method, url: app.origin + '/' },
        ])
        expect(app.provider.exchanges).toBe(2)
        expect(app.provider.logouts).toEqual(['local', 'local'])
      },
    )
  }

  test('Google denial clears the callback and leaves the guest able to retry', async ({ app, page }) => {
    app.provider.deny = true
    await page.goto(app.origin)
    await button(page, 'Sign in').click()
    await button(page, google).click()
    await expect(page.getByRole('alert')).toContainText('Google sign-in was cancelled')
    await expect(page).toHaveURL(app.origin + '/')
    expect(app.provider.exchanges).toBe(0)
    await button(page, 'Retry').click()
    await expect(notes(page)).toBeVisible()
    app.provider.deny = false
    await signIn(page, app, 'google')
  })

  test('expired email code is rejected and cannot be exchanged twice', async ({ page, app }) => {
    await page.goto(app.origin)
    await button(page, 'Sign in').click()
    const link = await requestLink(page, app.provider)
    app.provider.codes.clear()
    await page.goto(link)
    await expect(page.getByRole('alert')).toContainText('Sign-in expired')
    await expect(page).toHaveURL(app.origin + '/')
    await page.goto(link)
    await expect(page.getByRole('alert')).toContainText('Start sign-in again')
    expect(app.provider.exchanges).toBe(1)
    await page.reload()
    await expect(notes(page)).toBeVisible()
    await expect(button(page, 'Sign in')).toBeVisible()
  })

  test('email links and sign-out are browser-specific, saved history follows the account', async ({
    page,
    app,
    browser,
  }) => {
    await page.goto(app.origin)
    await button(page, 'Sign in').click()
    const link = await requestLink(page, app.provider)
    const other = await browser.newPage()
    try {
      await other.route('**/*', app.localOnly)
      await other.goto(link)
      await expect(other.getByRole('alert')).toContainText('Start sign-in again')
      await expect(other).toHaveURL(app.origin + '/')
      expect(app.provider.exchanges).toBe(0)
      await page.goto(link)
      await expect(button(page, 'My workspace')).toBeVisible()
      await queueReview(page, app.origin, 'Arrow account review')
      await other.reload()
      await expect(notes(other)).toBeVisible()
      await expect(button(other, 'Sign in')).toBeVisible()
      await signIn(other, app, 'email')
      await expect(other.locator('.archive-row')).toHaveText([/Arrow account review/])
      await button(other, 'My workspace').click()
      await button(other, 'Sign out').click()
      await expect(notes(other)).toHaveValue('')
      await expect(button(other, 'Sign in')).toBeVisible()
      await page.reload()
      await expect(button(page, 'My workspace')).toBeVisible()
      await expect(page.locator('.archive-row')).toHaveText([/Arrow account review/])
    } finally {
      await other.close()
    }
  })

  test('both methods open the same confirmed account on mobile', async ({ page, app }) => {
    await page.setViewportSize({ width: 320, height: 760 })
    await page.goto(app.origin)
    await signIn(page, app, 'google')
    await queueReview(page, app.origin, 'Arrow signed-in workspace')
    await button(page, 'My workspace').click()
    await button(page, 'Sign out').click()
    await expect(notes(page)).toBeVisible()
    await signIn(page, app, 'email')
    await expect(page.locator('.archive-row')).toHaveText([/Arrow signed-in workspace/])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(app.provider.logouts).toEqual(['local', 'local'])
  })

  test('email throttling, changing address and a rejected link leave the workspace available', async ({
    page,
    app,
  }) => {
    await page.goto(app.origin)
    await button(page, 'Sign in').click()
    await button(page, mail).click()
    await page.getByLabel('Email address').fill(email)
    app.provider.throttled = true
    await button(page, 'Email me a link').click()
    await expect(page.getByRole('alert')).toContainText('Too many sign-in emails')
    await button(page, 'Back').click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    app.provider.throttled = false
    await requestLink(page, app.provider)
    await button(page, 'Change email address').click()
    await expect(page.getByLabel('Email address')).toHaveValue(email)
    await page.goto(app.origin + '/auth/confirm#error=access_denied&error_description=internal-details')
    await expect(page.getByRole('alert')).toContainText('This email link is invalid or expired')
    await expect(page.getByText(/internal-details/)).toHaveCount(0)
    await expect(page).toHaveURL(app.origin + '/')
    expect(app.provider.exchanges).toBe(0)
    await button(page, 'Retry').click()
    await expect(notes(page)).toBeVisible()
  })

  for (const enabled of [[], ['google'], ['email']]) {
    test('available sign-in methods: ' + (enabled[0] || 'recovery key only'), async ({ app, page }) => {
      if (enabled.length) app.config.auth.enabled = enabled
      else app.config.auth = undefined
      await page.goto(app.origin)
      await expect(notes(page)).toBeVisible()
      await button(page, enabled.length ? 'Sign in' : 'Private session').click()
      await expect(button(page, 'Use a recovery key')).toBeVisible()
      await expect(button(page, google)).toHaveCount(Number(enabled.includes('google')))
      await expect(button(page, mail)).toHaveCount(Number(enabled.includes('email')))
    })
  }
})
