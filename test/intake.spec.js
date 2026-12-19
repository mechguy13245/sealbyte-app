import { test, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../scripts/serve.js'

let dir, app
test.use({ actionTimeout: 6500, navigationTimeout: 10000 })
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sealbyte-intake-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  if (dir) await rm(dir, { recursive: true, force: true })
})
test.beforeEach(async ({ page }) => {
  await page.goto(app.origin)
  await expect(box(page, 'Review title')).toBeVisible()
})

const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' })
const box = (scope, name) => scope.getByRole('textbox', { name, exact: true })
const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
const manifest = 'The release manifest pins build R-555 to commit 8bc5a13.'
const validation = 'Regression tests passed for R-555 with 12 checks.'
const approval = 'The release owner approved R-555.'

async function details(page) {
  await box(page, 'Review title').fill('Intake check')
  await box(page, 'Revision').fill('R-555')
}

async function upload(page, ...files) {
  const picker = page.waitForEvent('filechooser')
  await button(page, 'Add files').click()
  await (await picker).setFiles(files)
}

test('keyboard users return from dialogs and can save a note without launching inference', async ({
  page,
}) => {
  const dialog = page.getByRole('dialog')
  for (const opener of ['Private session', 'How it works']) {
    const trigger = button(page, opener)
    await trigger.focus()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
  }
  await details(page)
  await button(page, 'Run AI review').click()
  await expect(page.getByRole('alert')).toContainText('Add release evidence')
  await box(page, 'Evidence notes').fill(manifest)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.keyboard.press('Tab')
  const name = box(page, 'Source name')
  await expect(name).toBeFocused()
  await name.fill('Release record')
  await page.keyboard.press('Enter')
  await expect(button(page, 'Remove Release record')).toBeVisible()
  await expect(box(page, 'Evidence notes')).toBeFocused()
  await page.getByRole('link', { name: 'Review history' }).click()
  await expect(page.getByRole('heading', { name: 'No reviews in this session' })).toBeVisible()
})

test('automatic source names are unique after removal and a manual collision preserves the note', async ({
  page,
}) => {
  const notes = box(page, 'Evidence notes')
  for (const text of [manifest, validation]) {
    await notes.fill(text)
    await button(page, 'Add note').click()
  }
  await button(page, 'Remove Notes 1').click()
  await notes.fill(approval)
  await button(page, 'Add note').click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(button(page, /^Remove Notes /)).toHaveCount(2)
  await expect(button(page, 'Remove Notes 2')).toBeVisible()
  await notes.fill('Revised test schedule.')
  await box(page, 'Source name').fill('notes 2')
  await button(page, 'Add note').click()
  await expect(page.getByRole('alert')).toContainText('distinct name')
  await expect(notes).toHaveValue('Revised test schedule.')
  await box(page, 'Source name').fill('Schedule')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await button(page, 'Add note').click()
  await expect(button(page, 'Remove Schedule')).toBeVisible()
})

test('invalid uploads are atomic and can be retried, even with the same filename', async ({ page }) => {
  const alert = page.getByRole('alert')
  const notes = box(page, 'Evidence notes')
  await notes.fill(manifest)
  await upload(page, file('passing.txt', validation), file('invalid.md', [0xff, 0xfe]))
  await expect(alert).toContainText('UTF-8')
  await expect(button(page, 'Remove passing.txt')).toHaveCount(0)
  await upload(page, file('invalid.md', 'binary\0content'))
  await expect(alert).toContainText('binary data')
  await upload(page, file('invalid.md', '  \n '))
  await expect(alert).toContainText('contain some text')
  await upload(page, file('invalid.md', validation))
  await expect(button(page, 'Remove invalid.md')).toBeVisible()
  await expect(alert).toHaveCount(0)
  await upload(page, file('INVALID.md', validation))
  await expect(alert).toContainText('distinct name')
  await upload(page, file('huge.json', 'a'.repeat(32000)))
  await expect(alert).toContainText('32,000')
  await expect(notes).toHaveValue(manifest)
  await expect(page.getByText('2 / 8 sources')).toBeVisible()
  const extra = Array.from({ length: 7 }, (_, i) => file('attachment-' + i + '.json', '{"record":true}'))
  await upload(page, ...extra)
  await expect(alert).toContainText('eight evidence sources')
  await upload(page, ...extra.slice(1))
  await expect(page.getByText('8 / 8 sources')).toBeVisible()
  await expect(button(page, 'Add files')).toBeDisabled()
  await button(page, 'Add note').click()
  await expect(notes).toHaveCount(0)
  await button(page, 'Remove invalid.md').click()
  await expect(button(page, 'Add files')).toBeEnabled()
  await expect(notes).toHaveValue('')
})

