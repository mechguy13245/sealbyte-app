import { test, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../scripts/serve.js'

const editor = 'anthropic/claude-sonnet-5.5'
let app, dir
test.use({ viewport: { width: 320, height: 660 } })
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sealbyte-consent-'))
  app = await launch({
    PORT: '0',
    SEALBYTE_DIR: dir,
    MASTRA_GATEWAY_API_KEY: 'test-only',
    MASTRA_PROJECT_ID: '307d77a8-31fa-4be5-8ae5-12d8f5af60ee',
    MASTRA_MODEL: editor,
  })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  if (dir) await rm(dir, { recursive: true, force: true })
})
test.beforeEach(async ({ page }) => {
  await page.goto(app.origin)
  await page.getByLabel('Review title').fill('Consent check')
  await page.getByLabel('Revision').fill('R-555')
  await page.getByLabel('Evidence notes').fill('The release owner approved R-555.')
})

const consent = (page) => page.getByRole('checkbox', { name: /External excerpt selection/ })

async function submit(page, result) {
  let input, record
  // Exercise real session and creation logic, but never run provider inference.
  await page.route('**/api/work', async (route) => {
    const payload = route.request().postDataJSON()
    if (payload.action === 'create') {
      input = payload
      const response = await route.fetch()
      record = (await response.json()).record
      return route.fulfill({ response })
    }
    if (payload.action === 'run') return route.fulfill({ json: { record: { ...record, ...result } } })
    return route.continue()
  })
  await page.getByRole('button', { name: 'Run AI review' }).click()
  await expect(page.getByText('Evidence snapshot')).toBeVisible()
  return input
}

test('Mastra sharing is optional and a failed run can only switch to built-in with a new review', async ({
  page,
}) => {
  await expect(consent(page)).not.toBeChecked()
  await expect(consent(page)).toHaveAccessibleName(/optional.*candidate excerpts.*Mastra Gateway/)
  await expect(consent(page)).toHaveAccessibleName(new RegExp(editor))
  await expect(page.getByText(/Evidence stays on SealByte/)).toBeVisible()
  await consent(page).check()
  await expect(page.getByText(/Evidence stays on SealByte/)).toHaveCount(0)
  const payload = await submit(page, { status: 'failed', error: 'Excerpt selection failed.' })
  expect(payload).toMatchObject({ allowExternal: true, gateway: 'Mastra', editor })
  await expect(page.getByRole('button', { name: 'Retry with external selection' })).toBeVisible()
  await page.getByRole('link', { name: 'Start a new built-in review' }).click()
  await expect(consent(page)).not.toBeChecked()
  await expect(page.getByLabel('Evidence notes')).toHaveValue('')
})

for (const generated of [true, false]) {
  test(`review shows whether Mastra selected an excerpt (generated=${generated})`, async ({ page }) => {
    await consent(page).check()
    await submit(page, {
      status: 'review',
      analysis: {
        observations: [],
        metrics: { generated, model: 'Built-in', durationMs: 100, passages: 2 },
      },
    })
    const sidebar = page.getByRole('complementary')
    await expect(sidebar.getByText(generated ? 'Used' : 'No competing excerpts')).toBeVisible()
    await expect(sidebar.getByText(editor + ' via Mastra Gateway')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  })
}

test('withdrawing consent omits the external editor and gateway', async ({ page }) => {
  await consent(page).check()
  await consent(page).uncheck()
  const payload = await submit(page, { status: 'queued' })
  expect(payload.allowExternal).toBe(false)
  expect(payload).not.toHaveProperty('gateway')
  expect(payload).not.toHaveProperty('editor')
  await expect(page.getByText('External excerpt selection')).toHaveCount(0)
})
