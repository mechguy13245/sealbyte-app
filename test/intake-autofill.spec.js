import { expect, test } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../scripts/serve.js'

// Original release and audit headings from sealbyte-public-releases-2026-12-19.
// https://kubernetes.io/blog/2024/04/17/kubernetes-v1-30-release/
// https://www.openzeppelin.com/news/uniswap-v4-core-audit
const notes = 'Announcing the release of Kubernetes v1.30: Uwubernetes, the cutest release!'
const audit = 'We audited the Uniswap/v4-core repository at commit d5d4957.'
const editor = 'anthropic/claude-sonnet-5.5'
let app, dir

test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sealbyte-intake-hints-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  if (dir) await rm(dir, { recursive: true, force: true })
})

const button = (page, name) => page.getByRole('button', { name, exact: true })
const field = (page, name) => page.getByRole('textbox', { name, exact: true })
const selector = (page) => page.getByRole('checkbox', { name: /External excerpt selection/ })
const review = (page) => page.getByRole('checkbox', { name: /AI evidence review/ })

async function open(page, gateway = 'Mastra') {
  // Intercept every submission. Never invoke an external service in these tests.
  const submissions = []
  await page.route('**/api/work', async (route) => {
    const body = route.request().postDataJSON()
    if (body.action === 'list') {
      const response = await route.fetch()
      return route.fulfill({
        response,
        json: { ...(await response.json()), generationAvailable: true, generator: editor, gateway },
      })
    }
    submissions.push(body)
    return route.fulfill({ status: 400, json: { error: 'Review paused' } })
  })
  await page.goto(app.origin)
  return submissions
}

test('pastes and file edits update suggestions while manual corrections stay put', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 660 })
  await open(page)
  const title = field(page, 'Review title')
  const revision = field(page, 'Revision')
  const evidence = field(page, 'Evidence notes')
  await evidence.fill(notes)
  await expect(title).toHaveValue('Kubernetes')
  await expect(revision).toHaveValue('v1.30')
  await expect(title).toHaveAccessibleDescription(/Notes 1 · line 1/)
  await expect(page.getByRole('combobox')).toContainText('Auto · Release notes')
  await page
    .getByLabel('Evidence files')
    .setInputFiles({ name: 'Scope.txt', mimeType: 'text/plain', buffer: Buffer.from(audit) })
  await expect(page.getByRole('button', { name: /^Scope.txt/ })).toContainText('Audit scope')
  await expect(title).toHaveValue('')
  await expect(revision).toHaveValue('')
  await page.getByRole('button', { name: /^d5d4957/ }).press('Enter')
  await expect(revision).toBeFocused()
  await expect(revision).toHaveValue('d5d4957')
  await title.fill('Kubernetes release')
  await button(page, 'Remove Scope.txt').click()
  await expect(title).toHaveValue('Kubernetes release')
  await expect(revision).toHaveValue('d5d4957')
  await button(page, 'Use v1.30').click()
  await button(page, 'Use Kubernetes').click()
  await button(page, 'Add note').click()
  await page.getByRole('button', { name: /^Notes 1/ }).click()
  const dialog = page.getByRole('dialog')
  await field(dialog, 'Document text').fill(audit)
  await field(dialog, 'Source name').fill('Scope')
  await button(dialog, 'Save source').click()
  await expect(title).toHaveValue('Uniswap/v4-core')
  await expect(revision).toHaveValue('d5d4957')
  await expect(revision).toHaveAccessibleDescription(/Scope · line 1/)
  await expect(page.getByRole('button', { name: /^Scope/ })).toContainText('Audit scope')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await button(page, 'Clear draft').press('Enter')
  await button(dialog, 'Cancel').click()
  await expect(button(page, 'Clear draft')).toBeFocused()
  await button(page, 'Clear draft').press('Enter')
  await button(dialog, 'Clear draft').click()
  await expect(evidence).toBeFocused()
  await expect(revision).toHaveValue('')
  await expect(title).toHaveValue('')
  await expect(button(page, 'Remove Scope')).toHaveCount(0)
})

test('Mastra review needs a separate opt-in each time and leaves the source intact', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const submissions = await open(page)
  await field(page, 'Evidence notes').fill(notes)
  await page.getByRole('combobox').selectOption('Other')
  await expect(review(page)).toHaveCount(0)
  await selector(page).check()
  await expect(review(page)).not.toBeChecked()
  await expect(review(page)).toHaveAccessibleName(
    /across sources.*Mastra Gateway.*cited explanations.*check conclusions/,
  )
  await review(page).check()
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(violations.map((v) => v.id)).toEqual([])
  await button(page, 'Run AI review').click()
  await expect(page.getByRole('alert')).toContainText('Review paused')
  expect(submissions[0]).toMatchObject({
    title: 'Kubernetes',
    revision: 'v1.30',
    allowExternal: true,
    gateway: 'Mastra',
    editor,
    reasoning: true,
  })
  expect(submissions[0].documents).toEqual([{ name: 'Notes 1', text: notes }])
  await selector(page).uncheck()
  await expect(review(page)).toHaveCount(0)
  await selector(page).check()
  await expect(review(page)).not.toBeChecked()
  await button(page, 'Run AI review').click()
  await expect(page.getByRole('alert')).toContainText('Review paused')
  expect(submissions[1]).not.toHaveProperty('reasoning')
  await review(page).check()
  await page.getByRole('link', { name: 'Review history' }).click()
  await expect(page.getByRole('heading', { name: 'Review history' })).toBeVisible()
  await page.goBack()
  await expect(field(page, 'Evidence notes')).toHaveValue(notes)
  await expect(selector(page)).not.toBeChecked()
  await selector(page).check()
  await expect(review(page)).not.toBeChecked()
  await review(page).check()
  await button(page, 'Clear draft').click()
  await button(page.getByRole('dialog'), 'Clear draft').click()
  await expect(selector(page)).not.toBeChecked()
  await expect(review(page)).toHaveCount(0)
})

test('other gateways never offer or request AI evidence review', async ({ page }) => {
  const submissions = await open(page, null)
  await field(page, 'Evidence notes').fill(audit)
  await selector(page).check()
  await expect(review(page)).toHaveCount(0)
  await button(page, 'Run AI review').click()
  await expect(page.getByRole('alert')).toContainText('Review paused')
  expect(submissions[0].allowExternal).toBe(true)
  expect(submissions[0]).not.toHaveProperty('reasoning')
})
