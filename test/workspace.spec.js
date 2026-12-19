import { test, expect } from '@playwright/test'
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
  const peer = await browser.newPage(),
    reader = await browser.newPage()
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
  await label(page, 'Lead reviewer').fill('Team Lead')
  await click(page, 'Send for peer review')
  await peer.goto(await label(page, 'Peer invitation link').inputValue())
  await click(peer, 'Join review')
  await expect(btn(peer, 'Sign report')).toBeVisible()
  await capture(peer, 'peer', info)
  await label(peer, 'Peer reviewer').fill('Peer Reviewer')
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
  const pdf = await reader.pdf()
  expect(pdf.length).toBeGreaterThan(2000)
  await reader.goto(app.origin + '/#verify')
  const verify = async (content) => {
    await label(reader, 'Signed report file').setInputFiles(file('report.json', content))
    await click(reader, 'Verify report')
  }
  await verify(bytes)
  await expect(reader.getByText(/Signature verified/)).toBeVisible()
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
  expect(errors).toEqual([])
  await Promise.all([reader.close(), peer.close()])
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
