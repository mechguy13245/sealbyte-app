import { test, expect } from '@playwright/test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../scripts/serve.js'

let app, dir
test.use({ actionTimeout: 7000, navigationTimeout: 10000 })
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sealbyte-reviewers-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  if (dir) await rm(dir, { recursive: true, force: true })
})

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const click = (scope, name) => button(scope, name).click()
const field = (scope, name) => scope.getByLabel(name, { exact: true })
const card = (page, index) => page.getByRole('article').nth(index)
const submit = 'Send for peer review'
const title = 'Payments rollout'
const revision = 'r2026.12'
const edited = 'The manifest identifies r2026.12. Deployment is still unconfirmed.'

async function openDraft(page) {
  await page.goto(app.origin)
  await field(page, 'Review title').fill(title)
  await field(page, 'Revision').fill(revision)
  await field(page, 'Evidence notes').fill(
    'The build manifest identifies release r2026.12.\nAll checks passed for r2026.12.\nThe release manager approved r2026.12.',
  )
  await page.getByRole('radio', { name: /Light/ }).check()
  await click(page, 'Run AI review')
  await expect(button(page, 'Accept')).toHaveCount(3, { timeout: 20000 })
}

async function joinPeer(page, peer) {
  for (let i = 0; i < 3; i++) {
    await click(card(page, i), 'Accept')
    await expect(button(card(page, i), 'Change decision')).toBeVisible()
  }
  await field(page, 'Lead reviewer').fill('Pat Lead')
  await click(page, submit)
  await peer.goto(await field(page, 'Peer invitation link').inputValue())
  await click(peer, 'Join review')
  await expect(button(peer, 'Sign report')).toBeVisible()
}

async function resubmit(page) {
  await click(page, submit)
  await expect(page.getByRole('heading', { name: 'Awaiting peer review' })).toBeVisible()
  await expect(field(page, 'Peer invitation link')).toHaveCount(0)
}

