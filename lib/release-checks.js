import { approvalCitationLimit } from './limits.js'

// Deterministic checks over every line of the submitted documents.
//
// Sentence retrieval cannot count signatures against a threshold, compare the
// commit an auditor reviewed with the commit being released, or read a scope
// section that sits below another revision's label. These checks read that
// structure directly. Each result quotes exact lines from the evidence. A
// check never turns a recorded refusal, failure or disagreement into support.

const maxQuote = 350
const hex = '[0-9a-f]{7,40}'
const sameRevision = (a, b) => {
  if (!a || !b) return false
  const x = a.trim().toLowerCase()
  const y = b.trim().toLowerCase()
  if (x === y) return true
  return /^[0-9a-f]{7,40}$/.test(x) && /^[0-9a-f]{7,40}$/.test(y) && (x.startsWith(y) || y.startsWith(x))
}
const short = (value) => (/^[0-9a-f]{8,40}$/i.test(value) ? value.slice(0, 7) : value)
const listOf = (items) =>
  items.length <= 1
    ? items.join('')
    : items.slice(0, -1).join(', ') + (items.length > 2 ? ',' : '') + ' and ' + items.at(-1)
const plural = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many)

// An exact, trimmed line that the signed report can quote verbatim.
function quoteOf(text) {
  let quote = text.trim()
  if (quote.length > maxQuote) {
    const cut = quote.slice(0, maxQuote).lastIndexOf(' ')
    quote = quote.slice(0, cut > maxQuote / 2 ? cut : maxQuote).trim()
    if (/[\ud800-\udbff]$/.test(quote)) quote = quote.slice(0, -1)
  }
  return quote
}

function linesOf(documents) {
  return documents.map(({ name, text }, source) => ({
    name,
    source,
    lines: text.split(/\r?\n/).map((line, index) => ({ source, index, text: line })),
  }))
}

