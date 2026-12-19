import { test, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../scripts/serve.js'
import { store } from '../lib/storage.js'

let dir, app
test.use({ actionTimeout: 7000, navigationTimeout: 10000 })
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sealbyte-approval-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  if (dir) await rm(dir, { recursive: true, force: true })
})

const button = (page, name) => page.getByRole('button', { name, exact: true })
const click = (page, name) => button(page, name).click()
const field = (page, name) => page.getByLabel(name, { exact: true })
const card = (page, n) => page.getByRole('article').nth(n)
const error = (page, message) => expect(page.getByRole('alert')).toContainText(message)
const submit = 'Send for peer review',
  invite = 'Peer invitation link',
  share = 'Read-only report link'
const title = 'Approval workflow trial'
async function draft(page) {
  await page.goto(app.origin)
  await field(page, 'Review title').fill(title)
  await field(page, 'Revision').fill('v4.21')
  await field(page, 'Evidence notes').fill(
    [
      'Release v4.21 matches the build manifest.',
      'All regression tests passed for v4.21.',
      'Release manager approved v4.21.',
      'Internal review note with unrelated information.',
    ].join('\n'),
  )
  await page.getByRole('radio', { name: /Light/ }).check()
  await click(page, 'Run AI review')
  await expect(button(page, 'Accept')).toHaveCount(3, { timeout: 20000 })
}

async function decide(page, exclude = false) {
  for (let i = 0; i < 3; i++) {
    const item = card(page, i)
    if (exclude) {
      await click(item, 'Exclude')
      await field(item, 'Reason for exclusion').fill('Private exclusion ' + i)
      await click(item, 'Confirm exclusion')
    } else await click(item, 'Accept')
    await expect(button(item, 'Change decision')).toBeEnabled()
  }
}
async function send(page) {
  await field(page, 'Lead reviewer').fill('Reviewer One')
  await click(page, submit)
  return field(page, invite).inputValue()
}
async function erase(page) {
  await click(page, 'Delete review')
  await click(page.getByRole('dialog'), 'Delete review')
  await expect(page.getByText('No reviews in this session')).toBeVisible()
}
async function expectPrivateLocation(page, link) {
  const secret = new URL(link).hash.split('/').at(-1)
  await expect.poll(() => page.url().includes(secret)).toBe(false)
}
// Only backdate the chosen deadline in the disposable local store. All actions use the UI.
async function expireLink(page, grant) {
  const db = store(app.config)
  const key = 'review-' + page.url().split('/').at(-1)
  const row = await db.read(key)
  row.value[grant].expiresAt = new Date(Date.now() - 1000).toISOString()
  await db.write(key, row.value, row.etag)
}

test('exclude all, reopen, cancel edits and safely resume after a concurrent change', async ({
  page,
}) => {
  await draft(page)
  const second = await page.context().newPage()
  await second.goto(page.url())
  await expect(button(second, 'Accept')).toHaveCount(3)
  await decide(page, true)
  await expect(page.getByText('Approve at least one observation to continue.')).toBeVisible()
  await expect(button(page, submit)).toBeDisabled()
  await click(card(second, 0), 'Accept')
  await error(second, /review changed/i)
  await click(second, 'Refresh review')
  await expect(button(second, 'Change decision')).toHaveCount(3)
  await second.close()
  await click(card(page, 0), 'Change decision')
  await click(card(page, 0), 'Accept')
  await expect(button(page, submit)).toBeEnabled()
  await expect(page.getByText('Private exclusion 0')).toHaveCount(0)
  await click(card(page, 0), 'Change decision')
  await click(card(page, 0), 'Edit')
  await field(page, 'Edited observation').fill('Unsaved replacement')
  await expect(button(page, submit)).toBeDisabled()
  await click(card(page, 0), 'Cancel')
  await expect(button(page, submit)).toBeEnabled()
  await click(page, 'Delete review')
  await click(page.getByRole('dialog'), 'Cancel')
  await page.getByRole('navigation').getByRole('link', { name: 'Review history' }).click()
  await page.getByRole('link', { name: new RegExp(title) }).click()
  await expect(card(page, 0).getByText('Accepted')).toBeVisible()
  await expect(card(page, 0)).not.toContainText('Unsaved replacement')
  await expect(card(page, 2)).toContainText('Private exclusion 2')
  await erase(page)
})

test('one-use peer invitations reject the lead, expired and replaced links, and duplicate names', async ({
  page,
  browser,
}) => {
  await draft(page)
  await decide(page)
  const first = await send(page)
  const same = await page.context().newPage()
  await same.goto(first)
  await click(same, 'Join review')
  await error(same, /lead cannot review/i)
  await same.close()

  await expireLink(page, 'invite')
  const peer = await browser.newPage()
  await peer.goto(first)
  await click(peer, 'Join review')
  await error(peer, /unavailable or expired/)
  await peer.goto(app.origin + '/#history')
  await expect(peer.getByText('No reviews in this session')).toBeVisible()
  await peer.goto(app.origin + '/#invite')
  await error(peer, /original private link/)
  await page.reload()
  await click(page, 'Replace invitation')
  const renewed = await field(page, invite).inputValue()
  expect(renewed).not.toBe(first)
  await click(page, 'Replace invitation')
  await expect(field(page, invite)).not.toHaveValue(renewed)
  const finalLink = await field(page, invite).inputValue()
  await peer.goto(renewed)
  await click(peer, 'Join review')
  await error(peer, /unavailable or expired/)
  await peer.goto(finalLink)
  await expect(button(peer, 'Join review')).toBeVisible()
  await expectPrivateLocation(peer, finalLink)
  await peer.reload()
  await expectPrivateLocation(peer, finalLink)
  await click(peer, 'Join review')
  await expect(button(peer, 'Sign report')).toBeVisible()
  await expect(peer).toHaveURL(page.url())
  await expect(button(peer, 'Delete review')).toHaveCount(0)
  const outsider = await browser.newPage()
  await outsider.goto(finalLink)
  await click(outsider, 'Join review')
  await error(outsider, /unavailable or expired/)
  await outsider.goto(page.url())
  await error(outsider, /unavailable or expired/)
  await expect(outsider.getByText(title)).toHaveCount(0)
  await outsider.close()
  await click(page, 'Refresh review')
  await expect(button(page, 'Replace invitation')).toHaveCount(0)
  await click(peer, 'Return for changes')
  await click(peer, 'Cancel')
  await field(peer, 'Peer reviewer').fill('reviewer one')
  await click(peer, 'Sign report')
  await error(peer, /distinct names/i)
  await field(peer, 'Peer reviewer').fill('Reviewer Two')
  await click(peer, 'Sign report')
  await expect(button(peer, 'Verify signature')).toBeVisible()
  await click(page, 'Refresh review')
  await expect(button(page, 'Create report link')).toBeVisible()
  await erase(page)
  await click(peer, 'Refresh review')
  await error(peer, /unavailable or expired/)
  await expect(button(peer, 'Download JSON')).toHaveCount(0)
  await expect(peer.getByText(title)).toHaveCount(0)
  await peer.close()
})

