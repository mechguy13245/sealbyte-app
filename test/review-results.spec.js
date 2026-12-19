import { expect, test } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../scripts/serve.js'

// Verbatim records from sealbyte-public-releases-2026-12-19, kept here for offline CI.
// https://gcc.gnu.org/pipermail/gcc-testresults/2024-July/818517.html
const heading = 'Results for 14.1.0 (Debian 14.1.0-3) testsuite on arm-unknown-linux-gnueabi'
const summary = `=== gcc Summary ===

# of expected passes\t\t170319
# of unexpected failures\t58
# of unexpected successes\t6
# of expected failures\t\t1204
# of unresolved testcases\t24
# of unsupported tests\t\t8782`
// https://lists.apache.org/thread/5nf1wnnxwsl85w1t9201fj6z8pk19043
const subject = '[RESULT][VOTE][RUST] Release Apache Arrow Rust 53.4.0 RC2'
const vote = 'With  6 +1 votes (4 binding) the release is approved'

let dir, app
test.use({ actionTimeout: 7500, navigationTimeout: 10000 })
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sealbyte-results-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  if (dir) await rm(dir, { recursive: true, force: true })
})

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const click = (scope, name) => button(scope, name).click()
const card = (page, index) => page.getByRole('article').nth(index)
const recheck = 'Recheck this finding'
const resolve = 'Mark as resolved'
async function open(page, title, revision, notes) {
  await page.goto(app.origin)
  await page.getByLabel('Review title', { exact: true }).fill(title)
  await page.getByLabel('Revision', { exact: true }).fill(revision)
  await page.getByLabel('Evidence notes', { exact: true }).fill(notes)
  await page.getByRole('radio', { name: /Light/ }).check()
  await click(page, 'Run AI review')
  await expect(button(page, 'Accept')).toHaveCount(3, { timeout: 18000 })
}

test('a GCC result moves from missing evidence to a cited failure and stays unresolved on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await open(page, 'GCC on ARM', '14.1.0', heading)
  const url = page.url()
  const overview = page.getByRole('region', { name: 'Executive overview' })
  const finding = card(page, 1)
  await expect(overview.getByRole('heading', { name: 'Missing evidence' })).toBeVisible()
  await button(overview, 'Validation result missing').press('Enter')
  await expect(finding).toBeFocused()
  await expect(page).toHaveURL(url)
  await click(finding, 'Explain this finding')
  await expect(finding).toContainText('No matching excerpt')
  await expect(button(finding, resolve)).toHaveCount(0)
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await click(finding, 'Copy evidence request')
  const request = finding.getByLabel('Copy the selected request')
  await expect(request).toBeFocused()
  await expect(request).toHaveValue(/14\.1\.0.*Validation\nWhich test run/)
  await expect(request).not.toHaveValue(/arm-unknown/)
  await click(finding, 'Accept')
  await expect(button(finding, 'Change decision')).toBeEnabled()
  await click(finding, 'Add evidence')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  const picker = dialog.getByLabel('Evidence file')
  const file = { mimeType: 'text/plain', buffer: Buffer.from(summary) }
  await picker.setInputFiles({ ...file, name: 'gcc.docx' })
  await click(dialog, recheck)
  await expect(dialog.getByRole('alert')).toContainText('TXT, MD, CSV, JSON or PDF')
  // A text file renamed to .pdf is read as a PDF and refused without crashing the dialog.
  await picker.setInputFiles({ ...file, name: 'gcc.pdf' })
  await click(dialog, recheck)
  await expect(dialog.getByRole('alert')).toContainText('Check that it is a valid PDF')
  await picker.setInputFiles({ ...file, name: 'gcc Summary.txt' })
  await click(dialog, recheck)
  await expect(finding).toBeFocused()
  await expect(finding).toContainText('One decision needs review again.')
  await expect(finding).toContainText('58 unexpected failures')
  await expect(button(finding, resolve)).toHaveCount(0)
  await expect(overview.locator('.attention')).toContainText('Unexpected test failures')
  await expect(overview.locator('.missing')).toContainText('Sign-off unconfirmed')
  await expect(overview.locator('.supported')).toContainText('Revision referenced')
  await click(finding, 'gcc Summary.txt')
  expect(await dialog.locator('mark').textContent()).toBe(summary)
  await page.keyboard.press('Escape')
  await expect(button(finding, 'gcc Summary.txt')).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await click(finding, 'Back to overview')
  await expect(overview).toBeFocused()
})

