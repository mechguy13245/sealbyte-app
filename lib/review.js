import {
  createHash,
  createPublicKey,
  randomBytes,
  sign,
  timingSafeEqual,
  verify as verifySignature,
} from 'node:crypto'

const sha = (data) => createHash('sha256').update(data).digest('hex')
const pick = (source, fields) =>
  Object.fromEntries(
    fields
      .filter((key) => Object.hasOwn(source, key) && source[key] !== undefined)
      .map((key) => [key, source[key]]),
  )

function requireThat(ok, status, message) {
  if (!ok) throw Object.assign(new Error(message), { status })
}

function text(value, label, limit = 4000) {
  const result = typeof value === 'string' ? value.trim() : ''
  requireThat(
    result.length > 0 &&
      result.length <= limit &&
      result.isWellFormed() &&
      !/[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(result.replace(/[\r\n\t]/g, '')),
    400,
    label + ' is required and must be at most ' + limit + ' characters.',
  )
  return result
}

function reviewerName(input, existing, other) {
  const name = text(input, 'Reviewer name', 100).normalize('NFKC').replace(/\s+/gu, ' ')
  requireThat(name.length <= 100 && !/\p{Cf}/u.test(name), 400, 'Use a plain reviewer name.')
  requireThat(!existing || name === existing, 409, 'Keep the original reviewer name for this release.')
  requireThat(
    name.toLowerCase() !== other?.toLowerCase(),
    400,
    'Identify the two reviewers by distinct names.',
  )
  return name
}

// Sign UTF-8 bytes of the whole report. Recursively sort JSON object keys by
// UTF-16 code unit, preserve array order, and use JSON.stringify for scalars.
function canonical(value, depth = 0) {
  if (depth > 32) throw new TypeError('Report is too deeply nested.')
  const nested = (item) => canonical(item, depth + 1)
  if (Array.isArray(value)) return '[' + value.map(nested).join(',') + ']'
  if (value && typeof value === 'object') {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + nested(value[key]))
        .join(',') +
      '}'
    )
  }
  if (
    value === null ||
    typeof value === 'boolean' ||
    Number.isFinite(value) ||
    (typeof value === 'string' && value.isWellFormed())
  )
    return JSON.stringify(value)
  throw new TypeError('Invalid JSON value in report.')
}

// Supply the configured PEM to verify origin. With two arguments this checks
// integrity against the embedded key only, e.g. when reopening a saved record.
export function verify(report, signed, trustedKey) {
  try {
    if (
      !report ||
      !Array.isArray(report.items) ||
      !signed ||
      Object.keys(signed).sort().join(',') !== 'hash,publicKey,signature' ||
      typeof signed.publicKey !== 'string' ||
      signed.publicKey.length > 256 ||
      !signed.publicKey.startsWith('-----BEGIN PUBLIC KEY-----') ||
      (arguments.length >= 3 && trustedKey !== signed.publicKey) ||
      typeof signed.signature !== 'string' ||
      signed.signature.length !== 88
    )
      return false
    const bytes = Buffer.from(canonical(report))
    if (sha(bytes) !== signed.hash) return false
    const key = createPublicKey(signed.publicKey)
    const signature = Buffer.from(signed.signature, 'base64')
    return (
      key.asymmetricKeyType === 'ed25519' &&
      key.export({ format: 'pem', type: 'spki' }) === signed.publicKey &&
      signature.length === 64 &&
      signature.toString('base64') === signed.signature &&
      verifySignature(null, bytes, key, signature)
    )
  } catch {
    return false
  }
}

function grant(record, now, hours) {
  const token = randomBytes(32).toString('base64url')
  const cutoff = Date.parse(now) + hours * 3600000
  const end = record.expiresAt ? Math.min(cutoff, Date.parse(record.expiresAt)) : cutoff
  return { token, secret: { hash: sha(token), expiresAt: new Date(end).toISOString() } }
}

function valid(grant, token, now) {
  return (
    grant &&
    Date.parse(grant.expiresAt) > Date.parse(now) &&
    typeof token === 'string' &&
    /^[\w-]{43}$/.test(token) &&
    typeof grant.hash === 'string' &&
    /^[0-9a-f]{64}$/.test(grant.hash) &&
    timingSafeEqual(Buffer.from(sha(token)), Buffer.from(grant.hash))
  )
}

function roleOf(record, actor) {
  if (actor && record.ownerId === actor) return 'lead'
  if (actor && record.peerId === actor) return 'peer'
  return undefined
}

function scope(record) {
  const fields = pick(record, ['title', 'revision', 'mode', 'digest'])
  if (record.previous) fields.previous = pick(record.previous, ['id', 'revision', 'digest'])
  return fields
}

function publicDecision(d) {
  return pick(d, ['verdict', 'text', 'reason'])
}

