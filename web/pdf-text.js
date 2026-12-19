// Read a text-based PDF in the browser. Only the extracted plain text is
// submitted; the PDF bytes never leave this device.
import { evidenceLimits, formatCount } from '../lib/limits.js'

export const maxPdfBytes = 25 * 1024 * 1024

// The server refuses code and credentials (lib/intake.js). Audit reports quote
// Solidity, so those lines are removed here and the reader is told how many.
const prohibited =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\b(?:gh[pousr]_[a-zA-Z0-9]{32,}|(?:sk[-_]|msk-gateway-|sbr_|sb_secret_|signkey-(?:prod|test)-)[\w-]{20,})|^\s*pragma\s+solidity\b|^\s*(?:abstract\s+)?(?:contract|interface|library)\s+\w+\s*(?:is\s+[^{]+)?\{/im
const codeStart =
  /^\s*(?:\/\/|\/\*|\*\s|\*\/|pragma\s+solidity|import\s+["{]|(?:abstract\s+)?(?:contract|interface|library)\s+\w+|function\s+\w+\s*\(|modifier\s+\w+|constructor\s*\(|event\s+\w+\s*\(|error\s+\w+\s*\(|struct\s+\w+\s*\{|enum\s+\w+\s*\{|mapping\s*\(|(?:uint|int)\d*\s+(?:public|private|internal|constant|immutable)?\s*\w+\s*[=;]|address\s+(?:public|private|internal|payable)?\s*\w+\s*[=;]|require\s*\(|revert\s*\(|emit\s+\w+\s*\(|return\s+[^.]*;|unchecked\s*\{|assembly\s*\{|\}\s*(?:else\b.*)?$|\{\s*$)/
const codeTokens =
  /[;{}]|=>|\+\+|--|\b(?:msg\.sender|uint256|bytes32|memory|calldata|storage|external|onlyOwner)\b/g

function looksLikeCode(line) {
  if (codeStart.test(line)) return true
  // Prose rarely carries several code tokens on one line.
  return (line.match(codeTokens) || []).length >= 3 && !/[.!?]["”)]?\s*$/.test(line)
}

// Group positioned text into lines, top to bottom and left to right.
function pageLines(items) {
  const rows = new Map()
  for (const item of items) {
    if (typeof item.str !== 'string' || (!item.str.trim() && !item.hasEOL)) continue
    const [, , , , x, y] = item.transform
    const key = Math.round(y / 2.5)
    const row = rows.get(key) ?? rows.get(key - 1) ?? rows.get(key + 1)
    if (row) row.parts.push({ x, text: item.str, width: item.width })
    else rows.set(key, { y, parts: [{ x, text: item.str, width: item.width }] })
  }
  return [...rows.values()]
    .sort((a, b) => b.y - a.y)
    .map(({ parts }) =>
      parts
        .sort((a, b) => a.x - b.x)
        .reduce((line, part, index, all) => {
          if (!index) return part.text
          const previous = all[index - 1]
          const gap = part.x - (previous.x + (previous.width || 0))
          return line + (gap > 1.5 && !/\s$/.test(line) && !/^\s/.test(part.text) ? ' ' : '') + part.text
        }, '')
        .replace(/[ \t\u00a0]+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
}

const pageNumber = /^(?:page\s+)?\d{1,4}(?:\s*(?:\/|of)\s*\d{1,4})?$/i
const shape = (line) => line.toLowerCase().replace(/\d+/g, '#')

// Lines repeated at the top or bottom of most pages are headers and footers.
function withoutChrome(pages) {
  if (pages.length < 3) return pages.map((lines) => lines.filter((line) => !pageNumber.test(line)))
  const counts = new Map()
  for (const lines of pages)
    for (const line of new Set([...lines.slice(0, 2), ...lines.slice(-2)].map(shape)))
      counts.set(line, (counts.get(line) ?? 0) + 1)
  const chrome = new Set([...counts].filter(([, n]) => n >= pages.length * 0.6).map(([line]) => line))
  return pages.map((lines) =>
    lines.filter(
      (line, i) =>
        !pageNumber.test(line) && !((i < 2 || i >= lines.length - 2) && chrome.has(shape(line))),
    ),
  )
}

const structured = (line) =>
  /^(?:[-*•]|\d+[.)]|[A-Z]{1,3}-\d{1,3}\b|#{1,6}\s|\|)/.test(line) || /\s{2,}|\t|\|/.test(line)
const closes = (line) => /[.!?:;)"”]$/.test(line)

// Join lines wrapped inside a paragraph. Headings, lists and tables stay separate.
function paragraphs(lines) {
  const out = []
  for (const line of lines) {
    const previous = out.at(-1)
    if (
      previous &&
      !closes(previous) &&
      /^[a-z(]/.test(line) &&
      !structured(line) &&
      !structured(previous) &&
      previous.length > 40
    )
      out[out.length - 1] = previous + ' ' + line
    else out.push(line)
  }
  return out
}

function clean(pages) {
  let removed = 0
  const kept = withoutChrome(pages).map((lines) =>
    paragraphs(lines).filter((line) => {
      if (looksLikeCode(line) || prohibited.test(line)) {
        removed++
        return false
      }
      return true
    }),
  )
  return { pages: kept, removed }
}

// Split a long PDF at page boundaries so each part stays within the per-source limit.
function parts(name, pages) {
  const result = []
  let current = { first: 1, last: 0, text: '' }
  pages.forEach((lines, index) => {
    const page = lines.join('\n')
    if (!page) return
    const joined = current.text ? current.text + '\n\n' + page : page
    if (joined.length > evidenceLimits.perDocument && current.text) {
      result.push(current)
      current = { first: index + 1, last: index + 1, text: page }
    } else current = { ...current, last: index + 1, text: joined }
  })
  if (current.text) result.push(current)
  if (result.some((part) => part.text.length > evidenceLimits.perDocument))
    throw Error(
      `A page in ${name} has more than ${formatCount(evidenceLimits.perDocument)} characters. Export that section as text and paste it instead.`,
    )
  return result.map(({ first, last, text }) => ({
    name:
      result.length === 1
        ? name
        : `${name.slice(0, 80)} · pages ${first}${last > first ? '–' + last : ''}`,
    text,
  }))
}

export async function pdfText(file, onProgress = () => {}) {
  if (file.size > maxPdfBytes) throw Error(`${file.name} is larger than 25 MB. Use a smaller PDF.`)
  const [pdfjs, { default: workerSrc }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc
  const loading = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
  })
  let doc
  try {
    doc = await loading.promise
  } catch (error) {
    if (error?.name === 'PasswordException')
      throw Error(`${file.name} is password-protected. Remove the password, then upload it again.`, {
        cause: error,
      })
    throw Error(`Could not read ${file.name}. Check that it is a valid PDF.`, { cause: error })
  }
  try {
    const pages = []
    for (let n = 1; n <= doc.numPages; n++) {
      onProgress(n, doc.numPages)
      const page = await doc.getPage(n)
      pages.push(pageLines((await page.getTextContent()).items))
      page.cleanup()
    }
    if (!pages.some((lines) => lines.some((line) => /\w{2,}/.test(line))))
      throw Error('This PDF has no selectable text. Export a text PDF or paste the text.')
    const { pages: cleaned, removed } = clean(pages)
    const sources = parts(file.name, cleaned)
    if (!sources.length) throw Error(`${file.name} contains only code. Upload the report text instead.`)
    return { sources, removed, pages: doc.numPages }
  } finally {
    // pdf.js 6 releases the worker and document through the loading task.
    await loading.destroy().catch(() => {})
  }
}