// Hold the real response until we have inspected the form in its pending state.
async function saveSlowly(page, name, fields) {
  const release = Promise.withResolvers()
  await page.route(
    '**/api/work',
    async (route) => {
      const response = await route.fetch()
      await release.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  try {
    await click(page, name)
    await expect(button(page, name)).toBeDisabled()
    for (const label of fields) await expect(field(page, label)).not.toBeEditable()
  } finally {
    release.resolve()
  }
}

test('a lead can review an edit alongside the original before explicitly restoring the AI draft', async ({
  page,
}) => {
  await openDraft(page)
  const first = card(page, 0)
  await click(first, 'Edit')
  const input = field(first, 'Edited observation')
  const original = await input.inputValue()
  await input.fill(edited)
  await saveSlowly(page, 'Save edit', ['Edited observation'])
  await expect(first.getByText(edited)).toBeVisible()
  await page.reload()
  await click(first, 'Change decision')
  await expect(first.getByText(edited)).toBeVisible()
  await expect(first.getByText(original)).toBeVisible()
  await expect(button(first, 'Accept')).toHaveCount(0)
  await click(first, 'Cancel')
  await expect(first.getByText(edited)).toBeVisible()
  await expect(first.getByText(original)).toBeHidden()
  await click(first, 'Change decision')
  await button(first, 'Restore AI draft').press('Enter')
  await expect(first.getByText('Accepted', { exact: true })).toBeVisible()
  await expect(first.getByText(edited)).toHaveCount(0)
  await expect(first.getByText(original)).toBeVisible()

  await click(card(page, 1), 'Exclude')
  await field(page, 'Reason for exclusion').fill('A replacement validation record is pending.')
  await saveSlowly(page, 'Confirm exclusion', ['Reason for exclusion'])
  await click(card(page, 2), 'Accept')
  await expect(button(page, submit)).toBeEnabled()
  await field(page, 'Lead reviewer').fill('Pat Lead')
  await saveSlowly(page, submit, ['Lead reviewer'])
  await expect(field(page, 'Peer invitation link')).toBeVisible()
})

test('two rounds of mobile peer feedback survive history but stay out of print and shared reports', async ({
  page,
  browser,
}) => {
  const peer = await browser.newPage({ viewport: { width: 360, height: 740 }, hasTouch: true })
  const reader = await browser.newPage()
  const first = 'Please distinguish build identity from deployment.'
  const second = 'Please confirm which validation run passed.'
  try {
    await openDraft(page)
    await joinPeer(page, peer)
    await button(peer, 'Return for changes').tap()
    const reviewer = field(peer, 'Peer reviewer')
    await reviewer.fill('Sam Peer')
    await reviewer.press('Enter')
    await expect(field(peer, 'Feedback')).toBeFocused()
    await field(peer, 'Feedback').fill(first)
    await peer.route('**/api/work', (route) => route.abort('connectionfailed'), { times: 1 })
    await click(peer, 'Send feedback')
    await expect(peer.getByRole('alert')).toContainText('Connection interrupted')
    await expect(field(peer, 'Feedback')).toBeEditable()
    await expect(field(peer, 'Feedback')).toHaveValue(first)
    await expect(reviewer).toHaveValue('Sam Peer')
    await saveSlowly(peer, 'Send feedback', ['Peer reviewer', 'Feedback'])
    await expect(peer.getByText(first)).toBeVisible()

    await click(page, 'Refresh review')
    await expect(page.getByText(first)).toBeVisible()
    await click(card(page, 0), 'Change decision')
    await click(card(page, 0), 'Edit')
    await field(page, 'Edited observation').fill(edited)
    await click(page, 'Save edit')
    await resubmit(page)
    await click(peer, 'Refresh review')
    await expect(peer.getByText(edited)).toBeVisible()
    await expect(reviewer).not.toBeEditable()
    await button(peer, 'Return for changes').tap()
    await field(peer, 'Feedback').fill(second)
    await click(peer, 'Send feedback')
    await expect(peer.getByText(second)).toBeVisible()
    await page.reload()
    await expect(page.getByText(second)).toBeVisible()
    await page.getByText('Earlier feedback (1)').click()
    await expect(page.getByText(first)).toBeVisible()
    await resubmit(page)

    await peer.getByRole('navigation').getByRole('link', { name: 'Review history' }).tap()
    const row = peer.getByRole('link', { name: new RegExp(title) })
    await expect(row).toContainText('Peer reviewer')
    await row.tap()
    await expect(reviewer).toHaveValue('Sam Peer')
    await button(peer, 'Sign report').tap()
    await expect(button(peer, 'Download JSON')).toBeVisible()
    await peer.getByText('Private review history').tap()
    await peer.getByText('Earlier feedback (1)').tap()
    await expect(peer.getByText(first)).toBeVisible()
    await expect(peer.getByText(second)).toBeVisible()
    await peer.emulateMedia({ media: 'print' })
    await expect(peer.getByText(first)).toBeHidden()
    await expect(peer.getByText(second)).toBeHidden()
    await expect(peer.getByText(edited).first()).toBeVisible()

    await click(page, 'Refresh review')
    await click(page, 'Create report link')
    await reader.goto(await field(page, 'Read-only report link').inputValue())
    await expect(reader.getByText(edited)).toBeVisible()
    await expect(reader.getByText(first)).toHaveCount(0)
    await expect(reader.getByText(second)).toHaveCount(0)
    const download = reader.waitForEvent('download')
    await click(reader, 'Download JSON')
    const bytes = await readFile(await (await download).path(), 'utf8')
    expect(bytes).not.toContain(first)
    expect(bytes).not.toContain(second)
    expect(JSON.parse(bytes).report.items[0].text).toBe(edited)
    await reader.getByRole('navigation').getByRole('link', { name: 'Review history' }).click()
    await expect(reader.getByText('No reviews in this session')).toBeVisible()
    await click(page, 'Revoke report link')
    await expect(button(page, 'Create report link')).toBeVisible()
    await reader.goBack()
    await expect(reader.getByRole('alert')).toContainText(/unavailable or expired/)
    await expect(reader.getByText(edited)).toHaveCount(0)
  } finally {
    await peer.close()
    await reader.close()
  }
})

async function tryLeaving(page, discard) {
  const previous = page.url()
  let prompt
  page.once('dialog', async (dialog) => {
    prompt = dialog.type()
    if (discard) await dialog.accept()
    else await dialog.dismiss()
  })
  await page.getByRole('navigation').getByRole('link', { name: 'Review history' }).click()
  await expect.poll(() => prompt).toBe('confirm')
  if (discard) await expect(page.getByRole('heading', { name: 'Review history' })).toBeVisible()
  else await expect(page).toHaveURL(previous)
}

test('leaving a review preserves unsaved edits and peer feedback until the reviewer confirms', async ({
  page,
  browser,
}) => {
  await openDraft(page)
  await click(card(page, 0), 'Edit')
  await field(page, 'Edited observation').fill(edited)
  await tryLeaving(page, false)
  await expect(field(page, 'Edited observation')).toHaveValue(edited)
  await tryLeaving(page, true)
  await page.getByRole('link', { name: new RegExp(title) }).click()
  await expect(button(page, 'Accept')).toHaveCount(3)
  await expect(page.getByText(edited)).toHaveCount(0)

  const peer = await browser.newPage()
  try {
    await joinPeer(page, peer)
    await click(peer, 'Return for changes')
    const feedback = 'Please verify the deployment manifest.'
    await field(peer, 'Feedback').fill(feedback)
    await tryLeaving(peer, false)
    await expect(field(peer, 'Feedback')).toHaveValue(feedback)
    await tryLeaving(peer, true)
    await peer.getByRole('link', { name: new RegExp(title) }).click()
    await expect(button(peer, 'Sign report')).toBeVisible()
    await expect(field(peer, 'Peer reviewer')).toHaveValue('')
    await expect(peer.getByText(feedback)).toHaveCount(0)
  } finally {
    await peer.close()
  }
})