export function view(record, actor) {
  const role = roleOf(record, actor)
  requireThat(role, 404, 'Review unavailable.')
  const result = {
    ...scope(record),
    ...pick(record, [
      'id',
      'createdAt',
      'updatedAt',
      'expiresAt',
      'version',
      'status',
      'allowExternal',
      'reasoning',
      'recheckedAt',
      'editor',
      'gateway',
      'leadName',
      'peerName',
      'feedback',
    ]),
    role,
    peerJoined: Boolean(record.peerId),
    documents: record.documents.map((d) => pick(d, ['name', 'text'])),
    decisions: {},
  }
  if (record.status === 'failed' && typeof record.error === 'string') result.error = record.error
  if (record.status === 'running' && typeof record.retryAt === 'string') result.retryAt = record.retryAt
  if (record.previousFeedback) result.previousFeedback = [...record.previousFeedback]
  if (record.omittedFeedback) result.omittedFeedback = record.omittedFeedback
  if (role === 'lead') {
    if (record.invite) result.inviteExpiresAt = record.invite.expiresAt
    if (record.sharing) result.shareExpiresAt = record.sharing.expiresAt
  }
  if (record.analysis) {
    const { summary, observations, metrics } = record.analysis
    result.analysis = {
      summary,
      observations: observations.map((o) => ({
        ...pick(o, ['id', 'title', 'category', 'kind', 'draft', 'question', 'rationale', 'caveat']),
        citations: o.citations.map((c) => pick(c, ['source', 'quote'])),
      })),
      metrics: pick(metrics ?? {}, [
        'model',
        'passages',
        'durationMs',
        'duplicates',
        'skipped',
        'generated',
        'reasoning',
        'excerpts',
        'reviewed',
        'rejected',
      ]),
    }
    result.decisions = Object.fromEntries(
      observations
        .filter((o) => Object.hasOwn(record.decisions ?? {}, o.id))
        .map((o) => [o.id, publicDecision(record.decisions[o.id])]),
    )
  }
  if (record.status === 'signed') Object.assign(result, edition(record))
  return result
}

function edition(record) {
  requireThat(verify(record.report, record.signed), 409, 'The report could not be verified.')
  return structuredClone({ report: record.report, signed: record.signed })
}

export function sharedView(record, token, now = new Date().toISOString()) {
  requireThat(
    record.status === 'signed' && valid(record.sharing, token, now),
    404,
    'Report link unavailable or expired.',
  )
  return edition(record)
}

function observations(record) {
  const items = record.analysis?.observations
  requireThat(
    Array.isArray(items) &&
      items.length &&
      items.length <= 10 &&
      new Set(items.map((o) => o.id)).size === items.length &&
      items.every(
        (o) => typeof o.id === 'string' && o.id.length && !Object.hasOwn(Object.prototype, o.id),
      ),
    409,
    'A completed model run with distinct observation IDs is required.',
  )
  return items
}

function decide(record, input) {
  requireThat(['review', 'returned'].includes(record.status), 409, 'This draft is frozen.')
  const item = observations(record).find((o) => o.id === input.observationId)
  requireThat(item, 400, 'Choose an observation in this review.')
  const { verdict } = input
  requireThat(
    ['accept', 'edit', 'exclude', 'resolve'].includes(verdict),
    400,
    'Choose a valid decision.',
  )
  if (verdict === 'resolve')
    requireThat(
      item.kind === 'supported' && item.citations?.length,
      409,
      'Recheck with supporting evidence before resolving this finding.',
    )
  const decision = {
    verdict,
    text:
      verdict === 'exclude'
        ? ''
        : text(verdict === 'accept' ? item.draft : input.text, 'Observation text'),
    reason: verdict === 'exclude' ? text(input.reason, 'Reason for exclusion') : '',
  }
  record.decisions = { ...record.decisions, [item.id]: decision }
}

function approvedItems(record) {
  const items = []
  for (const observation of observations(record)) {
    const { id, title, category, kind, citations } = observation
    const d = record.decisions?.[id]
    requireThat(
      d && ['accept', 'edit', 'exclude', 'resolve'].includes(d.verdict),
      409,
      'Decide every observation before submitting.',
    )
    if (d.verdict === 'exclude') {
      text(d.reason, 'Reason for exclusion')
      continue
    }
    requireThat(d.verdict !== 'resolve' || kind === 'supported', 409, 'Resolve only supported findings.')
    const statement = text(d.text, 'Observation text')
    requireThat(
      d.verdict !== 'accept' || statement === observation.draft.trim(),
      409,
      'Recheck the accepted statement.',
    )
    requireThat(
      ['supported', 'gap', 'conflict'].includes(kind) &&
        Array.isArray(citations) &&
        citations.length >= (kind === 'gap' ? 0 : kind === 'conflict' ? 2 : 1) &&
        citations.length <= 2 &&
        citations.every((c) => c && typeof c.quote === 'string') &&
        new Set(citations.map((c) => c.quote.trim())).size === citations.length,
      409,
      'An approved statement needs its supporting evidence.',
    )
    items.push({
      id,
      title,
      category,
      kind,
      text: statement,
      citations: citations.map(({ source, quote }) => {
        const doc = Number.isInteger(source) && record.documents[source]
        requireThat(
          doc && quote.trim() && quote.length <= 350 && doc.text.includes(quote),
          409,
          'A citation no longer matches the supplied evidence.',
        )
        return { name: doc.name, quote }
      }),
    })
  }
  requireThat(items.length, 409, 'Approve at least one observation before submitting.')
  return items
}

