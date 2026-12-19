import { test, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launch } from '../scripts/serve.js'
import { evidenceCases } from './evidence-cases.js'

let app, dir
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sealbyte-evidence-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  await rm(dir, { recursive: true, force: true })
})

const statuses = { S: 'Supported', G: 'Evidence gap', C: 'Conflict' }
for (const [title, revision, expected, evidence] of evidenceCases) {
  test(title, async ({ page }) => {
    await page.goto(app.origin)
    const field = (name) => page.getByRole('textbox', { name, exact: true })
    await field('Review title').fill(title)
    await field('Revision').fill(revision)
    const pasted = typeof evidence === 'string'
    const sources = pasted ? { 'Notes 1': evidence } : evidence
    if (pasted) await field('Evidence notes').fill(evidence)
    else {
      const chooser = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: 'Add files' }).click()
      await (
        await chooser
      ).setFiles(
        Object.entries(sources).map(([name, text]) => ({
          name,
          mimeType: 'text/plain',
          buffer: Buffer.from(text),
        })),
      )
      await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(
        Object.keys(sources).length,
      )
    }
    if (expected.length === 3) await page.getByText('Light', { exact: true }).click()
    await page.getByRole('button', { name: 'Run AI review' }).click()
    if (expected === 'reject') {
      await expect(page.getByRole('alert')).toContainText('No usable release evidence')
      await expect(field('Evidence notes')).toHaveValue(evidence)
      await page.getByRole('link', { name: 'Review history' }).click()
      await expect(page.getByRole('heading', { name: 'No reviews in this session' })).toBeVisible()
      return
    }
    const observations = page.locator('article.observation')
    await expect(observations).toHaveCount(expected.length, { timeout: 20000 })
    await expect(observations.locator('.badge')).toHaveText([...expected].map((code) => statuses[code]))
    if (title === 'Zero of total') {
      await expect(observations.nth(1).locator('.statement')).toContainText('zero passing checks')
      await expect(observations.nth(2).locator('.statement')).toContainText('approval as “false”')
    }
    for (const [index, section] of (await observations.all()).entries()) {
      const quotes = await section.locator('blockquote').all()
      if (expected[index] === 'S') expect(quotes.length).toBeGreaterThan(0)
      if (expected[index] === 'C') expect(quotes.length).toBeGreaterThanOrEqual(2)
      for (const quote of quotes) {
        const name = await quote.getByRole('button').textContent()
        const excerpt = await quote.locator('p').textContent()
        expect(excerpt.trim()).toBeTruthy()
        expect(sources[name]).toContain(excerpt)
      }
    }
  })
}