test('replace and delete report links, keep private decisions off shared and printed editions', async ({
  page,
  browser,
  browserName,
}) => {
  await draft(page)
  await decide(page, true)
  await click(card(page, 0), 'Change decision')
  await click(card(page, 0), 'Accept')
  const link = await send(page)
  const peer = await browser.newPage()
  await peer.goto(link)
  await click(peer, 'Join review')
  await field(peer, 'Peer reviewer').fill('Peer Two')
  await click(peer, 'Sign report')
  await expect(button(peer, 'Download JSON')).toBeVisible()
  await peer.close()
  await click(page, 'Refresh review')
  await click(page, 'Create report link')
  const old = await field(page, share).inputValue()
  await click(page, 'Replace report link')
  await expect(field(page, share)).not.toHaveValue(old)
  const active = await field(page, share).inputValue()
  await page.getByText('Private review history').click()
  await expect(page.getByText('Private exclusion 2')).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByText('Private exclusion 2')).toBeHidden()
  await expect(field(page, share)).toBeHidden()
  await expect(page.getByText('Approval record', { exact: true })).toBeVisible()
  await page.emulateMedia({ media: 'screen' })
  const reader = await browser.newPage({ viewport: { width: 360, height: 780 } })
  await reader.goto(old)
  await error(reader, /unavailable or expired/)
  await reader.goto(active)
  await expect(button(reader, 'Print report')).toBeVisible()
  await expectPrivateLocation(reader, active)
  await reader.goBack()
  await error(reader, /unavailable or expired/)
  await reader.goForward()
  await expect(button(reader, 'Print report')).toBeVisible()
  await expectPrivateLocation(reader, active)
  await reader.reload()
  await expect(button(reader, 'Print report')).toBeVisible()
  await expectPrivateLocation(reader, active)
  await expect(
    reader.getByText(/Private exclusion|Internal review note|Private review history/),
  ).toHaveCount(0)
  await expect(
    reader.getByText('Reviewers approved 1 finding about this release', { exact: false }),
  ).toBeVisible()
  await expect(button(reader, 'Create report link')).toHaveCount(0)
  await expect(button(reader, 'Delete review')).toHaveCount(0)
  await expect(reader.getByRole('link', { name: 'Reassess' })).toHaveCount(0)
  expect(await reader.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  // Some print engines capture the address for headers before dispatching beforeprint.
  await reader.emulateMedia({ media: 'print' })
  await expect(reader.getByText('Approval record', { exact: true })).toBeVisible()
  await expect(button(reader, 'Print report')).toBeHidden()
  await reader.emulateMedia({ media: null })
  if (browserName === 'chromium') {
    await click(reader, 'Print report')
    const pdf = await reader.pdf({
      displayHeaderFooter: true,
      path: test.info().outputPath('report.pdf'),
    })
    expect(pdf.length).toBeGreaterThan(2000)
  }
  await expectPrivateLocation(reader, active)
  await page.reload()
  await expect(field(page, share)).toHaveCount(0)
  await expect(button(page, 'Revoke report link')).toBeVisible()
  await expireLink(page, 'sharing')
  await reader.reload()
  await error(reader, /unavailable or expired/)
  await click(page, 'Refresh review')
  await click(page, 'Create report link')
  const renewed = await field(page, share).inputValue()
  await reader.goto(renewed)
  await expect(button(reader, 'Print report')).toBeVisible()
  await expectPrivateLocation(reader, renewed)
  await erase(page)
  await reader.reload()
  await error(reader, /unavailable or expired/)
  await expect(button(reader, 'Download JSON')).toHaveCount(0)
  await reader.close()
})

test('report verification recovers from unreadable, incomplete, oversized and invalid reports', async ({
  page,
}) => {
  await page.goto(app.origin)
  await page.getByRole('link', { name: 'Verify report' }).click()
  const picker = field(page, 'Signed report file')
  for (const [value, expected] of [
    ['{not json', /Could not read this file/],
    ['{"report":{}}', /missing a report or signature/],
    ['x'.repeat(385 * 1024), /384 KB/],
    ['{"report":{},"signed":{}}', /Signature invalid/],
  ]) {
    await picker.setInputFiles({
      name: 'report.json',
      mimeType: 'application/json',
      buffer: Buffer.from(value),
    })
    await click(page, 'Verify report')
    await error(page, expected)
    await expect(button(page, 'Download JSON')).toHaveCount(0)
  }
})
