import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launch } from '../scripts/serve.js'

let dir, app
test.use({ actionTimeout: 5500, navigationTimeout: 8000 })
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sealbyte-ui-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  await rm(dir, { recursive: true, force: true })
})
const btn = (page, name) => page.getByRole('button', { name, exact: true })
const click = (page, name) => btn(page, name).click()
const label = (page, name) => page.getByLabel(name, { exact: true })
const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
const notes =
  'The release manifest pins build R2026.12 to revision abcd713.\nRegression tests passed for abcd713, with 83 checks executed and no skips.\nRelease manager Ana approved the release for abcd713.'
async function capture(page, name, info) {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(1)
  await accessibility(page, name)
}

async function accessibility(page, name) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect
    .soft(
      violations.map((v) => ({
        rule: v.id,
        element: v.nodes[0].target,
        reason: v.nodes[0].failureSummary,
      })),
      name,
    )
    .toEqual([])
}
async function enter(page, revision = 'abcd713') {
  await label(page, 'Review title').fill('Atlas release')
  await label(page, 'Revision').fill(revision)
  await label(page, 'Evidence notes').fill(notes.replaceAll('abcd713', revision))
  await label(page, 'Source name').fill('Release notes')
}
async function remove(page) {
  await click(page, 'Delete review')
  await click(page.getByRole('dialog'), 'Delete review')
  await expect(page.getByRole('heading', { name: 'Review history' })).toBeVisible()
}

test('real model, independent feedback, signed edition, verification, revocation and reassessment', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(65000)
  const peer = await (await browser.newContext()).newPage(),
    reader = await (await browser.newContext()).newPage()
  const errors = []
  for (const screen of [page, peer, reader])
    screen.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 1440, height: 970 })
  await page.goto(app.origin)
  await expect(label(page, 'Review title')).toBeVisible()
  await capture(page, 'intake', info)
  await enter(page)
  await click(page, 'Run AI review')
  await expect(btn(page, 'Accept')).toHaveCount(6, { timeout: 20000 })
  await expect(page.getByText(/83 checks executed/).first()).toBeVisible()
  await capture(page, 'draft', info)
  await expect(btn(page, 'Send for peer review')).toBeDisabled()
  await btn(page, 'Accept').first().click()
  await expect(btn(page, 'Change decision')).toHaveCount(1)
  await btn(page, 'Edit').first().click()
  await page
    .getByRole('textbox', { name: /Edited observation/ })
    .fill('The submitted record reports 83 checks for this revision.')
  await click(page, 'Save edit')
  await expect(btn(page, 'Change decision')).toHaveCount(2)
  await btn(page, 'Exclude').first().click()
  await label(page, 'Reason for exclusion').fill('Private reviewer comment')
  await click(page, 'Confirm exclusion')
  for (let i = 3; i < 6; i++) {
    await expect(btn(page, 'Change decision')).toHaveCount(i)
    await btn(page, 'Accept').first().click()
  }
  await expect(btn(page, 'Send for peer review')).toBeEnabled()
  await label(page, 'Lead reviewer').fill('Team Lead')
  await label(page, 'Lead reviewer').press('Enter')
  await expect(btn(page, 'Send for peer review')).toBeFocused()
  await click(page, 'Send for peer review')
  await expect(label(page, 'Peer invitation link')).toBeVisible()
  // A recipient can still copy the selected text if clipboard access is denied.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  })
  await click(page, 'Copy link')
  await expect(btn(page, 'Copy the selected link')).toBeVisible()
  await expect(label(page, 'Peer invitation link')).toBeFocused()
  expect(
    await label(page, 'Peer invitation link').evaluate(
      (input) => input.selectionStart === 0 && input.selectionEnd === input.value.length,
    ),
  ).toBe(true)
  await peer.goto(await label(page, 'Peer invitation link').inputValue())
  await expect(btn(peer, 'Join review')).toBeVisible()
  await accessibility(peer, 'invitation')
  await click(peer, 'Join review')
  await expect(btn(peer, 'Sign report')).toBeVisible()
  await capture(peer, 'peer', info)
  await label(peer, 'Peer reviewer').fill('Peer Reviewer')
  await label(peer, 'Peer reviewer').press('Enter')
  await expect(btn(peer, 'Sign report')).toBeFocused()
  await click(peer, 'Return for changes')
  await label(peer, 'Feedback').fill('Please identify the complete test run.')
  await click(peer, 'Send feedback')
  await expect(peer.getByRole('heading', { name: 'Changes requested' })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Please identify the complete test run.')).toBeVisible()
  await btn(page, 'Change decision').nth(1).click()
  await click(page, 'Edit')
  await page
    .getByRole('textbox', { name: /Edited observation/ })
    .fill('The release record for abcd713 reports 83 checks with no skips.')
  await click(page, 'Save edit')
  await click(page, 'Send for peer review')
  await expect(page.getByRole('heading', { name: 'Awaiting peer review' })).toBeVisible()
  await peer.reload()
  await click(peer, 'Sign report')
  await expect(btn(peer, 'Download JSON')).toBeVisible()
  await page.reload()
  await click(page, 'Create report link')
  const url = await label(page, 'Read-only report link').inputValue()
  await reader.goto(url)
  await click(reader, 'Verify signature')
  await expect(reader.getByText(/Signature verified/)).toBeVisible()
  await expect(reader.getByText('Private reviewer comment')).toHaveCount(0)
  await expect(btn(reader, 'Delete review')).toHaveCount(0)
  await capture(reader, 'report', info)
  const downloaded = reader.waitForEvent('download')
  await click(reader, 'Download JSON')
  const path = await (await downloaded).path()
  const bytes = await readFile(path, 'utf8')
  expect(bytes).not.toContain('Private reviewer comment')
  const edition = JSON.parse(bytes)
  expect(edition.report.items).toHaveLength(5)
  if (browser.browserType().name() === 'chromium') {
    const pdf = await reader.pdf()
    expect(pdf.length).toBeGreaterThan(2000)
  }
  await reader.goto(app.origin + '/#verify')
  const verify = async (content) => {
    await label(reader, 'Signed report file').setInputFiles(file('report.json', content))
    await click(reader, 'Verify report')
  }
  await verify(bytes)
  await expect(reader.getByText(/Signature verified/)).toBeVisible()
  await accessibility(reader, 'verified file')
  edition.report.title = 'Altered report'
  await verify(JSON.stringify(edition))
  await expect(reader.getByText(/Signature invalid/)).toBeVisible()
  await click(page, 'Revoke report link')
  await expect(btn(page, 'Create report link')).toBeVisible()
  await reader.goto(url)
  await expect(reader.getByText(/unavailable or expired/)).toBeVisible()
  const original = page.url()
  await page.getByRole('link', { name: 'Reassess' }).click()
  await expect(page.getByRole('heading', { name: 'Reassess a release' })).toBeVisible()
  await enter(page, 'abcd714')
  await click(page, 'Run AI review')
  await expect(btn(page, 'Accept')).toHaveCount(6)
  await remove(page)
  await page.goto(original)
  await remove(page)
  await expect(page.getByText('No reviews in this session')).toBeVisible()
  await accessibility(page, 'history')
  expect(errors).toEqual([])
  await Promise.all([reader.context().close(), peer.context().close()])
})