// The service increments record.version on every write, including joining.
// Freeze content separately so a new invite can never silently reapprove edits.
function fingerprint(record, leadName) {
  return sha(
    canonical({
      id: record.id,
      ...scope(record),
      leadName,
      documents: record.documents,
      observations: record.analysis.observations,
      decisions: record.decisions,
      summary: record.analysis.summary,
    }),
  )
}

function checkFrozen(record) {
  requireThat(
    record.status === 'peer' && record.frozen === fingerprint(record, record.leadName),
    409,
    'The submitted draft changed. Review the latest version.',
  )
}

function submit(record, input, ctx) {
  const reissue = record.status === 'peer' && !record.peerId
  requireThat(
    reissue || ['review', 'returned'].includes(record.status),
    409,
    'This draft cannot be submitted.',
  )
  if (reissue) checkFrozen(record)
  const leadName = reviewerName(input.name, record.leadName, record.peerName)
  approvedItems(record)
  const frozen = fingerprint(record, leadName)
  const invitation = record.peerId ? null : grant(record, ctx.now, 24)
  Object.assign(record, { leadName, status: 'peer', frozen })
  if (invitation) {
    record.invite = invitation.secret
    return { token: invitation.token }
  }
  return {}
}

function issue(record, peerName, ctx) {
  const items = approvedItems(record)
  const count = items.length
  const report = {
    ...scope(record),
    leadName: record.leadName,
    peerName,
    issuedAt: ctx.now,
    summary:
      (count === 1 ? 'One observation was' : count + ' observations were') +
      ' approved for this release. This assessment covers only the submitted records and does not certify software safety.',
    items,
  }
  const bytes = Buffer.from(canonical(report))
  requireThat(
    ctx.privateKey?.asymmetricKeyType === 'ed25519' && ctx.publicKey,
    503,
    'Signing is unavailable.',
  )
  const signed = {
    hash: sha(bytes),
    signature: sign(null, bytes, ctx.privateKey).toString('base64'),
    publicKey: ctx.publicKey,
  }
  requireThat(verify(report, signed, ctx.publicKey), 503, 'Signing keys do not match.')
  Object.assign(record, { peerName, report, signed, status: 'signed' })
}

export function transition(record, action, payload, ctx) {
  const { actor, now } = ctx
  requireThat(typeof actor === 'string' && actor, 403, 'Session required.')
  const role = roleOf(record, actor)
  if (action === 'join') {
    requireThat(role !== 'lead', 403, 'The lead cannot review their own submission.')
    requireThat(
      !record.peerId && record.status === 'peer' && valid(record.invite, payload.token, now),
      404,
      'Invitation unavailable or expired.',
    )
    checkFrozen(record)
    record.peerId = actor
    delete record.invite
    return {}
  }
  requireThat(
    ['decide', 'submit', 'return', 'sign', 'share', 'unshare'].includes(action),
    400,
    'Unknown review action.',
  )
  requireThat(
    role === (['return', 'sign'].includes(action) ? 'peer' : 'lead'),
    403,
    'This role cannot perform that action.',
  )
  requireThat(
    Number.isSafeInteger(payload.version) && record.version === payload.version,
    409,
    'This review changed. Reload the latest version.',
  )
  if (action === 'decide') decide(record, payload)
  if (action === 'submit') return submit(record, payload, ctx)
  if (action === 'return' || action === 'sign') {
    checkFrozen(record)
    const name = reviewerName(payload.name, record.peerName, record.leadName)
    if (action === 'sign') issue(record, name, ctx)
    else {
      const feedback = text(payload.feedback, 'Review feedback')
      // Retain the latest request separately, including on records created before history existed.
      if (record.feedback) {
        const previous = [...(record.previousFeedback ?? []), record.feedback]
        if (previous.length > 20) {
          previous.shift()
          record.omittedFeedback = (record.omittedFeedback ?? 0) + 1
        }
        record.previousFeedback = previous
      }
      Object.assign(record, { status: 'returned', peerName: name, feedback })
      delete record.frozen
    }
  }
  if (action === 'share' || action === 'unshare') {
    requireThat(record.status === 'signed', 409, 'Only signed reports can be shared.')
    if (action === 'share') {
      edition(record)
      const link = grant(record, now, 72)
      record.sharing = link.secret
      return { token: link.token }
    }
    delete record.sharing
  }
  return {}
}
