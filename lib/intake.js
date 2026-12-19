import { z } from 'zod'
import { fail } from './storage.js'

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
          .max(32000)
          .refine((s) => s.trim() && plain(s)),
      }),
    )
    .min(1)
    .max(8),
  allowExternal: z.boolean().default(false),
  reasoning: z.boolean().optional(),
  requestId: z.uuid().optional(),
  previousId: z.uuid().optional(),
})
export function intake(payload) {
  const result = schema.safeParse(payload)
  if (!result.success)
    fail(400, 'Provide a title, precise revision and up to eight plain text evidence sources.')
  const data = result.data
  if (data.reasoning && !data.allowExternal)
    fail(400, 'Confirm sharing excerpts before requesting AI reasoning.')
  if (data.documents.reduce((sum, d) => sum + d.text.length, 0) > 32000)
    fail(400, 'Limit evidence to 32,000 characters.')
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
  .max(32000)
  .refine((s) => plain(s) && !prohibited.test(s))
const source = z.object({ name: draftLabel, text: draftText, type: draftLabel.optional() })
const draftSchema = source.extend({
  title: draftLabel,
  revision: draftLabel,
  manualTitle: z.boolean().optional(),
  manualRevision: z.boolean().optional(),
  mode: z.enum(['light', 'standard']),
  docs: z.array(source).max(8),
})
export function intakeDraft(value) {
  const parsed = draftSchema.safeParse(value)
  if (!parsed.success) fail(400, 'Draft not saved. Check source names, size, code and credentials.')
  const draft = parsed.data
  if (draft.docs.reduce((n, d) => n + d.text.length, draft.text.length) > 32000)
    fail(400, 'Draft exceeds 32,000 characters.')
  return draft
}