const cite = (line) => ({ source: line.source, quote: quoteOf(line.text) })
const distinct = (citations) => {
  const seen = new Set()
  return citations.filter((c) => c.quote && !seen.has(c.quote) && seen.add(c.quote)).slice(0, 2)
}
const bare = (text) =>
  text
    .replace(/^\s*(?:[-*•>]+|\d+[.)])\s+/, '')
    .replace(/[*_`]/g, '')
    .trim()
const heading = (text) => /^\s*#{1,6}\s+\S/.test(text)
const bullet = (text) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(text)

// ── Release identity ────────────────────────────────────────────────────────
const commitLabel = new RegExp(
  String.raw`^\s*(?:[-*]\s*)?(?:release\s+|git\s+|head\s+)?(?:commit|revision|sha|commit sha|commit hash)\s*[:=]\s*(${hex})\b`,
  'i',
)
const commitField = new RegExp(
  String.raw`"(?:commit|revision|sha|releaseCommit|gitCommit)"\s*:\s*"(${hex})"`,
  'i',
)
const tagLabel =
  /^\s*(?:[-*]\s*)?(?:tag|version|release(?: tag| version)?)\s*[:=]\s*(v?\d+(?:\.\d+)+(?:[-+][\w.-]+)?)\s*$/i
const tagField = /"(?:release|tag|version)"\s*:\s*"(v?\d+(?:\.\d+)+(?:[-+][\w.-]+)?)"/i
const reviewLabel = new RegExp(
  String.raw`^\s*(?:[-*]\s*)?(?:(audit|fix[- ]review|re-?audit|review|retest|verification|assessment)\s+commit|commit\s+(reviewed|audited))\s*[:=]\s*(${hex})\b`,
  'i',
)
const reviewedAt = new RegExp(
  String.raw`\b(?:reviewed|audited|verified|retested)\s+(?:at|up to|against)\s+(?:commit\s+)?(${hex})\b`,
  'i',
)
const nothingLater = new RegExp(
  String.raw`\bhas not (?:reviewed|audited|verified)\s+any\s+(?:later\s+)?(?:commit|change)s?\s+after\s+(?:commit\s+)?(${hex})\b`,
  'i',
)

function identity(docs, revision) {
  const selected = revision.trim()
  const commits = [],
    tags = []
  for (const doc of docs) {
    const head = doc.lines.slice(0, 40)
    for (const line of head) {
      if (reviewLabel.test(line.text)) continue
      const commit = commitLabel.exec(line.text)?.[1] || commitField.exec(line.text)?.[1]
      if (commit) commits.push({ value: commit, line, doc })
      const tag = tagLabel.exec(line.text)?.[1] || tagField.exec(line.text)?.[1]
      if (tag) tags.push({ value: tag, line, doc })
    }
  }
  const isHex = /^[0-9a-f]{7,40}$/i.test(selected)
  let commit = commits.find((c) => sameRevision(c.value, selected))
  let tag = tags.find((t) => sameRevision(t.value, selected))
  // A tag selects the commit named in the same document, and vice versa.
  if (!isHex && tag) commit = commits.find((c) => c.doc === tag.doc)
  if (isHex && commit && !tag) tag = tags.find((t) => t.doc === commit.doc)
  const bound = new Set(
    [
      ...commits.filter((c) => commit && sameRevision(c.value, commit.value)),
      ...tags.filter((t) => tag && sameRevision(t.value, tag.value)),
    ].map((entry) => entry.doc.source),
  )
  return { selected, commit, tag, bound, commits }
}

// ── Review coverage ─────────────────────────────────────────────────────────
function coverage(docs, release) {
  const reviews = []
  for (const doc of docs)
    for (const line of doc.lines) {
      const label = reviewLabel.exec(line.text)
      if (label) {
        const final = /fix|re-?audit|retest|verification/i.test(label[1] || label[2] || '')
        reviews.push({ value: label[3], line, doc, final })
        continue
      }
      const at = reviewedAt.exec(line.text)
      if (at && !/\bnot\b/i.test(line.text))
        reviews.push({ value: at[1], line, doc, final: true, weak: true })
    }
  if (!reviews.length || !release.commit) return null
  const finals = reviews.some((r) => r.final && !r.weak)
    ? reviews.filter((r) => r.final && !r.weak)
    : reviews
  const target = release.commit.value
  if (finals.some((r) => sameRevision(r.value, target))) return { covered: true, reviews: finals }
  const latest = finals.at(-1)
  const statement = latest.doc.lines.find((line) => nothingLater.test(line.text))
  return { covered: false, review: latest, statement, release: release.commit }
}

// ── Scope sections ──────────────────────────────────────────────────────────
const inScope = /^\s*(?:[-*]\s*)?(?:\*\*)?in[- ]scope(?:\*\*)?\s*[:=-]\s*\S/i
const outScope = /^\s*(?:[-*]\s*)?(?:\*\*)?out[- ]of[- ]scope(?:\*\*)?\s*[:=-]\s*\S/i
const items = (text) =>
  text
    .replace(/^[^:=]*[:=-]\s*/, '')
    .split(/,|;|\band\b/)
    .map((part) => part.trim().replace(/[.]$/, ''))
    .filter(Boolean)
const component = (part) =>
  part
    .split('/')
    .pop()
    .replace(/\.(sol|rs|move|vy|ts|js)$/i, '')

function scopeLines(docs) {
  for (const doc of docs) {
    const included = doc.lines.find((line) => inScope.test(line.text))
    const excluded = doc.lines.find((line) => outScope.test(line.text))
    if (included || excluded) return { doc, included, excluded }
  }
  return null
}

// ── Change lists ────────────────────────────────────────────────────────────
const changeHeading =
  /^\s*(?:#{1,6}\s*)?(?:\*\*)?(?:changes?(?:\s+(?:since|from|in|for)\s+(.{1,80}?))?|change ?log|what(?:'|’)?s changed|what changed|release changes)(?:\*\*)?\s*:?\s*$/i

function changeList(docs, release) {
  const ordered = [...docs].sort((a, b) => release.bound.has(b.source) - release.bound.has(a.source))
  for (const doc of ordered) {
    if (release.bound.size && !release.bound.has(doc.source)) continue
    for (let i = 0; i < doc.lines.length; i++) {
      const match = changeHeading.exec(doc.lines[i].text)
      if (!match) continue
      const entries = []
      for (let j = i + 1; j < doc.lines.length; j++) {
        const { text } = doc.lines[j]
        if (!text.trim()) {
          if (entries.length) break
          continue
        }
        if (heading(text) || !bullet(text)) break
        entries.push(doc.lines[j])
      }
      if (entries.length) return { doc, heading: doc.lines[i], baseline: match[1]?.trim(), entries }
    }
  }
  return null
}

// ── Open items ──────────────────────────────────────────────────────────────
const openHeading =
  /^\s*(?:#{1,6}\s*)?(?:\*\*)?(?:known (?:issues|limitations)|open (?:items|issues|questions|work|risks)|outstanding(?: items| work| issues)?|follow[- ]?ups?|remaining work|risks?|limitations|caveats|to ?do)(?:\*\*)?\s*:?\s*$/i
const nothingOpen =
  /^(?:none|n\/a|no (?:known )?(?:issues|open items|outstanding (?:items|work))(?: remain)?)\b/i
const openStatus =
  /\b(?:acknowledged|not fixed|unfixed|unresolved|open|risk accepted|accepted risk|won['’]?t fix|partially fixed|partially resolved|deferred|mitigated)\b/i
const closedStatus = /\b(?:fixed|resolved|closed|verified)\b(?![^|]*\b(?:not|partially)\b)/i

function tableRows(doc) {
  const rows = []
  let header = null
  for (const line of doc.lines) {
    const text = line.text.trim()
    if (!text.startsWith('|')) {
      header = null
      continue
    }
    const cells = text
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((cell) => cell.trim())
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue
    if (!header) {
      header = cells.map((cell) => cell.toLowerCase())
      continue
    }
    rows.push({ line, cells, header })
  }
  return rows
}

const severityRank = (value) =>
  ['critical', 'high', 'medium', 'low', 'info'].findIndex((level) =>
    value.toLowerCase().startsWith(level),
  )
const findingId = /\b[A-Z]{1,3}-\d{1,3}\b/g

function openItems(docs) {
  const notes = [],
    findings = []
  let none = null
  for (const doc of docs) {
    for (let i = 0; i < doc.lines.length; i++) {
      if (!openHeading.test(doc.lines[i].text)) continue
      let entries = 0
      for (let j = i + 1; j < doc.lines.length; j++) {
        const { text } = doc.lines[j]
        if (!text.trim()) {
          if (entries) break
          continue
        }
        entries++
        if (heading(text) || (!bullet(text) && !/^\s{2,}\S/.test(text))) break
        if (nothingOpen.test(bare(text))) none = none || doc.lines[j]
        else notes.push({ line: doc.lines[j], summary: bare(text) })
      }
    }
    for (const row of tableRows(doc)) {
      const status = row.cells[row.header.findIndex((h) => /status|resolution|state/.test(h))]
      if (!status || !openStatus.test(status)) continue
      if (closedStatus.test(status) && !/\bnot fixed|partially\b/i.test(status)) continue
      const id = row.cells[row.header.findIndex((h) => /^(?:id|#|finding|issue)$/.test(h))] || ''
      const severity = row.cells[row.header.findIndex((h) => /severity|risk|impact/.test(h))] || ''
      const title =
        row.cells[
          row.header.findIndex((h) => /title|description|summary|issue|finding/.test(h) && h !== 'id')
        ] || ''
      findings.push({
        id,
        rank: severityRank(severity),
        line: row.line,
        summary:
          [id, severity && '(' + severity + ')', title].filter(Boolean).join(' ') +
          ' is ' +
          status.toLowerCase(),
      })
    }
  }
  findings.sort((a, b) => (a.rank < 0 ? 9 : a.rank) - (b.rank < 0 ? 9 : b.rank))
  const listed = new Set(findings.map((item) => item.id).filter(Boolean))
  const extra = notes.filter(
    (note) => ![...note.summary.matchAll(findingId)].some(([id]) => listed.has(id)),
  )
  return { found: [...findings, ...extra], none: findings.length || extra.length ? null : none }
}

// ── Signer tables and thresholds ────────────────────────────────────────────
const decisionHeader = /^(?:decision|status|approval|vote|state|signed|confirmation|result|response)$/i
const signerHeader =
  /^(?:signer|signers|name|approver|reviewer|owner|member|signatory|address|account)$/i
const decisionOf = (value) => {
  const v = value.trim().toLowerCase()
  if (/request(?:ed)? changes|changes requested|needs changes|objection|objected|blocked|hold/.test(v))
    return 'changes'
  if (/^(?:rejected|declined|denied|vetoed|refused|no|against|nay)$/.test(v)) return 'no'
  if (/^(?:confirmed|approved|signed|yes|accepted|executed|approve|for|aye|done|✅|✓)$/.test(v))
    return 'yes'
  if (/^(?:pending|awaiting|waiting|not signed|unsigned|open|-|—|–|)$/.test(v)) return 'pending'
  return null
}
const thresholdLine =
  /\b(?:threshold|quorum)\b[^\n]{0,40}?(\d{1,2})\s*(?:of|\/|-of-)\s*(\d{1,3})\b|\brequires?\s+(\d{1,2})\s*(?:of|\/|-of-)\s*(\d{1,3})\b|\b(\d{1,2})\s*(?:of|\/)\s*(\d{1,3})\s+(?:confirmations?|signatures?|approvals?|signers?)\s+required\b/i
const collectedLine =
  /\b(\d{1,2})\s+of\s+(\d{1,3})\s+(?:required\s+)?(?:confirmations?|signatures?|approvals?)\s+(?:collected|recorded|received|confirmed)\b/i
const splitCsv = (text) => {
  const cells = []
  let cell = '',
    quoted = false
  for (const ch of text) {
    if (ch === '"') quoted = !quoted
    else if (ch === ',' && !quoted) {
      cells.push(cell)
      cell = ''
    } else cell += ch
  }
  cells.push(cell)
  return cells.map((c) => c.trim())
}
const personOf = (value) =>
  value
    .replace(/^0x[0-9a-f.…]{4,}\s*/i, '')
    .replace(/[()]/g, '')
    .trim() || value.trim()

function signerRow(line, cells, header, signer, state) {
  const value = cells[signer]?.trim() || ''
  const address = cells[header.indexOf('address')]?.trim() || /^0x[0-9a-f.…]{4,}/i.exec(value)?.[0]
  const name = personOf(value)
  const key = (address || name)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{Cf}]+/gu, '')
  const revisions = header.flatMap((column, i) =>
    /^(?:tag|version|release|revision|commit|sha)$/.test(column) ? [cells[i] || ''] : [],
  )
  return { line, state, name, key, revisions }
}

// A revision elsewhere in the packet cannot authenticate an unrelated voting table.
function matchesApproval(release, ref) {
  const version = (value) => value.replace(/^v(?=\d+\.)/i, '')
  return [release.selected, release.tag?.value, release.commit?.value].some(
    (target) => target && sameRevision(version(target), version(ref)),
  )
}

function approvalBinding(doc, release) {
  const marker =
    /\b(?:release|tag|version|revision|commit|sha)(?:\s*[:=#]\s*|\s+)([\w.+-]*\d[\w.+-]*|[a-f]{7,40})|\bv\d+(?:\.\d+)+(?:[-+][\w.-]+)?/gi
  let match
  for (const line of doc.lines) {
    const refs = [commitField.exec(line.text)?.[1], tagField.exec(line.text)?.[1]]
    for (const m of line.text.matchAll(marker)) refs.push(m[1] || m[0])
    for (const ref of refs.filter(Boolean)) {
      if (!matchesApproval(release, ref.replace(/\.$/, ''))) return { foreign: line }
      match ||= line
    }
  }
  return { match }
}

function signerTable(docs) {
  for (const doc of docs) {
    // CSV with a signer and a decision column.
    for (let i = 0; i < doc.lines.length; i++) {
      const header = splitCsv(doc.lines[i].text).map((h) => h.toLowerCase())
      if (header.length < 2) continue
      const decision = header.findIndex((h) => decisionHeader.test(h))
      const signer = header.findIndex((h) => signerHeader.test(h))
      if (decision < 0 || signer < 0) continue
      const rows = []
      for (let j = i + 1; j < doc.lines.length && doc.lines[j].text.trim(); j++) {
        const cells = splitCsv(doc.lines[j].text)
        const state = decisionOf(cells[decision] ?? '')
        if (state && cells[signer]?.trim() && !thresholdLine.test(doc.lines[j].text))
          rows.push(signerRow(doc.lines[j], cells, header, signer, state))
      }
      if (rows.length) return { doc, rows }
    }
    // Markdown table with the same columns.
    const markdown = tableRows(doc)
      .map((row) => {
        const decision = row.header.findIndex((h) => decisionHeader.test(h))
        const signer = row.header.findIndex((h) => signerHeader.test(h))
        if (decision < 0 || signer < 0) return null
        const state = decisionOf(row.cells[decision] ?? '')
        return state && signerRow(row.line, row.cells, row.header, signer, state)
      })
      .filter(Boolean)
    if (markdown.length) return { doc, rows: markdown }
  }
  return null
}

function threshold(docs, preferred) {
  const ordered = preferred ? [preferred, ...docs.filter((d) => d !== preferred)] : docs
  for (const doc of ordered)
    for (const line of doc.lines) {
      if (collectedLine.test(line.text)) continue
      const m = thresholdLine.exec(line.text)
      if (m) {
        const [required, total] = (m[1] ? [m[1], m[2]] : m[3] ? [m[3], m[4]] : [m[5], m[6]]).map(Number)
        if (required > 0 && total >= required) return { required, total, line }
      }
    }
  return null
}

function approvalCheck(docs, release) {
  const bindings = docs.map((doc) => approvalBinding(doc, release))
  const bound = docs.filter((doc) => bindings[doc.source].match)
  const table = signerTable(bound) || signerTable(docs)
  const rule = threshold(bound, table?.doc)
  const collected = docs
    .filter((doc) => !bindings[doc.source].foreign)
    .flatMap((doc) => doc.lines)
    .find((line) => collectedLine.test(line.text))
  if (!table && !collected) return null
  if (!table) {
    const [, have, need] = collectedLine.exec(collected.text).map(Number)
    if (have >= need) return null
    return {
      kind: 'gap',
      title: 'Approval threshold not met',
      draft: `The evidence records ${have} of ${need} required confirmations. The release is not approved until the threshold is met.`,
      question: 'Which remaining signers must confirm, and by when?',
      citations: distinct([cite(collected)]),
    }
  }
  const binding = bindings[table.doc.source]
  const unresolved = (reason, line) => ({
    kind: 'gap',
    title: 'Confirm the approval record',
    draft: reason,
    question: 'Can you provide one decision per signer and the required threshold for this release?',
    citations: distinct([cite(line), cite(table.rows[0].line)]),
  })
  if (binding.foreign)
    return unresolved(
      'The signer record refers to a different revision. Confirm the decisions for the selected release.',
      binding.foreign,
    )
  const signed = new Map()
  for (const row of table.rows) {
    if (row.revisions.some((ref) => !matchesApproval(release, ref)))
      return unresolved('A signer row does not identify the selected release.', row.line)
    const prior = signed.get(row.key)
    if (!row.key || (prior && prior.state !== row.state))
      return unresolved('A signer is missing or has inconsistent decisions.', row.line)
    signed.set(row.key, row)
  }
  const by = (state) => [...signed.values()].filter((row) => row.state === state)
  const yes = by('yes'),
    changes = by('changes'),
    no = by('no'),
    pending = by('pending')
  const dissent = [...no, ...changes]
  const names = (rows) => listOf(rows.map((row) => row.name))
  const details = [
    no.length ? `${names(no)} rejected the release.` : '',
    changes.length ? `${names(changes)} requested changes.` : '',
    pending.length
      ? `${plural(pending.length, 'signer')} ${pending.length === 1 ? 'is' : 'are'} pending.`
      : '',
  ]
    .filter(Boolean)
    .join(' ')
  const evidence = (first) => distinct([rule ? cite(rule.line) : null, cite(first)].filter(Boolean))
  if (rule) {
    const met = yes.length >= rule.required
    if (met && !dissent.length) {
      if (!binding.match || !bindings[rule.line.source].match)
        return unresolved(
          'The signer table and threshold must identify the selected release.',
          rule.line,
        )
      if (signed.size > rule.total || yes.length + 2 > approvalCitationLimit)
        return unresolved(
          'The signer list cannot be reconciled with the threshold or cited in full.',
          rule.line,
        )
      const lines = new Set([binding.match, rule.line, ...yes.map((row) => row.line)])
      if ([...lines].some((line) => line.text.trim().length > maxQuote))
        return unresolved(
          'The approval record cannot be cited in full. Provide shorter rows.',
          rule.line,
        )
      return {
        kind: 'supported',
        title: 'Approval threshold met',
        draft: `${yes.length} of ${rule.total} signers confirmed (${names(yes)}). The threshold is ${rule.required} of ${rule.total}.${pending.length ? ' ' + details : ''} Confirm each signature against the transaction hash before execution.`,
        question: 'Do the recorded confirmations match the transaction that will execute?',
        citations: [...lines].map(cite),
      }
    }
    return {
      kind: 'gap',
      title: met ? 'Approval threshold met with objections' : 'Approval threshold not met',
      draft: met
        ? `${yes.length} of ${rule.total} signers confirmed, meeting the ${rule.required}-of-${rule.total} threshold. ${details} Resolve the objection before relying on this approval.`
        : `${yes.length} of ${rule.required} required confirmations are recorded (${rule.required} of ${rule.total} threshold). ${details} The release is not approved yet.`,
      question: dissent.length
        ? `What must change before ${names(dissent)} approve${dissent.length === 1 ? 's' : ''}?`
        : 'Which remaining signers must confirm, and by when?',
      citations: evidence((dissent[0] || pending[0] || yes.at(-1)).line),
    }
  }
  if (dissent.length)
    return {
      kind: 'gap',
      title: no.length ? 'A signer rejected the release' : 'A signer requested changes',
      draft: `${plural(yes.length, 'signer')} confirmed. ${details} The record does not state the approval threshold.`,
      question: `What must change before ${names(dissent)} approve${dissent.length === 1 ? 's' : ''}?`,
      citations: distinct([cite(dissent[0].line), ...(yes.length ? [cite(yes[0].line)] : [])]),
    }
  if (pending.length || yes.length)
    return {
      kind: 'gap',
      title: 'Approval incomplete',
      draft: `${plural(yes.length, 'signer')} confirmed and ${plural(pending.length, 'signer')} ${pending.length === 1 ? 'is' : 'are'} pending. The record does not state the approval threshold.`,
      question: 'What is the approval threshold, and which signers still need to confirm?',
      citations: distinct([cite((pending[0] || yes[0]).line)]),
    }
  return null
}

// ── Validation results ──────────────────────────────────────────────────────
const count = String.raw`(\d{1,3}(?:,\d{3})+|\d+)`
const resultCount = new RegExp(
  String.raw`(?<![\w.#-])${count}\s+(?:tests?\s+)?(passed|passing|failed|failing|skipped|pending)\b`,
  'gi',
)
const skipLine = /^\s*(?:\[\s*skip(?:ped)?\s*\]\s*|skipped\s*:\s*|skip\s*:\s*)([\w$][^\n]{0,160})$/i
const notRun = /^\s*([^:\n]{2,60}?)\s*:\s*(?:not run|skipped|not executed)\b/i
const runLabel = /\b(?:run|build|job|pipeline)\s*(?:#|:)\s*(\d+)\b/i

function* testResults(docs, release) {
  for (const doc of docs) {
    const blocks = [{ lines: [] }]
    for (const line of doc.lines) {
      const run = runLabel.exec(line.text)?.[1]
      if (run && run !== blocks.at(-1).run) blocks.push({ run, lines: [] })
      blocks.at(-1).lines.push(line)
    }
    const shared = identity([{ ...doc, lines: blocks[0].lines }], release.tag?.value || release.selected)
    for (const { run, lines } of blocks) {
      const counts = {}
      const evidence = {}
      for (const line of lines) {
        for (const [, n, word] of line.text.matchAll(resultCount)) {
          const value = Number(n.replace(/,/g, ''))
          const key = /pass/i.test(word) ? 'passed' : /fail/i.test(word) ? 'failed' : 'skipped'
          // Repeated totals may be suite subtotals or another summary. Never add them together.
          if (counts[key] === undefined || value > counts[key]) {
            counts[key] = value
            evidence[key] = line
          }
        }
      }
      const skipped = lines.filter((l) => skipLine.test(l.text))
      const pending = lines.filter((l) => notRun.test(l.text) && !/\bpass|success/i.test(l.text))
      const line = evidence.passed || evidence.failed || evidence.skipped || skipped[0] || pending[0]
      if (!line) continue
      const label = identity([{ ...doc, lines }], release.tag?.value || release.selected)
      const docCommit = label.commits[0] || shared.commits[0]
      const onRelease = docCommit
        ? release.commit && sameRevision(docCommit.value, release.commit.value)
        : (label.tag || shared.tag) && release.bound.has(doc.source)
      if (!onRelease && !(docCommit && release.commit)) continue
      yield { lines, line, counts, evidence, docCommit, onRelease, skipped, pending, run }
    }
  }
}

function validationCheck(docs, release) {
  let supported = null
  for (const result of testResults(docs, release)) {
    const check = validationResult(result, release)
    if (check.kind === 'gap') return check
    supported ??= check
  }
  return supported
}

function validationResult(result, release) {
  const { counts, docCommit, onRelease, skipped, pending, run, line, evidence } = result
  const where =
    (run ? `CI run #${run}` : 'The test run') + (docCommit ? ` at commit ${short(docCommit.value)}` : '')
  const totals = ['passed', 'failed', 'skipped']
    .filter(
      (key) => counts[key] !== undefined && !(key === 'skipped' && skipped.length && !counts.skipped),
    )
    .map((key) => `${counts[key]} ${key}`)
  const tally =
    totals.length === 3
      ? `${totals[0]}, ${totals[1]} and ${totals[2]}`
      : listOf(totals) || 'skipped checks'
  if (docCommit && release.commit && !onRelease)
    return {
      kind: 'gap',
      title: 'Tests ran on a different commit',
      draft: `${where} reports ${tally}, but the release is commit ${short(release.commit.value)}. These results do not establish validation of the release.`,
      question: `Which test run covers commit ${short(release.commit.value)}?`,
      citations: distinct([cite(docCommit.line), cite(line)]),
    }
  const skippedNames = skipped.map((l) =>
    skipLine
      .exec(l.text)[1]
      .replace(/\s*\(.*$/, '')
      .replace(/\s*:.*$/, ''),
  )
  const notRunNames = pending.map((l) => {
    const subject = notRun.exec(l.text)[1].trim()
    const above = result.lines
      .slice(0, result.lines.indexOf(l))
      .reverse()
      .find((x) => x.text.trim() && !/^\s/.test(x.text))
    return above && !/^\s*\$/.test(above.text) ? `${bare(above.text)} for ${subject}` : subject
  })
  const releaseLine = docCommit ? cite(docCommit.line) : null
  if (counts.failed > 0)
    return {
      kind: 'gap',
      title: 'Failed checks reported',
      draft: `${where} reports ${tally}. Failed checks need a documented disposition or a passing rerun before release.`,
      question: 'Which later run documents the disposition of these failed checks?',
      citations: distinct([cite(evidence.failed), cite(line), releaseLine].filter(Boolean)),
    }
  if (counts.skipped > 0 || skipped.length || pending.length)
    return {
      kind: 'gap',
      title: 'Checks skipped or not run',
      draft: [
        `${where} reports ${tally}.`,
        skippedNames.length ? `Skipped: ${listOf(skippedNames)}.` : '',
        notRunNames.length ? `Not run: ${listOf(notRunNames)}.` : '',
        'Confirm whether the release can ship without these checks.',
      ]
        .filter(Boolean)
        .join(' '),
      question: 'Who accepted the skipped checks, or when will they run?',
      citations: distinct([cite(line), cite(skipped[0] || pending[0] || evidence.skipped)]),
    }
  if (counts.passed > 0 && counts.failed === 0 && counts.skipped === 0)
    return {
      kind: 'supported',
      title: 'Validation outcome recorded',
      draft: `${where} reports ${tally}. This covers only the suites in this run.`,
      question: 'Does the original run log match this summary?',
      citations: distinct([cite(line), releaseLine].filter(Boolean)),
    }
  return {
    kind: 'gap',
    title: 'Incomplete test results',
    draft: `${where} reports ${tally}. Validation requires passing checks and explicit failure and skip totals.`,
    question: 'Which complete run summary confirms the outcome?',
    citations: distinct([cite(line), releaseLine].filter(Boolean)),
  }
}

// ── Public entry point ──────────────────────────────────────────────────────
export function releaseChecks(documents, revision, { mode = 'standard' } = {}) {
  const docs = linesOf(documents)
  const release = identity(docs, revision)
  const checks = {}
  const approval = approvalCheck(docs, release)
  if (approval) checks.approval = approval
  const validation = validationCheck(docs, release)
  if (validation) checks.validation = validation
  const covered = coverage(docs, release)
  const scope = scopeLines(docs)
  if (covered && !covered.covered) {
    const { review, statement } = covered
    const releaseCommit = short(covered.release.value)
    const reviewed = short(review.value)
    const excluded = scope?.excluded ? items(scope.excluded.text).map(component) : []
    const changes = changeList(docs, release)
    const touched = excluded.filter((name) =>
      changes?.entries.some((entry) =>
        new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(entry.text),
      ),
    )
    const finding = {
      kind: 'conflict',
      title: 'Reviewed commit differs from release',
      draft: [
        `The release is commit ${releaseCommit}, but ${review.doc.name} records its review at commit ${reviewed}.`,
        statement ? 'The reviewer states it has not reviewed any later commit.' : '',
        touched.length
          ? `This release changes ${listOf(touched)}, which the review lists as out of scope.`
          : '',
        `Changes after ${reviewed} are not covered by that review.`,
      ]
        .filter(Boolean)
        .join(' '),
      question: `Which review covers the changes between ${reviewed} and ${releaseCommit}?`,
      citations: distinct([cite(covered.release.line), cite(review.line)]),
    }
    if (finding.citations.length === 2) checks[mode === 'light' ? 'revision' : 'scope'] = finding
  } else if (scope && (scope.included || scope.excluded)) {
    const included = scope.included ? items(scope.included.text).map(component) : []
    const excluded = scope.excluded ? items(scope.excluded.text).map(component) : []
    checks.scope = {
      kind: 'supported',
      title: 'Review boundaries identified',
      draft: [
        included.length
          ? `${scope.doc.name} lists ${plural(included.length, 'component')} in scope: ${listOf(included)}.`
          : '',
        excluded.length ? `It excludes ${listOf(excluded)}.` : '',
        covered?.covered ? `The review covers the release commit ${short(release.commit.value)}.` : '',
        'Changes to excluded components need separate review.',
      ]
        .filter(Boolean)
        .join(' '),
      question: 'Do the release changes stay within the reviewed components?',
      citations: distinct(
        [scope.included && cite(scope.included), scope.excluded && cite(scope.excluded)].filter(Boolean),
      ),
    }
  }
  const changes = changeList(docs, release)
  if (changes) {
    const names = changes.entries
      .map((entry) =>
        bare(entry.text)
          .split(/[:—–]|\s-\s/)[0]
          .trim(),
      )
      .filter(Boolean)
    checks.changes = {
      kind: 'supported',
      title: 'Change history recorded',
      draft:
        `${changes.doc.name} lists ${plural(changes.entries.length, 'change')}` +
        (changes.baseline ? ` since ${changes.baseline}` : '') +
        `: ${listOf(names.slice(0, 6))}${names.length > 6 ? ' and others' : ''}. Confirm that each change was reviewed.`,
      question: 'Which review covers each listed change?',
      citations: distinct([cite(changes.heading), cite(changes.entries[0])]),
    }
  }
  const open = openItems(docs)
  if (open.found.length) {
    const summaries = open.found.map((item) => item.summary.replace(/[.]$/, ''))
    checks.limitations = {
      kind: 'supported',
      title: 'Open items recorded',
      draft: `${plural(open.found.length, 'item')} ${open.found.length === 1 ? 'remains' : 'remain'} open: ${summaries.slice(0, 4).join('; ')}${summaries.length > 4 ? '; and others' : ''}. Each needs an owner and a decision before release.`,
      question: 'Who owns each open item, and is it accepted for this release?',
      citations: distinct(open.found.map((item) => cite(item.line))),
    }
  } else if (open.none) {
    checks.limitations = {
      kind: 'supported',
      title: 'No open items recorded',
      draft: 'The record states that no known issues remain. Confirm the effective date of this status.',
      question: 'Who confirmed that no issues remain, and when?',
      citations: [cite(open.none)],
    }
  }
  return checks
}

// A structured result replaces a retrieval finding only when it is at least as
// cautious or adds explicit, exactly quoted structure. A recorded disagreement
// from retrieval always survives a structured "supported" result.
export function preferCheck(semantic, check) {
  if (!check) return false
  if (check.kind === 'conflict') return true
  if (semantic.kind === 'conflict') return false
  if (check.kind === 'gap') return true
  if (semantic.kind === 'supported') return true
  // Retrieval found no support. Explicit structure can establish it, except a
  // sign-off that retrieval found refused or withdrawn elsewhere.
  if (semantic.id === 'approval') return !semantic.citations?.length
  return true
}
