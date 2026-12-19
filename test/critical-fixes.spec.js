import { test as base, expect } from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp as makeTemp, rm as remove, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { json } from 'node:stream/consumers'
import { jsPDF } from 'jspdf'
import { launch } from '../scripts/serve.js'

// The journeys the target customer depends on, with real inference and an
// offline Google provider: an upgrade one confirmation short of its Safe
// threshold, a lead correcting a verdict, a peer admitted by email, a signer
// reading the signed report on a phone without an account, PDF evidence, and
// a stranger requesting access.
const owner = 'founder@sealbyte.example'
const peerEmail = 'peer-auditor@example.invalid'
const visitor = 'dana@protocol.example'
const names = [
  'RELEASE_NOTES_v2.4.0.md',
  'northgate-fix-review-NGS-2026-118.md',
  'ci-test-summary-run-1873.txt',
  'safe-signer-approvals.csv',
  'deployment-plan-v2.4.0.json',
]
const fixture = (name) => new URL('./fixtures/upgrade-pack/' + name, import.meta.url).pathname
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const field = (scope, name) => scope.getByLabel(name, { exact: true })
const finding = (page, topic) => page.locator('#finding-' + topic)

function localProvider(origin) {
  const users = new Map()
  const codes = new Map()
  const state = { email: owner }
  const server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, origin)
    const query = Object.fromEntries(searchParams)
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (pathname === '/auth/v1/authorize' && req.method === 'GET') {
      if (query.redirect_to !== origin + '/auth/callback' || query.provider !== 'google')
        return reply(400, { message: 'Unexpected offline sign-in request' })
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
  app: async ({ context }, use) => {
    const dir = await makeTemp(join(tmpdir(), 'sealbyte-critical-'))
    let app, provider
    try {
      app = await launch({ PORT: '0', SEALBYTE_DIR: dir, SEALBYTE_OWNER_EMAILS: owner })
      provider = localProvider(app.origin)
      await new Promise((resolve, reject) =>
        provider.server.once('error', reject).listen(0, '127.0.0.1', resolve),
      )
      const url = 'http://localhost:' + provider.server.address().port
      app.config.auth = { url, key: 'offline-only', enabled: ['google'] }
      const localOnly = (route) => {
        const target = new URL(route.request().url()).origin
        return [app.origin, url].includes(target) ? route.continue() : route.abort()
      }
      await context.route('**/*', localOnly)
      await use({ ...app, provider: provider.state, localOnly, dir })
    } finally {
      await Promise.all([provider && close(provider.server), app && close(app.server)])
      await remove(dir, { recursive: true, force: true })
    }
  },
})
test.use({ headless: true, actionTimeout: 10000, navigationTimeout: 15000, serviceWorkers: 'block' })

async function isolated(browser, app, options = {}) {
  const page = await browser.newPage({ serviceWorkers: 'block', ...options })
  await page.route('**/*', app.localOnly)
  return page
}
async function signIn(page, app, email, destination = app.origin) {
  app.provider.email = email
  await page.goto(destination)
  await button(page.getByRole('main'), 'Continue with Google').click()
  await expect(button(page, 'My workspace')).toBeVisible()
}

function auditPdf(path) {
  const doc = new jsPDF()
  const lines = [
    'Northgate Security: Fix Review',
    'Fix review commit: 7d2e8b4c19f0a6d3e5b7c8a91d2f4e60b3a7c915',
    'In scope: src/LendingPool.sol, src/LiquidationManager.sol',
    'Out of scope: src/oracle/OracleAdapter.sol, deployment scripts',
    'Finding M-02 remains acknowledged and not fixed.',
    'pragma solidity ^0.8.24;',
    'contract LendingPool is Ownable {',
    '    function withdraw(uint256 amount) external onlyOwner {',
    '        require(amount > 0, "zero");',
    '    }',
    '}',
    'Northgate has not reviewed any commit after 7d2e8b4.',
  ]
  lines.forEach((line, i) => doc.text(line, 14, 20 + i * 9))
  return writeFile(path, Buffer.from(doc.output('arraybuffer')))
}