test('a pasted Arrow vote can resolve a supported finding without disturbing other decisions', async ({
  page,
}) => {
  await open(page, 'Apache Arrow Rust', '53.4.0', subject)
  const identity = card(page, 0)
  const approval = card(page, 2)
  await click(identity, 'Accept')
  await expect(button(identity, 'Change decision')).toBeEnabled()
  await expect(button(approval, resolve)).toHaveCount(0)
  await click(approval, 'Add evidence')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Paste evidence').fill(vote)
  await dialog.getByLabel('Source name (optional)').fill('Vote result')
  const sent = page.waitForRequest((request) => request.postDataJSON()?.action === 'recheck')
  await click(dialog, recheck)
  const payload = (await sent).postDataJSON()
  expect(payload).toMatchObject({
    observationId: 'approval',
    document: { name: 'Vote result', text: vote },
  })
  expect(payload).not.toHaveProperty('allowExternal')
  await expect(button(approval, resolve)).toBeEnabled()
  await expect(approval.locator('blockquote p')).toHaveText(vote)
  await expect(identity.getByText('Accepted')).toBeVisible()
  await click(approval, resolve)
  await click(approval, 'Confirm resolution')
  const note = approval.getByLabel('Resolution note')
  await expect(note).toBeFocused()
  await note.fill(vote)
  await expect(button(identity, recheck)).toBeDisabled()
  await click(approval, 'Confirm resolution')
  await expect(approval.getByText('Resolved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(approval.getByText('Resolved', { exact: true })).toBeVisible()
  await click(approval, recheck)
  await click(dialog, recheck)
  await expect(button(approval, resolve)).toBeEnabled()
  await expect(identity.getByText('Accepted')).toBeVisible()
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(violations).toEqual([])
})

for (const reasoning of [false, true]) {
  test(`external recheck requires fresh consent after changes and failures (critique=${reasoning})`, async ({
    page,
  }) => {
    await open(page, 'Apache Arrow Rust', '53.4.0', subject)
    // Keep the real local findings. Simulate the optional mode without a provider or API key.
    const sent = []
    await page.route('**/api/work', async (route) => {
      const body = route.request().postDataJSON()
      if (body.action === 'recheck') {
        sent.push(body)
        return route.fulfill({ status: 503, json: { error: 'Recheck failed.' } })
      }
      if (body.action !== 'get') return route.continue()
      const { record } = await (await route.fetch()).json()
      Object.assign(record, { allowExternal: true, reasoning, gateway: 'Mastra', editor: 'test/model' })
      Object.assign(record.analysis.metrics, { generated: true, excerpts: 1, reviewed: 1, rejected: 0 })
      if (reasoning)
        Object.assign(record.analysis.observations[0], {
          rationale: 'The selected identifier occurs in the cited passage.',
          caveat: 'A matching identifier alone cannot establish what was deployed.',
        })
      await route.fulfill({ json: { record } })
    })
    await page.reload()
    await click(card(page, 0), 'Explain this finding')
    await expect(card(page, 0).getByText('Model critique')).toHaveCount(reasoning ? 1 : 0)
    await click(card(page, 2), 'Add evidence')
    const dialog = page.getByRole('dialog')
    const consent = dialog.getByRole('checkbox')
    await expect(consent).toHaveAccessibleName(
      reasoning ? /External evidence review with critique/ : /External excerpt selection/,
    )
    await expect(consent).toHaveAccessibleName(/test\/model via Mastra Gateway/)
    await expect(consent).not.toBeChecked()
    await expect(button(dialog, recheck)).toBeDisabled()
    await consent.check()
    await dialog.getByLabel('Paste evidence').fill(vote)
    await expect(consent).not.toBeChecked()
    await consent.check()
    await click(dialog, recheck)
    await expect(dialog.getByRole('alert')).toContainText('Recheck failed')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      allowExternal: true,
      observationId: 'approval',
      document: { text: vote },
    })
    await expect(dialog.getByLabel('Paste evidence')).toHaveValue(vote)
    await expect(consent).not.toBeChecked()
    await click(dialog, 'Cancel')
    await click(card(page, 2), recheck)
    await expect(consent).not.toBeChecked()
    await expect(button(dialog, recheck)).toBeDisabled()
  })
}

test('only a lead with a current citation can resolve a finding', async ({ page }) => {
  await open(page, 'Apache Arrow Rust', '53.4.0', subject + '\n' + vote)
  await expect(button(card(page, 2), resolve)).toBeEnabled()
  // Model a stale tab and a read-only peer separately. Neither should offer a resolution.
  let peer = false
  await page.route('**/api/work', async (route) => {
    if (route.request().postDataJSON().action !== 'get') return route.continue()
    const { record } = await (await route.fetch()).json()
    if (peer) Object.assign(record, { role: 'peer', status: 'peer' })
    else record.documents[0].text = subject
    return route.fulfill({ json: { record } })
  })
  await click(page, 'Refresh review')
  await expect(card(page, 2)).toContainText('no longer matches the source')
  await expect(button(card(page, 2), resolve)).toHaveCount(0)
  peer = true
  await click(page, 'Refresh review')
  await expect(button(page, 'Sign report')).toBeVisible()
  await expect(card(page, 2).locator('blockquote p')).toHaveText(vote)
  for (const action of [resolve, recheck, 'Add evidence', 'Accept']) {
    await expect(button(page, action)).toHaveCount(0)
  }
})