test('edited and dropped sources survive a focused review with highlighted citations on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 660 })
  await details(page)
  const notes = box(page, 'Evidence notes')
  await notes.drop({ files: [file('manifest.MD', manifest), file('check.csv', 'Draft results')] })
  const entry = button(page, /^check\.csv/)
  await entry.click()
  const dialog = page.getByRole('dialog')
  await box(dialog, 'Document text').fill('Discard this edit')
  await button(dialog, 'Close dialog').click()
  await entry.click()
  await expect(box(dialog, 'Document text')).toHaveValue('Draft results')
  await box(dialog, 'Source name').fill('MANIFEST.md')
  await button(dialog, 'Save source').click()
  await expect(dialog.getByRole('alert')).toContainText('distinct name')
  await box(dialog, 'Source name').fill('QA log')
  const log = 'Final test log\n' + validation + '\nRelease meeting on Thursday.'
  await box(dialog, 'Document text').fill(log)
  await button(dialog, 'Save source').click()
  await expect(dialog).toHaveCount(0)
  await expect(entry).toHaveCount(0)
  await notes.fill(approval)
  await box(page, 'Source name').fill('Decision')
  await page.getByRole('radio', { name: /Standard/ }).press('ArrowRight')
  await expect(page.getByRole('radio', { name: /Light/ })).toBeChecked()
  await button(page, 'Run AI review').click()
  await expect(button(page, 'Accept')).toHaveCount(3, { timeout: 18000 })
  const excerpt = button(page.getByRole('article'), 'QA log')
  await excerpt.click()
  await expect(dialog).toContainText('Final test log')
  await expect(dialog).toContainText('Release meeting on Thursday.')
  await expect(dialog.locator('mark')).toHaveText(validation)
  await expect(dialog.locator('mark')).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(excerpt).toBeFocused()
  await page.reload()
  const snapshot = page.getByRole('complementary')
  for (const [name, text] of [
    ['manifest.MD', manifest],
    ['QA log', log],
    ['Decision', approval],
  ]) {
    await button(snapshot, name).click()
    await expect(dialog).toContainText(text)
    await expect(dialog.locator('mark')).toHaveCount(0)
    await button(dialog, 'Close dialog').click()
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

test.describe('touch intake', () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 740 } })

  test('tapping the review depth while typing keeps the target still and selects it on the first tap', async ({
    page,
  }) => {
    await details(page)
    const notes = box(page, 'Evidence notes')
    await notes.fill(manifest)
    const light = page.getByRole('radio', { name: /Light/ })
    await light.scrollIntoViewIfNeeded()
    const position = () => light.evaluate((input) => input.getBoundingClientRect().top + scrollY)
    const before = await position()
    await light.tap()
    expect(await position()).toBeCloseTo(before, 0)
    await expect(light).toBeChecked()
    await notes.tap()
    await expect(notes).toHaveCSS('font-size', '16px')
    await button(page, 'Add note').tap()
    await expect(notes).toBeFocused()
    await page.getByRole('radio', { name: /Standard/ }).tap()
    await expect(page.getByRole('radio', { name: /Standard/ })).toBeChecked()
  })

  test('a rejected source can be corrected and submitted exactly once', async ({ page }) => {
    const run = button(page, 'Run AI review')
    await run.tap()
    await expect(box(page, 'Review title')).toBeFocused()
    await details(page)
    const notes = box(page, 'Evidence notes')
    await notes.fill(validation)
    await box(page, 'Source name').fill('notes.sol')
    await run.tap()
    await expect(page.getByRole('alert')).toContainText('Remove code and credentials')
    await expect(page.getByRole('alert')).toBeInViewport()
    await expect(notes).toHaveValue(validation)
    await box(page, 'Source name').fill('notes.md')
    await button(page, 'Add note').tap()
    await button(page, /^notes\.md/).tap()
    const dialog = page.getByRole('dialog')
    await box(dialog, 'Document text').fill([manifest, validation, approval].join('\n'))
    await button(dialog, 'Save source').tap()
    await page.getByText('Light', { exact: true }).tap()
    await run.tap()
    await expect(button(page, 'Accept')).toHaveCount(3, { timeout: 18000 })
    await page.getByRole('navigation').getByRole('link', { name: 'Review history' }).tap()
    await expect(page.getByRole('heading', { name: 'Review history' })).toBeVisible()
    const saved = page.getByRole('link', { name: /Intake check/ })
    await expect(saved).toHaveCount(1)
    await saved.tap()
    await expect(button(page, 'Accept')).toHaveCount(3)
  })
})
