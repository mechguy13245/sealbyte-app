import { test as base, expect } from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { json } from 'node:stream/consumers'
import { launch } from '../scripts/serve.js'

// The same offline provider contract used by owner-journey.spec.js: the official
// Supabase SDK performs the Google flow, with no hosted Auth or real accounts.
const owner = 'demoshop-owner@example.invalid'
const member = 'demoshop-lead@example.invalid'
const reviewer = 'demoshop-peer@example.invalid'
const reader = 'demoshop-reader@example.invalid'
const cohort = 'Fictional DemoShop team'
const evidence =
  'FICTIONAL TEST DATA\n\nProject: DemoShop\nRelease version: 1.0.0\n\nThis release adds a product search feature.\n\nTesting for version 1.0.0:\nAll 12 product search tests passed.\nThe existing checkout tests also passed.\n\nRelease approval for version 1.0.0:\nPending. The product owner has not approved this release yet.'
const topics = ['revision', 'validation', 'approval', 'scope', 'changes', 'limitations']
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const field = (scope, name) => scope.getByLabel(name, { exact: true })
const section = (scope, name) => scope.getByRole('region', { name, exact: true })
const finding = (page, topic) => page.locator('#finding-' + topic)

function localProvider(origin) {
  const users = new Map()
  const codes = new Map()
  const state = { email: owner, exchanges: [] }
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
      state.exchanges.push({ email: saved.user.email, id: saved.user.id })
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
    const dir = await mkdtemp(join(tmpdir(), 'sealbyte-demoshop-'))
    let app, provider
    try {
      // Deliberately do not inherit process.env, local secrets or .local storage.
      app = await launch({ PORT: '0', SEALBYTE_DIR: dir, SEALBYTE_OWNER_EMAILS: owner })
      provider = localProvider(app.origin)
      await new Promise((resolve, reject) =>
        provider.server.once('error', reject).listen(0, '127.0.0.1', resolve),
      )
      const url = 'http://localhost:' + provider.server.address().port
      app.config.auth = { url, key: 'offline-only', enabled: ['google'] }
      const blocked = []
      const localOnly = (route) => {
        const request = route.request().url()
        if ([app.origin, url].includes(new URL(request).origin)) return route.continue()
        blocked.push(request)
        return route.abort()
      }
      await context.route('**/*', localOnly)
      await use({ ...app, provider: provider.state, localOnly, blocked })
    } finally {
      await Promise.all([provider && close(provider.server), app && close(app.server)])
      await rm(dir, { recursive: true, force: true })
    }
  },
})
test.use({ headless: true, actionTimeout: 8000, navigationTimeout: 10000, serviceWorkers: 'block' })

async function signIn(page, app, email, destination = app.origin) {
  app.provider.email = email
  await page.goto(destination)
  await button(page.getByRole('main'), 'Continue with Google').click()
  await expect(button(page, 'My workspace')).toBeVisible()
}

async function post(page, app, action, payload = {}) {
  const headers = { origin: app.origin }
  const session = await page.request.post(app.origin + '/api/work', {
    headers,
    data: { action: 'list', history: false },
  })
  await expect(session).toBeOK()
  const { workspace } = await session.json()
  return page.request.post(app.origin + '/api/work', {
    headers,
    data: { action, workspace, ...payload },
  })
}

async function getRecord(page, app, id) {
  const response = await post(page, app, 'get', { id })
  await expect(response).toBeOK()
  return (await response.json()).record
}

async function approve(page, email) {
  await field(page, 'Google account email').fill(email)
  await field(page, 'Account cohort').fill(cohort)
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, 'Approve account').click()
  await expect(
    section(page, 'Access directory').getByRole('listitem').filter({ hasText: email }),
  ).toContainText('approved')
}

async function download(page, format, info) {
  const ready = page.waitForEvent('download')
  await button(page, 'Download ' + format).click()
  const file = await ready
  const path = info.outputPath('demoshop.' + format.toLowerCase())
  await file.saveAs(path)
  return { bytes: await readFile(path), filename: file.suggestedFilename(), path }
}

