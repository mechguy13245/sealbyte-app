import { z } from 'zod'
import { evidenceLimits, formatCount } from './limits.js'
import { fail } from './storage.js'

const { documents: maxDocuments, perDocument, total } = evidenceLimits
// Name the source to trim. A generic schema error leaves a long audit report unexplained.
function checkLengths(documents, extra = 0) {
  if (!Array.isArray(documents)) return
  for (const doc of documents) {
    if (typeof doc?.text === 'string' && doc.text.length > perDocument)
      fail(
        400,
        `“${String(doc.name ?? 'A source').slice(0, 100)}” has ${formatCount(doc.text.length)} characters. ` +
          `Trim or split it to at most ${formatCount(perDocument)} characters.`,
      )
  }
  const sum = documents.reduce((n, d) => n + (typeof d?.text === 'string' ? d.text.length : 0), extra)
  if (sum > total) fail(400, `Limit evidence to ${formatCount(total)} characters in total.`)
}

const plain = (s) =>
  s.isWellFormed() && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s.replace(/[\r\n\t]/g, ''))
const label = (n) =>
  z
    .string()
    .trim()
    .min(n)
    .max(100)
    .refine((s) => plain(s) && !/[\r\n\t]/.test(s))
const prohibited =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\b(?:gh[pousr]_[a-zA-Z0-9]{32,}|(?:sk[-_]|msk-gateway-|sbr_|sb_secret_|signkey-(?:prod|test)-)[\w-]{20,})|^\s*pragma\s+solidity\b|^\s*(?:abstract\s+)?(?:contract|interface|library)\s+\w+\s*(?:is\s+[^{]+)?\{/im
const schema = z.object({
  title: label(2),
  revision: label(3),
  mode: z.enum(['light', 'standard']).default('standard'),
  documents: z
    .array(
      z.object({
        name: label(1),
        text: z
          .string()
          .max(perDocument)
          .refine((s) => s.trim() && plain(s)),
      }),
    )
    .min(1)
    .max(maxDocuments),
  allowExternal: z.boolean().default(false),
  reasoning: z.boolean().optional(),
  requestId: z.uuid().optional(),
  previousId: z.uuid().optional(),
})
export function intake(payload) {
  checkLengths(payload?.documents)
  const result = schema.safeParse(payload)
  if (!result.success)
    fail(400, 'Provide a title, precise revision and up to eight plain text evidence sources.')
  const data = result.data
  if (data.reasoning && !data.allowExternal)
    fail(400, 'Confirm sharing excerpts before requesting AI reasoning.')
  checkLengths(data.documents)
  if (new Set(data.documents.map((d) => d.name.toLowerCase())).size !== data.documents.length)
    fail(400, 'Give each source a unique name.')
  if (
    prohibited.test(data.title + ' ' + data.revision) ||
    data.documents.some(
      (d) => prohibited.test(d.text) || prohibited.test(d.name) || /\.sol$/i.test(d.name),
    )
  )
    fail(
      400,
      'Remove code and credentials. Submit only release documentation and authorized test records.',
    )
  return data
}

// A draft may be incomplete. Never persist model consent or a submission ID.
const draftLabel = z
  .string()
  .max(100)
  .refine((s) => plain(s) && !prohibited.test(s) && !/\.sol$/i.test(s))
const draftText = z
  .string()
  .max(perDocument)
  .refine((s) => plain(s) && !prohibited.test(s))
const source = z.object({ name: draftLabel, text: draftText, type: draftLabel.optional() })
const draftSchema = source.extend({
  title: draftLabel,
  revision: draftLabel,
  manualTitle: z.boolean().optional(),
  manualRevision: z.boolean().optional(),
  mode: z.enum(['light', 'standard']),
  docs: z.array(source).max(maxDocuments),
})
export function intakeDraft(value) {
  const parsed = draftSchema.safeParse(value)
  if (!parsed.success) fail(400, 'Draft not saved. Check source names, size, code and credentials.')
  const draft = parsed.data
  if (draft.docs.reduce((n, d) => n + d.text.length, draft.text.length) > total)
    fail(400, `Draft exceeds ${formatCount(total)} characters.`)
  return draft
}
