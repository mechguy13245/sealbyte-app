import { test, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../scripts/serve.js'

let dir, app
test.use({ actionTimeout: 6500, navigationTimeout: 10000 })
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sealbyte-intake-journey-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  if (dir) await rm(dir, { recursive: true, force: true })
})
test.beforeEach(async ({ page }) => {
  await page.goto(app.origin)
  await field(page, 'Review title').fill('Payroll release')
  await field(page, 'Revision').fill('R-328')
})

const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' })
const field = (scope, name) => scope.getByRole('textbox', { name, exact: true })
const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
const results = 'Validation passed all 21 checks on R-328.'
const history = (page) => page.getByRole('navigation').getByRole('link', { name: 'Review history' })
const entry = (page) => button(page, /^checks\.md/)

async function attach(page, ...files) {
  const picker = page.waitForEvent('filechooser')
  await button(page, 'Add files').click()
  await (await picker).setFiles(files)
}

test('editing a long paste keeps the last line until the reviewer shortens it', async ({ page }) => {
  await attach(page, file('checks.md', results))
  const source = entry(page)
  await expect(source).toBeFocused()
  await source.press('Enter')
  const editor = page.getByRole('dialog')
  const text = field(editor, 'Document text')
  const suffix = '\nFinal run failed.'
  const pasted = results.padEnd(32000, ' ') + suffix
  await text.focus()
  await text.selectText()
  await page.keyboard.insertText(pasted)
  await button(editor, 'Save source').click()
  const problem = editor.getByRole('alert')
  await expect(problem).toContainText('32,000')
  await expect(problem).toBeFocused()
  await expect(text).toHaveValue(pasted)

  const corrected = results.padEnd(32000 - suffix.length, ' ') + suffix
  await text.fill(corrected)
  await button(editor, 'Save source').click()
  await expect(source).toBeFocused()
  await source.press('Enter')
  await expect(text).toHaveValue(corrected)
  await page.keyboard.press('Escape')
  await expect(source).toBeFocused()
})

test('long release identifiers and source names stay intact for correction', async ({ page }) => {
  const revision = field(page, 'Revision')
  const long = 'release-'.padEnd(99, 'a') + '-2'
  await revision.fill('')
  await page.keyboard.insertText(long)
  await field(page, 'Evidence notes').fill(results)
  const issue = page.getByRole('alert')
  await button(page, 'Run AI review').click()
  await expect(issue).toContainText('100 characters')
  await expect(revision).toHaveValue(long)
  await revision.fill('R-328')
  const name = field(page, 'Source name')
  await name.focus()
  await page.keyboard.insertText(long)
  await name.press('Enter')
  await expect(issue).toContainText('100 characters')
  await expect(name).toHaveValue(long)
  await name.fill('Validation')
  await name.press('Enter')
  await expect(button(page, 'Remove Validation')).toBeVisible()
})

test('a pending automatic name follows edits and focus remains on evidence at the eight-source limit', async ({
  page,
}) => {
  await attach(
    page,
    file('checks.md', results),
    ...Array.from({ length: 6 }, (_, i) => file('report-' + i + '.txt', 'Test report ' + i)),
  )
  await expect(entry(page)).toBeVisible()
  const notes = field(page, 'Evidence notes')
  await notes.fill('The release owner approved R-328.')
  const source = field(page, 'Source name')
  await expect(source).toHaveAttribute('placeholder', 'Notes 1')
  await entry(page).click()
  const editor = page.getByRole('dialog')
  await field(editor, 'Source name').fill('Notes 1')
  await button(editor, 'Save source').click()
  await expect(source).toHaveAttribute('placeholder', 'Notes 2')
  await source.press('Enter')
  await expect(button(page, /^Notes 2/)).toBeFocused()
  await expect(notes).toHaveCount(0)
  await button(page, 'Remove Notes 2').press('Enter')
  await expect(notes).toBeFocused()
  await expect(button(page, 'Remove Notes 1')).toBeVisible()
})

test('an unsupported control character identifies the file and preserves the pending note', async ({
  page,
}) => {
  const notes = field(page, 'Evidence notes')
  await notes.focus()
  await page.keyboard.insertText('Release R-328\nReviewed by QA')
  await attach(page, file('checks.md', results), file('minutes.txt', 'First page\fDecision'))
  const issue = page.getByRole('alert')
  await expect(issue).toContainText('control characters')
  await expect(issue).toContainText('minutes.txt')
  await expect(entry(page)).toHaveCount(0)
  await expect(notes).toHaveValue('Release R-328\nReviewed by QA')
  await attach(page, file('checks.md', results), file('minutes.txt', 'First page\r\nDecision\tApproved'))
  await expect(page.getByText('3 / 8 sources')).toBeVisible()
  await expect(issue).toHaveCount(0)
})