test('narrow layout, keyboard modal, bad file, evidence upload and focused review', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(app.origin)
  await expect(label(page, 'Review title')).toBeVisible()
  await capture(page, 'mobile', info)
  await btn(page, 'How it works').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await accessibility(page, 'help')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await label(page, 'Review title').fill('Mobile check')
  await label(page, 'Revision').fill('abcd713')
  const picker = label(page, 'Evidence files')
  await picker.setInputFiles(file('unsupported.png', 'abc'))
  await expect(page.getByRole('alert')).toBeVisible()
  await picker.setInputFiles(file('Validation.md', notes))
  await expect(btn(page, 'Remove Validation.md')).toBeVisible()
  await page.getByRole('radio', { name: /Light/ }).check()
  await click(page, 'Run AI review')
  await expect(btn(page, 'Accept')).toHaveCount(3, { timeout: 15000 })
  await capture(page, 'mobile-draft', info)
  await remove(page)
})

test('network loss before or after inference preserves one review and retries only unfinished work', async ({
  page,
}) => {
  let runs = 0
  await page.route('**/api/work', async (route) => {
    if (route.request().postDataJSON()?.action !== 'run') return route.continue()
    runs++
    // First attempt never reaches the server. On retry the response alone is lost.
    if (runs === 2) {
      const response = await route.fetch()
      expect(response.status()).toBe(200)
    }
    await route.abort('connectionfailed')
  })
  await page.goto(app.origin)
  await enter(page)
  await click(page, 'Run AI review')
  await expect(page.getByRole('alert')).toContainText('Connection interrupted')
  await expect(page.getByText('Ready for analysis')).toBeVisible()
  await page.reload()
  await click(page, 'Retry analysis')
  await expect(btn(page, 'Accept')).toHaveCount(6, { timeout: 15000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
  await click(page, 'Refresh review')
  await expect(btn(page, 'Accept').first()).toBeEnabled()
  expect(runs).toBe(2)
  await page.getByRole('navigation').getByRole('link', { name: 'Review history' }).click()
  const row = page.getByRole('link', { name: /Atlas release/ })
  await expect(row).toHaveCount(1)
  await row.click()
  await remove(page)
})
