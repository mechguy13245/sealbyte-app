import { test, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launch } from '../scripts/serve.js'

let dir, app
test.use({ actionTimeout: 6000, navigationTimeout: 10000 })
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sb-experience-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  if (dir) await rm(dir, { force: true, recursive: true })
})

const button = (page, name) => page.getByRole('button', { name, exact: true })
const field = (page, name) => page.getByRole('textbox', { name, exact: true })
const title = 'Ledger'.repeat(16) + 'Test'
const revision = '0123456789'.repeat(10)
const source = 'Validation'.repeat(10)
async function openDraft(page) {
  await page.goto(app.origin)
  await field(page, 'Review title').fill(title)
  await field(page, 'Revision').fill(revision)
  await field(page, 'Evidence notes').fill(
    'The release manifest pins build ' +
      revision +
      '.\nAll validation checks passed.\nThe product owner approved this release.',
  )
  await field(page, 'Source name').fill(source)
  await page.getByRole('radio', { name: /Light/ }).check()
  await button(page, 'Run AI review').click()
  await expect(button(page, 'Accept')).toHaveCount(3, { timeout: 20000 })
}

test('keyboard dismissal returns from a source to its decision and cancels deletion', async ({
  page,
  browserName,
}) => {
  await openDraft(page)
  const citation = page.locator('blockquote').first().getByRole('button', { name: source })
  const dialog = page.getByRole('dialog')
  await citation.focus()
  await page.keyboard.press('Enter')
  await expect(dialog.locator('mark')).toContainText(revision)
  await page.keyboard.press('Escape')
  await expect(citation).toBeFocused()
  // WebKit on macOS uses Option-Tab for full keyboard navigation.
  await page.keyboard.press(
    browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab',
  )
  await expect(button(page, 'Accept').first()).toBeFocused()
  const remove = button(page, 'Delete review')
  await remove.focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(remove).toBeFocused()
  await expect(button(page, 'Accept')).toHaveCount(3)
})

async function checkWrapping(page, screen) {
  await page.evaluate(() => document.fonts.ready)
  // Include both sides of the single-column layout breakpoint.
  for (const width of [320, 375, 560, 768, 820, 821, 1024, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    const clipped = await page.evaluate(() => {
      const issues = []
      if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('page')
      for (const el of document.querySelectorAll('a, button, h1, dt, dd, p, strong, span')) {
        const box = el.getBoundingClientRect()
        if (!box.width) continue
        if (
          box.left < -1 ||
          box.right > innerWidth + 1 ||
          (el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        ) {
          issues.push(el.tagName + ' ' + el.innerText.slice(0, 30))
        }
      }
      return issues
    })
    expect(clipped, screen + ' at ' + width + 'px').toEqual([])
  }
}

test('maximum-length identifiers and report proofs fit phone, tablet and desktop layouts', async ({
  page,
  browser,
}) => {
  await openDraft(page)
  await checkWrapping(page, 'Review')
  await page.getByRole('navigation').getByRole('link', { name: 'Review history' }).click()
  const row = page.getByRole('link', { name: new RegExp(title) })
  await expect(row).toBeVisible()
  await checkWrapping(page, 'History')
  await row.click()
  for (let i = 1; i <= 3; i++) {
    await button(page, 'Accept').first().click()
    await expect(button(page, 'Change decision')).toHaveCount(i)
  }
  await field(page, 'Lead reviewer').fill('Lead'.repeat(25))
  await button(page, 'Send for peer review').click()
  const peer = await browser.newPage()
  try {
    await peer.goto(await field(page, 'Peer invitation link').inputValue())
    await button(peer, 'Join review').click()
    await field(peer, 'Peer reviewer').fill('Peer'.repeat(25))
    await button(peer, 'Sign report').click()
    await expect(peer.getByText('Ed25519 signature')).toBeVisible()
    await checkWrapping(peer, 'Signed edition')
  } finally {
    await peer.close()
  }
})

test('losing session access clears stale evidence on refresh, reload and history', async ({ page }) => {
  await openDraft(page)
  await page.context().clearCookies()
  await button(page, 'Refresh review').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByText(title)).toHaveCount(0)
  await expect(page.getByText(source)).toHaveCount(0)
  await expect(button(page, 'Accept')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByText(title)).toHaveCount(0)
  await page.getByRole('navigation').getByRole('link', { name: 'Review history' }).click()
  await expect(page.getByText('No reviews in this session')).toBeVisible()
})