test('DemoShop pending approval survives the complete Google-only Standard review lifecycle', async ({
  app,
  page: ownerPage,
  browser,
}, info) => {
  test.setTimeout(120000)
  const pages = []
  const faults = []
  const isolatedPage = async () => {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    pages.push(page)
    await page.route('**/*', app.localOnly)
    page.on('pageerror', (error) => faults.push(error.message))
    return page
  }
  ownerPage.on('pageerror', (error) => faults.push(error.message))
  const lead = await isolatedPage()
  const peer = await isolatedPage()
  const viewer = await isolatedPage()
  const leadName = 'Fictional DemoShop lead'
  const peerName = 'Fictional DemoShop peer'
  const validationEdit =
    'For version 1.0.0, all 12 product search tests and the existing checkout tests passed. These notes do not list skipped checks.'
  const approvalEdit =
    'Product owner approval for DemoShop 1.0.0 is pending. Passing tests do not constitute release approval.'
  const exclusion = 'Private review note: the evidence does not define assessment boundaries.'
  const feedback = 'Please state explicitly that passing tests do not constitute release approval.'
  let id, invitation, sharedLink, edition, jsonFile
  try {
    await test.step('owner admits the member and approves separate peer and reader accounts', async () => {
      await signIn(ownerPage, app, owner)
      await ownerPage.getByRole('navigation').getByRole('link', { name: 'Owner', exact: true }).click()
      await approve(ownerPage, reviewer)
      await approve(ownerPage, reader)
      await field(ownerPage, 'Invitation email').fill(member)
      await field(ownerPage, 'Invitation cohort').fill(cohort)
      await ownerPage.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }),
      )
      ownerPage.once('dialog', (dialog) => dialog.accept())
      await button(ownerPage, 'Create invitation').click()
      await button(ownerPage, 'Copy invitation').click()
      const admission = await field(ownerPage, 'Copy invitation manually').inputValue()
      await signIn(lead, app, member, admission)
      await expect(lead).toHaveURL(app.origin + '/#onboarding')
      await expect(lead.getByText('No retained reviews started by you yet')).toBeVisible()
      await expect(
        lead.getByRole('navigation').getByRole('link', { name: 'Owner', exact: true }),
      ).toHaveCount(0)
      await lead.getByRole('link', { name: 'Start your first review' }).click()
    })

    await test.step('real MiniLM retains test context and does not invent refusal or open work', async () => {
      await field(lead, 'Evidence notes').fill(evidence)
      await field(lead, 'Source name').fill('Fictional DemoShop release notes')
      await field(lead, 'Review title').fill('DemoShop')
      await field(lead, 'Revision').fill('1.0.0')
      await lead.getByRole('radio', { name: /Standard/ }).check()
      await button(lead, 'Run AI review').click()
      await expect(button(lead, 'Accept')).toHaveCount(6, { timeout: 30000 })
      id = new URL(lead.url()).hash.split('/')[1]
      const record = await getRecord(lead, app, id)
      await info.attach('demoshop-analysis', {
        body: JSON.stringify(record.analysis, null, 2),
        contentType: 'application/json',
      })
      expect(record.mode).toBe('standard')
      expect(record.allowExternal).toBe(false)
      expect(record.documents.map((doc) => doc.text)).toEqual([evidence])
      expect(record.analysis.metrics.model).toMatch(/MiniLM/)
      expect(record.analysis.metrics.generated).toBe(false)
      expect(record.analysis.metrics.durationMs).toBeGreaterThanOrEqual(0)
      expect(record.analysis.observations.map((item) => item.id)).toEqual(topics)
      const observations = Object.fromEntries(
        record.analysis.observations.map((item) => [item.id, item]),
      )
      expect(observations.revision.kind).toBe('supported')
      expect(observations.changes.kind).toBe('supported')
      expect(observations.scope.kind).toBe('gap')
      expect.soft(observations.approval.kind).toBe('gap')
      expect
        .soft(JSON.stringify(observations.approval), 'pending approval is not a refusal')
        .not.toMatch(/refus|withheld|denied|rejected/i)
      expect.soft(observations.validation.kind).toBe('supported')
      expect
        .soft(
          observations.validation.citations.map((citation) => citation.quote).join('\n'),
          'the validation citation must retain its explicit version heading',
        )
        .toContain('Testing for version 1.0.0:')
      expect
        .soft(observations.validation.draft)
        .not.toMatch(
          /does not (?:name|identify|specify)|selected revision is not|confirm.*covers the selected revision/i,
        )
      expect.soft(observations.limitations.kind, 'bare Pending does not document open work').toBe('gap')
      expect
        .soft(record.analysis.observations.filter((item) => item.kind === 'supported').length)
        .toBe(3)
      expect.soft(record.analysis.summary).toContain('supports 3 of 6 review topics')
      for (const item of record.analysis.observations) {
        await expect(finding(lead, item.id).getByRole('heading', { level: 2 })).toHaveText(item.title)
        await expect(finding(lead, item.id).locator('blockquote p')).toHaveText(
          item.citations.map((citation) => citation.quote),
        )
        for (const citation of item.citations) {
          expect(citation.quote.trim()).not.toBe('')
          expect(record.documents[citation.source].text).toContain(citation.quote)
        }
      }
      expect(info.errors.length, 'fix all DemoShop interpretation regressions before signing').toBe(0)
      const validation = finding(lead, 'validation')
      const quote = observations.validation.citations[0].quote
      await validation.locator('blockquote button').first().click()
      await expect(lead.getByRole('dialog').locator('.source-text')).toHaveText(evidence)
      await expect(lead.getByRole('dialog').locator('mark')).toHaveText(quote)
      await button(lead, 'Close dialog').click()
    })

    await test.step('lead edits and exclusions persist across reload and history', async () => {
      await button(finding(lead, 'validation'), 'Edit').click()
      await field(lead, 'Edited observation').fill(validationEdit)
      await button(lead, 'Save edit').click()
      await expect(finding(lead, 'validation').getByText(validationEdit, { exact: true })).toBeVisible()
      await button(finding(lead, 'scope'), 'Exclude').click()
      await field(lead, 'Reason for exclusion').fill(exclusion)
      await button(lead, 'Confirm exclusion').click()
      for (const topic of ['revision', 'approval', 'changes', 'limitations']) {
        await button(finding(lead, topic), 'Accept').click()
        await expect(button(finding(lead, topic), 'Change decision')).toBeVisible()
      }
      await lead.reload()
      await expect(finding(lead, 'validation').getByText(validationEdit, { exact: true })).toBeVisible()
      await expect(finding(lead, 'scope').getByText(exclusion, { exact: true })).toBeVisible()
      const record = await getRecord(lead, app, id)
      expect(record.decisions.validation).toMatchObject({ verdict: 'edit', text: validationEdit })
      expect(record.decisions.scope).toMatchObject({ verdict: 'exclude', reason: exclusion })
      await lead.getByRole('navigation').getByRole('link', { name: 'Review history' }).click()
      await lead.getByRole('link', { name: /DemoShop/ }).click()
      await expect(finding(lead, 'validation').getByText(validationEdit, { exact: true })).toBeVisible()
      await field(lead, 'Lead reviewer').fill(leadName)
      await button(lead, 'Send for peer review').click()
      invitation = await field(lead, 'Peer invitation link').inputValue()
    })

    await test.step('a distinct approved Google peer returns the draft, then signs the revision', async () => {
      await signIn(peer, app, reviewer, invitation)
      await expect(peer).toHaveURL(app.origin + '/#invite')
      await button(peer, 'Join review').click()
      await expect(button(peer, 'Accept')).toHaveCount(0)
      await expect(finding(peer, 'scope').getByText(exclusion, { exact: true })).toBeVisible()
      await field(peer, 'Peer reviewer').fill(peerName)
      await button(peer, 'Return for changes').click()
      await field(peer, 'Feedback').fill(feedback)
      await button(peer, 'Send feedback').click()
      await expect(peer.getByRole('heading', { name: 'Changes requested' })).toBeVisible()
      await lead.reload()
      await expect(lead.getByText(feedback, { exact: true })).toBeVisible()
      await button(finding(lead, 'approval'), 'Change decision').click()
      await button(finding(lead, 'approval'), 'Edit').click()
      await field(lead, 'Edited observation').fill(approvalEdit)
      await button(lead, 'Save edit').click()
      await expect(finding(lead, 'approval').getByText(approvalEdit, { exact: true })).toBeVisible()
      await button(lead, 'Send for peer review').click()
      await expect(lead.getByRole('heading', { name: 'Awaiting peer review' })).toBeVisible()
      await expect(field(lead, 'Peer invitation link')).toHaveCount(0)
      const refreshed = peer.waitForResponse(
        (response) => {
          if (response.url() !== app.origin + '/api/work' || response.request().method() !== 'POST')
            return false
          const payload = response.request().postDataJSON()
          return payload?.action === 'get' && payload.id === id
        },
        { timeout: 10000 },
      )
      await peer.reload()
      const refreshedResponse = await refreshed
      expect(refreshedResponse.status()).toBe(200)
      const refreshedRecord = (await refreshedResponse.json()).record
      expect(refreshedRecord.status).toBe('peer')
      expect(refreshedRecord.decisions.approval.text).toBe(approvalEdit)
      await expect(finding(peer, 'approval').getByText(approvalEdit, { exact: true })).toBeVisible()
      await expect(field(peer, 'Peer reviewer')).toHaveValue(peerName)
      await button(peer, 'Sign report').click()
      await expect(button(peer, 'Download JSON')).toBeVisible()
      await lead.reload()
      await expect(button(lead, 'Download JSON')).toBeVisible()
      const identities = app.provider.exchanges.filter(({ email }) => [member, reviewer].includes(email))
      expect(identities.map(({ email }) => email)).toEqual([member, reviewer])
      expect(new Set(identities.map(({ id }) => id)).size).toBe(2)
    })

    await test.step('downloads preserve the reviewed evidence and reject a changed signed report', async () => {
      const record = await getRecord(lead, app, id)
      expect(record.status).toBe('signed')
      jsonFile = await download(lead, 'JSON', info)
      edition = JSON.parse(jsonFile.bytes.toString())
      expect(edition).toEqual({ report: record.report, signed: record.signed })
      expect(edition.report).toMatchObject({ title: 'DemoShop', revision: '1.0.0', leadName, peerName })
      expect(edition.report.items.map((item) => item.id)).toEqual(
        topics.filter((topic) => topic !== 'scope'),
      )
      expect(edition.report.items.find((item) => item.id === 'validation').text).toBe(validationEdit)
      expect(edition.report.items.find((item) => item.id === 'approval')).toMatchObject({
        kind: 'gap',
        text: approvalEdit,
      })
      expect(edition.report.items.find((item) => item.id === 'limitations').kind).toBe('gap')
      for (const item of edition.report.items)
        for (const citation of item.citations) expect(evidence).toContain(citation.quote)
      for (const privateText of [feedback, exclusion, invitation, member, reviewer])
        expect(jsonFile.bytes.toString()).not.toContain(privateText)
      expect(jsonFile.filename).toBe('sealbyte-' + edition.signed.hash.slice(0, 12) + '.json')
      const pdf = await download(lead, 'PDF', info)
      const pdfText = pdf.bytes.toString('latin1')
      expect(pdf.filename).toBe('sealbyte-' + edition.signed.hash.slice(0, 12) + '.pdf')
      expect(pdfText.startsWith('%PDF-')).toBe(true)
      expect(pdfText).toContain('/FontFile2')
      expect(pdfText.match(/\/Type \/Page\b/g)?.length).toBeGreaterThanOrEqual(2)
      await viewer.goto(app.origin + '/#verify')
      await field(viewer, 'Signed report file').setInputFiles(jsonFile.path)
      await button(viewer, 'Verify report').click()
      await expect(viewer.getByText(/Signature verified/)).toBeVisible()
      await expect(viewer.getByRole('article').getByText(approvalEdit, { exact: true })).toBeVisible()
      const changed = structuredClone(edition)
      changed.report.items.find((item) => item.id === 'approval').text = 'The release is approved.'
      await field(viewer, 'Signed report file').setInputFiles({
        name: 'modified-demoshop.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(changed)),
      })
      await button(viewer, 'Verify report').click()
      await expect(viewer.getByRole('alert')).toContainText('Signature invalid')
      await expect(viewer.getByRole('article')).toHaveCount(0)
    })

    await test.step('private sharing is account-gated, read-only, isolated and revocable', async () => {
      await button(lead, 'Create report link').click()
      sharedLink = await field(lead, 'Read-only report link').inputValue()
      await viewer.goto(sharedLink)
      await expect(viewer).toHaveURL(app.origin + '/#report')
      await expect(viewer.getByRole('heading', { name: 'Sign in to SealByte' })).toBeVisible()
      await expect(viewer.getByText(approvalEdit, { exact: true })).toHaveCount(0)
      app.provider.email = reader
      await button(viewer.getByRole('main'), 'Continue with Google').click()
      await expect(button(viewer, 'Download JSON')).toBeVisible()
      await expect(viewer.locator('body')).not.toContainText(sharedLink.split('/').at(-1))
      await button(viewer, 'Verify signature').click()
      await expect(viewer.getByText(/Signature verified/)).toBeVisible()
      await expect(viewer.getByText(approvalEdit, { exact: true })).toBeVisible()
      for (const privateText of [feedback, exclusion])
        await expect(viewer.getByText(privateText, { exact: true })).toHaveCount(0)
      for (const action of ['Edit', 'Sign report', 'Delete review', 'Create report link'])
        await expect(button(viewer, action)).toHaveCount(0)
      expect((await post(viewer, app, 'get', { id })).status()).toBe(404)
      expect((await post(ownerPage, app, 'get', { id })).status()).toBe(404)
      await viewer.getByRole('navigation').getByRole('link', { name: 'Review history' }).click()
      await expect(viewer.getByText('No reviews in this session')).toBeVisible()
      await button(lead, 'Revoke report link').click()
      await expect(button(lead, 'Create report link')).toBeVisible()
      await viewer.goto(sharedLink)
      await expect(viewer.getByRole('alert')).toContainText(/unavailable or expired/)
      await expect(button(viewer, 'Download JSON')).toHaveCount(0)
      await button(lead, 'Create report link').click()
      const renewed = await field(lead, 'Read-only report link').inputValue()
      expect(renewed).not.toBe(sharedLink)
      sharedLink = renewed
      await viewer.goto(sharedLink)
      await expect(button(viewer, 'Download JSON')).toBeVisible()
    })

    await test.step('owner aggregates count one review once, without private evidence', async () => {
      await ownerPage.getByRole('link', { name: 'Pilot aggregates', exact: true }).click()
      const team = ownerPage.getByRole('article').filter({
        has: ownerPage.getByRole('heading', { name: cohort, exact: true }),
      })
      for (const [label, value] of [
        ['Reviews', '1'],
        ['Signed', '1'],
        ['Edits', '2'],
        ['Exclusions', '1'],
      ])
        await expect(
          team
            .locator('.pilot-metrics > div')
            .filter({
              has: ownerPage.getByText(label, { exact: true }),
            })
            .locator('dd'),
        ).toHaveText(value)
      const response = await post(ownerPage, app, 'pilotSummary')
      await expect(response).toBeOK()
      const summary = await response.json()
      expect(summary.totals).toMatchObject({
        reviews: 1,
        signed: 1,
        edits: 2,
        exclusions: 1,
        external: 0,
        failed: 0,
        costUsd: null,
      })
      expect(summary.coverage.incomplete).toBe(false)
      expect(summary.cohorts.find((item) => item.name === cohort)).toMatchObject({
        reviews: 1,
        signed: 1,
      })
      for (const privateText of [evidence, feedback, exclusion, member, reviewer]) {
        expect(JSON.stringify(summary)).not.toContain(privateText)
        await expect(ownerPage.getByRole('main')).not.toContainText(privateText)
      }
    })

    await test.step('deletion removes retained access and counts while the downloaded edition remains verifiable', async () => {
      await button(lead, 'Delete review').click()
      await button(lead.getByRole('dialog'), 'Delete review').click()
      await expect(lead.getByText('No reviews in this session')).toBeVisible()
      await viewer.goto(sharedLink)
      await expect(viewer.getByRole('alert')).toContainText(/unavailable or expired/)
      await expect(button(viewer, 'Download JSON')).toHaveCount(0)
      await peer.reload()
      await expect(peer.getByRole('alert')).toBeVisible()
      await expect(button(peer, 'Download JSON')).toHaveCount(0)
      expect((await post(lead, app, 'get', { id })).status()).toBe(404)
      const summary = await (await post(ownerPage, app, 'pilotSummary')).json()
      expect(summary.totals).toMatchObject({ reviews: 0, signed: 0, edits: 0, exclusions: 0 })
      await ownerPage.reload()
      await expect(
        section(ownerPage, 'All retained reviews')
          .locator('.pilot-metrics > div')
          .filter({
            has: ownerPage.getByText('Reviews', { exact: true }),
          })
          .locator('dd'),
      ).toHaveText('0')
      await viewer.goto(app.origin + '/#verify')
      await field(viewer, 'Signed report file').setInputFiles(jsonFile.path)
      await button(viewer, 'Verify report').click()
      await expect(viewer.getByText(/Signature verified/)).toBeVisible()
      expect(faults).toEqual([])
      expect(app.blocked).toEqual([])
      for (const page of [ownerPage, lead, peer, viewer])
        expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
    })
  } catch (error) {
    const diagnostic = info.outputPath('workflow-page-state.json')
    await writeFile(
      diagnostic,
      JSON.stringify(
        await Promise.all(
          [ownerPage, lead, peer, viewer].map(async (page, index) => ({
            role: ['owner', 'lead', 'peer', 'viewer'][index],
            url: page.url(),
            text: await page
              .locator('body')
              .innerText()
              .catch(() => 'Page unavailable'),
          })),
        ),
        null,
        2,
      ),
    )
    await info.attach('workflow-page-state', { path: diagnostic, contentType: 'application/json' })
    throw error
  } finally {
    await Promise.all(pages.map((page) => page.close()))
  }
})
