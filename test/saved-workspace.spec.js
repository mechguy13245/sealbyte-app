import { expect, test } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../scripts/serve.js'

// Subject and result from https://lists.apache.org/thread/5nf1wnnxwsl85w1t9201fj6z8pk19043
const subject = '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2'
const vote = 'With  6 +1 votes (4 binding) the release is approved'
const btn = (page, name) => page.getByRole('button', { name, exact: true })
const notes = (page) => page.getByRole('textbox', { name: 'Evidence notes' })
test.use({ actionTimeout: 7500 })
let dir, app
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sb-save-ui-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  if (dir) await rm(dir, { recursive: true, force: true })
})
async function enable(page) {
  await page.goto(app.origin)
  await notes(page).fill(subject)
  await btn(page, 'Private session').click()
  await btn(page, 'Save workspace').click()
  const key = await page.getByLabel('Recovery key', { exact: true }).inputValue()
  expect(key.startsWith('sbr_')).toBe(true)
  await btn(page, 'I saved my key').click()
  await expect(btn(page, 'My workspace')).toBeVisible()
  await expect(notes(page)).toHaveValue(subject)
  return key
}
test('save a real draft, restore on another device, search, filter and permanently remove it', async ({
  browser,
  page,
}) => {
  test.setTimeout(60000)
  await page.setViewportSize({ width: 360, height: 780 })
  const key = await enable(page)
  await notes(page).fill(subject + '\n' + vote)
  await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(notes(page)).toHaveValue(subject + '\n' + vote)
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  await btn(page, 'My workspace').click()
  await btn(page, 'Sign out').click()
  await expect(btn(page, 'Private session')).toBeVisible()
  await expect(notes(page)).toHaveValue('')
  const other = await browser.newPage({ viewport: { width: 320, height: 740 } })
  try {
    await other.goto(app.origin)
    await expect(notes(other)).toBeVisible()
    await btn(other, 'Private session').click()
    await btn(other, 'Use a recovery key').click()
    await other.getByLabel('Recovery key', { exact: true }).fill(key)
    await btn(other, 'Open workspace').click()
    await expect(btn(other, 'My workspace')).toBeVisible()
    await other.getByRole('navigation').getByRole('link', { name: 'New review' }).click()
    await expect(notes(other)).toHaveValue(subject + '\n' + vote)
    await btn(other, 'Run AI review').click()
    await expect(other.getByRole('heading', { name: 'Approval recorded' })).toBeVisible({
      timeout: 15000,
    })
    await other.getByRole('navigation').getByRole('link', { name: 'Review history' }).click()
    const search = other.getByRole('searchbox', { name: 'Search reviews' })
    await search.fill('53.4.0')
    await expect(other.locator('.archive-row')).toHaveCount(1)
    await other.getByRole('combobox', { name: 'Review status' }).selectOption('signed')
    await expect(other.getByText('No matching reviews')).toBeVisible()
    await btn(other, 'Clear filters').click()
    await expect(other.locator('.archive-row')).toHaveCount(1)
    expect(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await other.locator('.archive-row').click()
    await btn(other, 'Delete review').click()
    await btn(other.getByRole('dialog'), 'Delete review').click()
    await expect(other.getByText('No reviews in this session')).toBeVisible()
    await other.goto(app.origin)
    await expect(notes(other)).toHaveValue('')
  } finally {
    await other.close()
  }
})
test('a concurrent edit never overwrites the saved draft and clear survives reload', async ({
  page,
  context,
}) => {
  await enable(page)
  const other = await context.newPage()
  await other.goto(app.origin)
  await expect(notes(other)).toHaveValue(subject)
  await notes(page).fill(subject + '\n' + vote)
  await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
  await notes(other).fill(vote)
  await expect(other.getByText(/draft changed in another tab/i)).toBeVisible()
  other.once('dialog', (d) => d.accept())
  await btn(other, 'Load saved copy').click()
  await expect(notes(other)).toHaveValue(subject + '\n' + vote)
  await btn(other, 'Clear draft').click()
  await btn(other.getByRole('dialog'), 'Clear draft').click()
  await expect(other.locator('.sync-status')).toHaveCount(0)
  await other.reload()
  await expect(notes(other)).toHaveValue('')
  await btn(other, 'My workspace').click()
  const scan = await new AxeBuilder({ page: other }).include('dialog').analyze()
  expect(scan.violations.map((v) => v.id)).toEqual([])
})

test('recover a lost save response, then explicitly discard an offline edit on sign-out', async ({
  page,
}) => {
  await enable(page)
  let offline = false,
    attempted = false
  await page.route('**/api/work', async (route) => {
    if (route.request().postDataJSON()?.action !== 'saveDraft') return route.continue()
    if (offline) return route.abort()
    if (attempted) return route.continue()
    attempted = true
    await route.fetch()
    return route.abort()
  })
  await notes(page).fill(subject + '\n' + vote)
  await btn(page, 'Retry save').click()
  await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(notes(page)).toHaveValue(subject + '\n' + vote)
  offline = true
  await notes(page).fill(subject)
  await expect(btn(page, 'Retry save')).toBeVisible()
  await btn(page, 'My workspace').click()
  page.once('dialog', (dialog) => dialog.dismiss())
  await btn(page, 'Sign out').click()
  await expect(btn(page, 'Sign out')).toBeEnabled()
  await expect(notes(page)).toHaveValue(subject)
  page.once('dialog', (dialog) => dialog.accept())
  await btn(page, 'Sign out').click()
  await expect(btn(page, 'Private session')).toBeVisible()
  await expect(notes(page)).toHaveValue('')
})

test('the user can cancel sign-out before a reviewer edit is discarded', async ({ page }) => {
  await enable(page)
  await btn(page, 'Run AI review').click()
  await expect(btn(page, 'Edit').first()).toBeVisible({ timeout: 20000 })
  await btn(page, 'Edit').first().click()
  await page.getByRole('textbox', { name: /Edited observation/ }).fill(subject)
  await btn(page, 'My workspace').click()
  let exits = 0
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.postDataJSON()?.action === 'signOut') exits++
  })
  page.once('dialog', (d) => d.dismiss())
  await btn(page, 'Sign out').click()
  await expect(btn(page, 'Sign out')).toBeEnabled()
  expect(exits).toBe(0)
  page.once('dialog', (d) => d.accept())
  await btn(page, 'Sign out').click()
  await expect(btn(page, 'Private session')).toBeVisible()
  expect(exits).toBe(1)
  await expect(notes(page)).toHaveValue('')
})
