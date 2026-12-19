import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../scripts/serve.js'
import { analyze } from '../lib/engine.js'
import { embed, MODEL } from '../lib/model.js'
import { transition } from '../lib/review.js'

// Verbatim from records/go-122/go-122.txt in sealbyte-public-releases-2026-12-19.
// https://go.dev/doc/go1.22
const revision = 'The latest Go release, version 1.22, arrives six months after Go 1.21.'
const change = 'Go 1.22 makes two changes to “for” loops.'
const detail =
  'In Go 1.22, each iteration of the loop creates new variables, to avoid accidental sharing bugs.'
const digest = (value) => createHash('sha256').update(value).digest('hex')

let dir, app
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sealbyte-export-'))
  app = await launch({ PORT: '0', SEALBYTE_DIR: dir })
})
test.afterAll(async () => {
  if (app) await new Promise((resolve) => app.server.close(resolve))
  if (dir) await rm(dir, { recursive: true, force: true })
})

async function edition(long) {
  const input = {
    title: 'Go 1.22 Release Notes',
    revision: '1.22',
    mode: 'standard',
    documents: [{ name: 'go-122.txt', text: [revision, change].join('\n') }],
  }
  const record = {
    ...input,
    id: 'go-122',
    version: 1,
    status: 'review',
    ownerId: 'lead',
    digest: digest(JSON.stringify(input)),
    analysis: await analyze(input, { embed, model: MODEL }),
  }
  const act = (action, payload, actor = 'lead') =>
    transition(
      record,
      action,
      { version: record.version, ...payload },
      {
        ...app.config,
        actor,
        now: new Date().toISOString(),
      },
    )
  for (const { id } of record.analysis.observations) {
    // Use paragraph breaks in a long lead edit to force a finding across pages.
    const decision =
      id === 'scope'
        ? { verdict: 'exclude', reason: 'Private scope decision' }
        : id === 'changes' && long
          ? { verdict: 'edit', text: Array(35).fill(detail).join('\n\n') }
          : { verdict: 'accept' }
    act('decide', { observationId: id, ...decision })
  }
  act('join', act('submit', { name: long ? 'मुख्य समीक्षक' : 'Lead reviewer' }), 'peer')
  act('sign', { name: long ? '審査担当者' : 'Peer reviewer' }, 'peer')
  return { report: record.report, signed: record.signed }
}

for (const long of [false, true]) {
  test(
    'signed Go release exports locally with ' + (long ? 'a multi-page edit' : 'approved citations'),
    async ({ page, browserName }, info) => {
      const original = await edition(long)
      await page.setViewportSize({ width: 360, height: 780 })
      await page.goto(app.origin + '/#verify')
      await page.getByLabel('Signed report file').setInputFiles({
        name: 'go-122.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(original)),
      })
      const button = (name) => page.getByRole('button', { name, exact: true })
      await button('Verify report').click()
      await expect(page.getByText(/Signature verified/)).toBeVisible()
      const article = page.getByRole('article')
      await expect(article.getByText('Executive summary')).toBeVisible()
      await expect(article.getByText('Remaining limitations')).toBeVisible()
      await expect(article.getByText('Independent verification')).toBeVisible()
      await expect(article.getByText('Findings 01, 04')).toBeVisible()
      await expect(article.locator('blockquote p')).toHaveText([revision, change])
      await expect(article).not.toContainText(/Private scope decision|Review scope/)
      await expect(article).toContainText(original.signed.hash)
      await expect(article).toContainText(original.signed.signature)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)

      const requests = []
      page.on('request', (request) => requests.push([request.method(), request.url()]))
      const save = async (format) => {
        const ready = page.waitForEvent('download', { timeout: 10000 })
        await button('Download ' + format).press('Enter')
        const file = await ready
        expect(file.suggestedFilename()).toBe(
          'sealbyte-' + original.signed.hash.slice(0, 12) + '.' + format.toLowerCase(),
        )
        return file
      }
      const pdf = await save('PDF')
      await expect(button('Download PDF')).toBeFocused()
      await pdf.saveAs(info.outputPath('signed.pdf'))
      const contents = (await readFile(await pdf.path())).toString('latin1')
      expect(contents.startsWith('%PDF-')).toBe(true)
      expect(contents.includes('/FontFile2')).toBe(true)
      expect(contents.match(/\/Type \/Page\b/g).length).toBeGreaterThanOrEqual(long ? 3 : 2)
      const json = await save('JSON')
      expect(JSON.parse(await readFile(await json.path(), 'utf8'))).toEqual(original)
      for (const [method, url] of requests) {
        expect(method).toBe('GET')
        expect(url.startsWith(app.origin + '/assets/')).toBe(true)
      }
      await page.emulateMedia({ media: 'print' })
      await expect(button('Download PDF')).toBeHidden()
      await expect(page.getByLabel('Signed report file')).toBeHidden()
      await expect(article.getByText('Independent verification')).toBeVisible()
      if (browserName === 'chromium')
        await page.pdf({ path: info.outputPath('print.pdf'), format: 'A4' })
    },
  )
}