test('a PDF audit report becomes plain evidence with its code removed', async ({ page, app }, info) => {
  test.setTimeout(90000)
  await signIn(page, app, owner)
  await page.goto(app.origin + '/#new')
  const pdf = info.outputPath('northgate-audit.pdf')
  await auditPdf(pdf)
  await page.locator('input[aria-label="Evidence files"]').setInputFiles([pdf, fixture(names[0])])
  await expect(page.locator('.doc-open', { hasText: 'northgate-audit.pdf' })).toBeVisible({
    timeout: 20000,
  })
  await expect(page.getByText(/Removed \d+ code lines from northgate-audit\.pdf/)).toBeVisible()
  await page.locator('.doc-open', { hasText: 'northgate-audit.pdf' }).click()
  const extracted = await page.getByRole('dialog').locator('textarea').inputValue()
  expect(extracted).toContain('Fix review commit: 7d2e8b4c19f0a6d3e5b7c8a91d2f4e60b3a7c915')
  expect(extracted).toContain('Out of scope: src/oracle/OracleAdapter.sol, deployment scripts')
  expect(extracted).not.toMatch(/pragma solidity|function withdraw|require\(/)
  await page.keyboard.press('Escape')
  await field(page, 'Review title').fill('Vaultline v2.4.0 upgrade')
  await field(page, 'Revision').fill('9b41f0e3c7a2d85e61f4b09a2c3d7e8f1a6b5c40')
  await page.getByRole('radio', { name: /Light/ }).check()
  await button(page, 'Run AI review').click()
  // Light mode has no scope topic, so release identity carries the commit mismatch.
  await expect(finding(page, 'revision').getByRole('heading', { level: 2 })).toHaveText(
    'Reviewed commit differs from release',
    { timeout: 30000 },
  )
  // A PDF without selectable text is refused with a clear message.
  await page.goto(app.origin + '/#new')
  const blank = new jsPDF()
  blank.rect(20, 20, 80, 40, 'F')
  const scanned = info.outputPath('scan.pdf')
  await writeFile(scanned, Buffer.from(blank.output('arraybuffer')))
  await page.locator('input[aria-label="Evidence files"]').setInputFiles(scanned)
  await expect(page.getByRole('alert')).toContainText('This PDF has no selectable text')
})

test('an unready upgrade is flagged, corrected by the lead, peer-signed and read on a phone without an account', async ({
  page: lead,
  app,
  browser,
}) => {
  test.setTimeout(150000)
  await signIn(lead, app, owner)
  await lead.goto(app.origin + '/#new')
  await lead.locator('input[aria-label="Evidence files"]').setInputFiles(names.map(fixture))
  await field(lead, 'Review title').fill('Vaultline v2.4.0 upgrade')
  await field(lead, 'Revision').fill('9b41f0e3c7a2d85e61f4b09a2c3d7e8f1a6b5c40')
  await lead.getByRole('radio', { name: /Standard/ }).check()
  await button(lead, 'Run AI review').click()
  await expect(button(lead, 'Accept')).toHaveCount(6, { timeout: 30000 })
  await expect(lead.locator('.review-outcome')).toHaveText(/^Not ready to sign · \d open findings$/)
  const approval = finding(lead, 'approval')
  await expect(approval.getByRole('heading', { level: 2 })).toHaveText('Approval threshold not met')
  await expect(approval.locator('.badge')).toHaveText('Evidence gap')
  await expect(approval).toContainText('Kenji Watanabe requested changes')
  await expect(finding(lead, 'scope').getByRole('heading', { level: 2 })).toHaveText(
    'Reviewed commit differs from release',
  )

  // The lead disagrees with "supported" change history and records a gap instead.
  const changes = finding(lead, 'changes')
  await button(changes, 'Edit').click()
  await changes.getByRole('radio', { name: 'Evidence gap' }).check()
  await field(changes, 'Finding title').fill('Change review incomplete')
  await field(changes, 'Edited observation').fill(
    'OracleAdapter (VLT-441) changed after the fix review and no reviewer has covered it.',
  )
  await button(changes, 'Save edit').click()
  await expect(changes.getByRole('heading', { level: 2 })).toHaveText('Change review incomplete')
  await expect(changes.locator('.badge')).toHaveText('Evidence gap')
  await expect(changes).toContainText('The lead changed the status from Supported')
  for (const topic of ['revision', 'validation', 'approval', 'scope', 'limitations']) {
    await button(finding(lead, topic), 'Accept').click()
    await expect(button(finding(lead, topic), 'Change decision')).toBeVisible()
  }
  await lead.reload()
  await expect(changes.getByRole('heading', { level: 2 })).toHaveText('Change review incomplete')

  // A peer the lead names by email is admitted for this review only.
  await field(lead, 'Lead reviewer').fill('Maya Okafor')
  await field(lead, 'Peer reviewer’s Google email').fill(peerEmail)
  await button(lead, 'Send for peer review').click()
  const invitation = await field(lead, 'Peer invitation link').inputValue()
  expect(invitation).toMatch(/#welcome\/[\w-]{43}$/)
  await expect(lead.getByText('This link works only for ' + peerEmail)).toBeVisible()
  const peer = await isolated(browser, app)
  app.provider.email = peerEmail
  await peer.goto(invitation)
  await expect(
    peer.getByRole('heading', { name: 'You’re invited to peer-review a release' }),
  ).toBeVisible()
  await button(peer.getByRole('main'), 'Continue with Google').click()
  await expect(button(peer, 'Join review')).toBeVisible()
  await button(peer, 'Join review').click()
  await expect(finding(peer, 'changes').getByRole('heading', { level: 2 })).toHaveText(
    'Change review incomplete',
  )
  await expect(peer.getByRole('navigation').getByRole('link', { name: 'New review' })).toHaveCount(0)
  await field(peer, 'Peer reviewer').fill('Riley Auditor')
  await button(peer, 'Sign report').click()
  await expect(button(peer, 'Download JSON')).toBeVisible()
  await peer.close()

  // The signer opens a 7-day link on a phone, with no SealByte account.
  await button(lead, 'Refresh review').click()
  await lead.getByLabel('Link lifetime').selectOption('7')
  await button(lead, 'Create report link').click()
  const shared = await field(lead, 'Read-only report link').inputValue()
  await expect(lead.getByText(/Anyone with this link can read the signed report/)).toBeVisible()
  const signer = await isolated(browser, app, { viewport: { width: 375, height: 812 } })
  await signer.goto(shared)
  await expect(button(signer, 'Download JSON')).toBeVisible()
  await expect(signer.getByRole('heading', { name: 'Sign in to SealByte' })).toHaveCount(0)
  const report = signer.getByRole('article')
  await expect(report.getByText('Change review incomplete')).toBeVisible()
  await expect(report.getByText('Approval threshold not met')).toBeVisible()
  await expect(report.getByRole('heading', { name: 'Submitted sources' })).toBeVisible()
  for (const name of names) await expect(report.getByText(name, { exact: true }).first()).toBeVisible()
  await expect(report).toContainText(/Reviewers approved 6 findings about this release: \d supported/)
  expect(await signer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await signer.close()
})

test('a stranger can request access and the owner approves it from the dashboard', async ({
  page,
  app,
  browser,
}) => {
  const guest = await isolated(browser, app)
  await guest.goto(app.origin + '/#new')
  await expect(guest.getByRole('heading', { name: 'Sign in to SealByte' })).toBeVisible()
  await button(guest, 'Request access').click()
  await field(guest, 'Google account email').fill(visitor)
  await field(guest, 'Your name').fill('Dana Ilori')
  await field(guest, 'Company or protocol').fill('Tidewell')
  await field(guest, 'What do you want to review?').fill('Our v2.4 upgrade goes to signers next week.')
  await button(guest, 'Send request').click()
  await expect(guest.getByText('Request received')).toBeVisible()
  await guest.close()
  await signIn(page, app, owner)
  await page.getByRole('navigation').getByRole('link', { name: 'Owner', exact: true }).click()
  const requests = page.getByRole('region', { name: 'Access requests' })
  await expect(requests).toContainText(visitor)
  await expect(requests).toContainText('Our v2.4 upgrade goes to signers next week.')
  page.once('dialog', (dialog) => dialog.accept())
  await button(requests, 'Approve account').click()
  await expect(page.getByText('Account approved. Tell them they can sign in now.')).toBeVisible()
  await expect(requests).toContainText('No pending requests.')
  const access = page.getByRole('region', { name: 'Access directory' })
  await expect(access.getByRole('listitem').filter({ hasText: visitor })).toContainText('approved')
})
