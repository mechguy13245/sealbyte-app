import { test, expect } from '@playwright/test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launch } from '../scripts/serve.js'

// Both excerpts are from the same public result. This test uses a disposable
// local issuer, three isolated profiles and no external signing or mail.
// https://lists.apache.org/thread/5nf1wnnxwsl85w1t9201fj6z8pk19043
const subject = '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2'
const result = 'With  6 +1 votes (4 binding) the release is approved'
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const click = (scope, name) => button(scope, name).click()
const field = (scope, name) => scope.getByLabel(name, { exact: true })

// Bound each operation independently so a blocked click or download reports its
// location rather than consuming the entire three-profile test deadline.
test.use({ actionTimeout: 12000, navigationTimeout: 15000 })

test('lead and peer resolve a missing release vote, verify both exports and revoke access', async ({
  browser,
  page,
}, info) => {
  test.setTimeout(75000)
  const dir = await mkdtemp(join(tmpdir(), 'sealbyte-journey-'))
  const app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
  const peer = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const reader = await browser.newPage({ viewport: { width: 1366, height: 940 } })
  const faults = []
  for (const tab of [page, peer, reader]) tab.on('pageerror', (err) => faults.push(err.message))
  const capture = (tab, name) =>
    tab.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
  try {
    await page.setViewportSize({ width: 1366, height: 940 })
    await page.goto(app.origin)
    await field(page, 'Evidence notes').fill(subject)
    await expect(field(page, 'Revision')).toHaveValue('53.4.0')
    await expect(field(page, 'Review title')).toHaveValue('Apache Arrow Rust')
    await field(page, 'Review title').fill('Apache Arrow Rust · Local workflow test')
    await page.getByRole('radio', { name: /Light/ }).check()
    await capture(page, '01-intake')
    await click(page, 'Run AI review')
    const approval = page.locator('#finding-approval')
    await expect(approval.getByText('Sign-off unconfirmed')).toBeVisible({ timeout: 20000 })
    await capture(page, '02-findings')
    for (const topic of ['revision', 'validation', 'approval']) {
      const card = page.locator('#finding-' + topic)
      await click(card, 'Accept')
      await expect(button(card, 'Change decision')).toBeVisible()
    }
    await field(page, 'Lead reviewer').fill('Local QA lead')
    await click(page, 'Send for peer review')
    await peer.goto(await field(page, 'Peer invitation link').inputValue())
    await click(peer, 'Join review')
    await field(peer, 'Peer reviewer').fill('Local QA peer')
    await click(peer, 'Return for changes')
    const feedback = 'Please include the binding vote count from the published result.'
    await field(peer, 'Feedback').fill(feedback)
    await click(peer, 'Send feedback')
    await expect(peer.getByRole('heading', { name: 'Changes requested' })).toBeVisible()
    await page.reload()
    await expect(page.getByText(feedback)).toBeVisible()
    await click(approval, 'Add evidence')
    const dialog = page.getByRole('dialog')
    await field(dialog, 'Paste evidence').fill(result)
    await field(dialog, 'Source name (optional)').fill('Published vote result')
    await capture(page, '03-new-evidence')
    await click(dialog, 'Recheck this finding')
    await expect(approval.getByText('Approval recorded')).toBeVisible({ timeout: 15000 })
    await expect(button(page, 'Send for peer review')).toBeDisabled()
    await click(approval, 'Mark as resolved')
    await approval.getByRole('textbox', { name: /Resolution note/ }).fill(result)
    await click(approval, 'Confirm resolution')
    await expect(approval.getByText('Resolved', { exact: true })).toBeVisible()
    await click(page, 'Send for peer review')
    await expect(page.getByRole('heading', { name: 'Awaiting peer review' })).toBeVisible()
    await peer.reload()
    await expect(peer.locator('#finding-approval blockquote p')).toHaveText(result)
    await capture(peer, '04-peer')
    await click(peer, 'Sign report')
    await expect(button(peer, 'Download JSON')).toBeVisible()
    await page.reload()
    await click(page, 'Create report link')
    const link = await field(page, 'Read-only report link').inputValue()
    await reader.goto(link)
    await click(reader, 'Verify signature')
    await expect(reader.getByText(/Signature verified/)).toBeVisible()
    await expect(reader.getByText(feedback)).toHaveCount(0)
    await capture(reader, '05-report')
    for (const format of ['JSON', 'PDF']) {
      const [file] = await Promise.all([
        reader.waitForEvent('download', { timeout: 15000 }),
        click(reader, 'Download ' + format),
      ])
      const data = await readFile(await file.path())
      if (format === 'PDF') {
        expect(data.subarray(0, 5).toString()).toBe('%PDF-')
        await file.saveAs(info.outputPath('local-workflow.pdf'))
      } else {
        const edition = JSON.parse(data.toString())
        expect(edition.report.items.find((item) => item.id === 'approval')).toMatchObject({
          kind: 'supported',
          text: result,
          citations: [{ name: 'Published vote result', quote: result }],
        })
        expect(data.toString()).not.toContain(feedback)
        expect(data.toString()).not.toContain('sbr_')
      }
    }
    await click(page, 'Delete review')
    await click(page.getByRole('dialog'), 'Delete review')
    await expect(page.getByText('No reviews in this session')).toBeVisible()
    await reader.goto(link)
    await expect(reader.getByText(/unavailable or expired/)).toBeVisible()
    await peer.reload()
    await expect(peer.getByRole('alert')).toBeVisible()
    await expect(button(peer, 'Download JSON')).toHaveCount(0)
    expect(faults).toEqual([])
  } finally {
    await Promise.all([peer.close(), reader.close()])
    // The lead profile is still open until Playwright tears down its fixture.
    // Stop only this test's loopback server, including pending browser sockets.
    await new Promise((resolve) => {
      app.server.close(resolve)
      app.server.closeAllConnections()
    })
    await rm(dir, { recursive: true, force: true })
  }
})