test('Back restores the draft in this tab without remembering external sharing consent', async ({
  page,
}) => {
  // Make the optional choice visible, without configuring or contacting an external model.
  await page.route('**/api/work', async (route) => {
    if (route.request().postDataJSON().action !== 'list') return route.abort()
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), generationAvailable: true } })
  })
  await page.reload()
  const notes = field(page, 'Evidence notes')
  const consent = page.getByRole('checkbox', { name: /External excerpt selection/ })
  await field(page, 'Review title').fill('June release')
  await field(page, 'Revision').fill('R-328')
  await attach(page, file('checks.md', results))
  await expect(entry(page)).toBeVisible()
  await notes.fill('Release owner approved.')
  await field(page, 'Source name').fill('Sign-off')
  await page.getByRole('radio', { name: /Light/ }).check()
  await consent.check()
  await history(page).click()
  await expect(page.getByRole('heading', { name: 'No reviews in this session' })).toBeVisible()
  await page.goBack()
  await expect(field(page, 'Review title')).toHaveValue('June release')
  await expect(field(page, 'Revision')).toHaveValue('R-328')
  await expect(entry(page)).toBeVisible()
  await expect(notes).toHaveValue('Release owner approved.')
  await expect(field(page, 'Source name')).toHaveValue('Sign-off')
  await expect(page.getByRole('radio', { name: /Light/ })).toBeChecked()
  await expect(consent).not.toBeChecked()
  await page.reload()
  await expect(notes).toHaveValue('')
  await expect(entry(page)).toHaveCount(0)
})

test('a slow save locks its fields and cannot redirect a later draft', async ({ page }) => {
  const gate = Promise.withResolvers()
  let saved
  await page.route('**/api/work', async (route) => {
    if (route.request().postDataJSON().action === 'create') await gate.promise
    return route.continue()
  })
  const notes = field(page, 'Evidence notes')
  await notes.fill(results)
  await button(page, 'Run AI review').click()
  try {
    await expect(button(page, /Saving evidence/)).toBeVisible()
    for (const name of ['Review title', 'Revision', 'Evidence notes', 'Source name']) {
      await expect(field(page, name)).toBeDisabled()
    }
    await expect(page.getByRole('radio', { name: /Light/ })).toBeDisabled()
    await history(page).click()
    await expect(page.getByRole('heading', { name: 'Review history' })).toBeVisible()
    await page.goBack()
    await notes.fill('New evidence for the next release.')
    saved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/work') && response.request().postDataJSON().action === 'create',
    )
  } finally {
    gate.resolve()
  }
  const response = await saved
  expect(response.ok()).toBe(true)
  await response.finished()
  await expect(page.getByRole('heading', { name: 'New AI review' })).toBeVisible()
  await history(page).click()
  await expect(page.getByRole('link', { name: /Payroll release/ })).toBeVisible()
  await page.goBack()
  await expect(notes).toHaveValue('New evidence for the next release.')
})

test('retrying after a lost save response uses one review, even after checking history', async ({
  page,
}) => {
  let saves = 0
  await page.route('**/api/work', async (route) => {
    if (route.request().postDataJSON().action === 'create' && ++saves === 1) {
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      return route.abort('connectionfailed')
    }
    return route.continue()
  })
  const notes = field(page, 'Evidence notes')
  await notes.fill(results)
  await page.getByRole('radio', { name: /Light/ }).check()
  const run = button(page, 'Run AI review')
  await run.click()
  await expect(page.getByRole('alert')).toContainText('Connection interrupted')
  await history(page).click()
  const record = page.getByRole('link', { name: /Payroll release/ })
  await expect(record).toHaveCount(1)
  const destination = await record.getAttribute('href')
  await page.goBack()
  await expect(notes).toHaveValue(results)
  await run.click()
  await expect(button(page, 'Accept')).toHaveCount(3, { timeout: 18000 })
  expect(new URL(page.url()).hash).toBe(destination)
  expect(saves).toBe(2)
  await history(page).click()
  await expect(record).toHaveCount(1)
  await page.getByRole('navigation').getByRole('link', { name: 'New review' }).click()
  await expect(notes).toHaveValue('')
  await expect(field(page, 'Review title')).toHaveValue('')
})

test('changing the evidence after a lost response starts a separate review', async ({ page }) => {
  await page.route('**/api/work', async (route) => {
    if (route.request().postDataJSON().action !== 'create') return route.continue()
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    return route.abort('connectionfailed')
  })
  const notes = field(page, 'Evidence notes')
  for (const text of [results, results + '\nThe release owner approved R-328.']) {
    await notes.fill(text)
    await button(page, 'Run AI review').click()
    await expect(page.getByRole('alert')).toContainText('Connection interrupted')
    await expect(notes).toHaveValue(text)
  }
  await history(page).click()
  await expect(page.getByRole('link', { name: /Payroll release/ })).toHaveCount(2)
})
