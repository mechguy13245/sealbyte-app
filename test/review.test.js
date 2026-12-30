import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, verify as checkEd25519 } from 'node:crypto'
import test from 'node:test'
import { sharedView, transition, verify, view } from '../lib/review.js'

function keypair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return { privateKey, publicKey: publicKey.export({ type: 'spki', format: 'pem' }) }
}

const keys = keypair()
const now = '2026-12-18T10:15:00.000Z'
const later = (hours) => new Date(Date.parse(now) + hours * 3600000).toISOString()
const lead = 'private-lead-session'
const peer = 'private-peer-session'
const name = 'Martin Lee'
const returnArgs = { name: 'Emilia García', feedback: 'Private request for a clearer release boundary.' }

function draft() {
  return {
    id: 'rec01',
    title: 'Release approval',
    revision: 'v2.0',
    digest: 'e'.repeat(64),
    mode: 'standard',
    previous: { id: 'rec00', revision: 'v1.0', digest: '0'.repeat(64), internal: 'private-lineage' },
    version: 2,
    status: 'review',
    ownerId: lead,
    createdAt: now,
    updatedAt: now,
    lease: 'private-worker-lease',
    documents: [
      { name: 'manifest.txt', text: 'Scope v2.0. Internal appendix.', internal: 'private-trace' },
      { name: 'release.md', text: 'Scope v2.1. Restricted budget.', internal: 'private-trace' },
    ],
    analysis: {
      summary: 'Unapproved model summary mentions the secret budget.',
      metrics: { model: 'Test model', passages: 2, durationMs: 15, internal: 'private-model' },
      observations: [
        {
          id: 'revision',
          kind: 'conflict',
          title: 'Version mismatch',
          category: 'Revision',
          draft: 'The releases differ.',
          question: 'Which of the two references controls?',
          internal: 'private-trace',
          citations: [
            { source: 0, quote: 'Scope v2.0.', internal: 'private-citation' },
            { source: 1, quote: 'Scope v2.1.' },
          ],
        },
        {
          id: 'validation',
          kind: 'gap',
          title: 'Validation missing',
          category: 'Validation',
          draft: 'Text to be replaced.',
          question: 'Which controls apply?',
          citations: [],
        },
        {
          id: 'approval',
          kind: 'supported',
          title: 'Budget details',
          category: 'Commercial',
          draft: 'Excluded original statement.',
          question: 'Who signed?',
          citations: [{ source: 1, quote: 'Restricted budget.' }],
        },
      ],
    },
  }
}

function act(record, action, payload = {}, actor = lead, when = now, identity = keys) {
  const args = action === 'join' ? payload : { version: record.version, ...payload }
  const result = transition(record, action, args, { actor, now: when, ...identity })
  record.version++
  record.updatedAt = when
  return result
}

function denied(record, status, action, payload = {}, actor = lead, when = now, identity = keys) {
  const before = structuredClone(record)
  assert.throws(() => act(record, action, payload, actor, when, identity), { status }, action)
  assert.deepEqual(record, before, action + ' must not mutate on refusal')
}

function prepare() {
  const r = draft()
  act(r, 'decide', {
    observationId: 'revision',
    verdict: 'accept',
    text: 'Must never replace the original.',
  })
  act(r, 'decide', {
    observationId: 'validation',
    verdict: 'edit',
    text: 'Supply the final validation statement.',
  })
  act(r, 'decide', { observationId: 'approval', verdict: 'exclude', reason: 'Private commercial note.' })
  return r
}

function bound() {
  const r = prepare()
  const invitation = act(r, 'submit', { name })
  act(r, 'join', invitation, peer)
  return r
}

function sealed(identity = keys) {
  const r = bound()
  act(r, 'sign', { name: returnArgs.name }, peer, now, identity)
  return r
}

test('only the owner can resolve observations and only the engine draft can be accepted unchanged', () => {
  const r = draft()
  const choice = { observationId: 'revision', verdict: 'accept' }
  denied(r, 403, 'decide', choice, peer)
  denied(r, 409, 'decide', { ...choice, version: 0 })
  denied(r, 409, 'submit', { name })
  denied(r, 400, 'decide', { ...choice, observationId: '__proto__' })
  denied(r, 400, 'decide', { ...choice, verdict: 'override' })
  denied(r, 400, 'decide', { ...choice, verdict: 'edit', text: '  ' })
  denied(r, 400, 'decide', { ...choice, verdict: 'edit', text: 'a'.repeat(4001) })
  denied(r, 400, 'decide', { ...choice, verdict: 'exclude' })
  denied(r, 403, 'submit', { name }, peer)
  denied(r, 400, 'unknown_action')
  act(r, 'decide', { ...choice, text: 'Untrusted replacement' })
  assert.deepEqual(r.decisions.revision, { verdict: 'accept', text: 'The releases differ.', reason: '' })
  denied(r, 409, 'submit', { name })
  assert.throws(() => transition(r, 'decide', choice, { actor: lead, now }), { status: 409 })
  for (const status of ['failed', 'queued', 'running']) denied({ ...r, status }, 409, 'decide', choice)
})

test('release requires exact citations for each published claim, and only gaps can be uncited', () => {
  const r = prepare()
  const item = r.analysis.observations[0]
  for (const invalid of [
    [],
    [{ source: 0, quote: 'Scope v2.0.' }],
    [
      { source: 0, quote: 'Scope v2.0.' },
      { source: 0, quote: 'Scope v2.0.' },
    ],
    [null, { source: 1, quote: 'Scope v2.1.' }],
    [
      { source: 0, quote: 'Scope v2.0.' },
      { source: 1, quote: 'Invented text' },
    ],
    [
      { source: '0', quote: 'Scope v2.0.' },
      { source: 1, quote: 'Scope v2.1.' },
    ],
  ]) {
    item.citations = invalid
    denied(r, 409, 'submit', { name })
  }
  item.kind = 'supported'
  item.citations = []
  denied(r, 409, 'submit', { name })
  const duplicate = prepare()
  duplicate.analysis.observations[1].id = 'revision'
  denied(duplicate, 409, 'submit', { name })
  const changed = prepare()
  changed.decisions.revision.text = 'Different from what was accepted.'
  denied(changed, 409, 'submit', { name })
})

test('one-use invites expire, rotate, bind a different session and never appear in authorized views', () => {
  const r = prepare()
  denied(r, 400, 'submit', { name: '  ' })
  denied(r, 400, 'submit', { name: 'm'.repeat(101) })
  const invite = act(r, 'submit', { name })
  assert.equal(view(r, lead).inviteExpiresAt, later(24))
  assert.equal(view(r, lead).peerJoined, false)
  assert(!JSON.stringify(r).includes(invite.token))
  assert(!JSON.stringify(view(r, lead)).includes(r.invite.hash))
  denied(r, 404, 'join', invite, peer, later(24))
  const fresh = act(r, 'submit', { name })
  assert.notEqual(fresh.token, invite.token)
  denied(r, 404, 'join', invite, peer)
  denied(r, 403, 'join', fresh, lead)
  denied(r, 404, 'join', { token: 'fake' }, peer)
  denied(r, 403, 'sign', { name: returnArgs.name }, peer)
  denied(r, 409, 'decide', { observationId: 'revision', verdict: 'accept' })
  denied(r, 409, 'share')
  act(r, 'join', fresh, peer)
  assert.equal(r.invite, undefined)
  assert.equal(view(r, lead).peerJoined, true)
  denied(r, 404, 'join', fresh, peer)
  denied(r, 404, 'join', fresh, 'second user')
  denied(r, 409, 'submit', { name })
  denied(r, 403, 'decide', { observationId: 'revision', verdict: 'accept' }, peer)
})

test('both reviewer projections omit credentials, internal metadata and evidence attributes', () => {
  const r = bound()
  const queued = view({ ...r, status: 'queued', analysis: undefined, previous: undefined }, lead)
  assert.equal(queued.analysis, undefined)
  assert.equal(queued.previous, undefined)
  assert.deepEqual(queued.decisions, {})
  const fresh = draft()
  delete fresh.analysis.metrics
  assert.deepEqual(view(fresh, lead).analysis.metrics, {})
  assert.deepEqual(view(fresh, lead).decisions, {})
  assert.equal(
    view({ ...r, status: 'failed', error: { detail: 'private-trace' } }, lead).error,
    undefined,
  )
  assert.equal(
    view({ ...r, status: 'failed', error: 'Inference failed' }, lead).error,
    'Inference failed',
  )
  assert.equal(view({ ...r, status: 'running', retryAt: now }, lead).retryAt, now)
  assert.equal(view({ ...r, status: 'review', retryAt: now }, lead).retryAt, undefined)
  for (const outsider of [undefined, '', null, 'unknown'])
    assert.throws(() => view(r, outsider), { status: 404 })
  for (const actor of [lead, peer]) {
    const data = view(r, actor)
    assert.equal(data.role, actor === lead ? 'lead' : 'peer')
    assert.equal(data.documents[1].text, r.documents[1].text)
    assert.doesNotMatch(JSON.stringify(data), /private-|frozen|ownerId|peerId|lease":/)
    data.documents[0].text = 'modified output'
    data.analysis.observations[0].citations[0].quote = 'modified output'
    data.decisions.revision.text = 'modified output'
    assert(!JSON.stringify(r).includes('modified output'))
  }
})

test('wrong version, a mutated snapshot, self-approval and a false signing identity are blocked', () => {
  const r = bound()
  denied(r, 403, 'sign', { name: 'Other name' })
  denied(r, 403, 'sign', { name: 'Other name' }, 'someone else')
  denied(r, 400, 'sign', { name: ' MARTIN   LEE ' }, peer)
  denied(r, 400, 'sign', { name: 'M\u200bartin Lee' }, peer)
  denied(r, 409, 'sign', { name: returnArgs.name, version: r.version - 1 }, peer)
  denied(r, 503, 'sign', { name: returnArgs.name }, peer, now, {
    ...keys,
    publicKey: keypair().publicKey,
  })
  for (const update of [
    (x) => (x.documents[0].text += 'changed'),
    (x) => (x.revision = 'new'),
    (x) => (x.decisions.validation.text = 'revised'),
    (x) => (x.analysis.observations[1].question = 'new'),
    (x) => (x.previous.revision = 'changed'),
  ]) {
    const changed = structuredClone(r)
    update(changed)
    denied(changed, 409, 'sign', { name: returnArgs.name }, peer)
    denied(changed, 409, 'return', returnArgs, peer)
  }
})

test('peer feedback forces a fresh submission, preserves requester identity and never enters the report', () => {
  const r = bound()
  denied(r, 400, 'return', { ...returnArgs, feedback: '  ' }, peer)
  denied(r, 403, 'return', returnArgs)
  act(r, 'return', returnArgs, peer)
  assert.equal(view(r, lead).feedback, returnArgs.feedback)
  denied(r, 409, 'sign', { name: returnArgs.name }, peer)
  act(r, 'decide', {
    observationId: 'validation',
    verdict: 'edit',
    text: 'Awaiting the approved validation record.',
  })
  denied(r, 409, 'submit', { name: 'Another lead' })
  assert.deepEqual(act(r, 'submit', { name }), {})
  assert.equal(r.invite, undefined)
  denied(r, 409, 'sign', { name: 'Different peer' }, peer)
  act(r, 'sign', { name: returnArgs.name }, peer)
  assert.equal(r.report.items[1].text, 'Awaiting the approved validation record.')
  assert(!JSON.stringify(r.report).includes(returnArgs.feedback))
  denied(r, 409, 'return', returnArgs, peer)
  denied(r, 409, 'sign', { name: returnArgs.name }, peer)
  denied(r, 409, 'submit', { name })
  denied(r, 409, 'decide', { observationId: 'approval', verdict: 'accept' })
})

test('only reviewers see the latest feedback and up to 20 previous requests', () => {
  const r = bound()
  const messages = Array.from({ length: 23 }, (_, i) => 'Private request ' + (i + 1))
  for (const feedback of messages) {
    act(r, 'return', { ...returnArgs, feedback }, peer)
    act(r, 'submit', { name })
  }
  act(r, 'sign', { name: returnArgs.name }, peer)
  for (const actor of [lead, peer]) {
    const record = view(r, actor)
    assert.equal(record.feedback, messages.at(-1))
    assert.deepEqual(record.previousFeedback, messages.slice(2, -1))
    assert.equal(record.omittedFeedback, 2)
    record.previousFeedback.pop()
  }
  const { token } = act(r, 'share')
  assert.doesNotMatch(JSON.stringify(sharedView(r, token, now)), /Private request|feedback/i)
})

test('a shared report contains only the final statements and their cited excerpts', () => {
  const r = sealed()
  const { token } = act(r, 'share')
  const result = sharedView(JSON.parse(JSON.stringify(r)), token, now)
  assert.deepEqual(Object.keys(result), ['report', 'signed'])
  assert.equal(result.report.items.length, 2)
  assert.equal(result.report.items[0].text, 'The releases differ.')
  assert.deepEqual(result.report.items[0].citations, [
    { name: 'manifest.txt', quote: 'Scope v2.0.' },
    { name: 'release.md', quote: 'Scope v2.1.' },
  ])
  assert.equal(result.report.previous.digest, '0'.repeat(64))
  assert.doesNotMatch(
    JSON.stringify(result),
    /private-|Internal appendix|Budget|budget|Excluded|Text to be replaced|question|Unapproved|worker|feedback|decisions|documents|frozen|secret/,
  )
  assert(!JSON.stringify(result).includes(token))
  assert(!JSON.stringify(view(r, lead)).includes(r.sharing.hash))
  result.report.items[0].text = 'modified output'
  assert.equal(sharedView(r, token, now).report.items[0].text, 'The releases differ.')
  r.report.items.pop()
  assert.throws(() => sharedView(r, token, now), { status: 409 })
})

test('share grants rotate and revoke immediately and never outlive the record', () => {
  const r = sealed()
  denied(r, 403, 'share', {}, peer)
  const first = act(r, 'share')
  assert.equal(view(r, lead).shareExpiresAt, later(72))
  assert.equal(view(r, peer).shareExpiresAt, undefined)
  assert.throws(() => sharedView(r, first.token, later(72)), { status: 404 })
  assert.throws(() => sharedView(r, null, now), { status: 404 })
  const second = act(r, 'share')
  assert.throws(() => sharedView(r, first.token, now), { status: 404 })
  assert(sharedView(r, second.token, now))
  denied(r, 403, 'unshare', {}, peer)
  act(r, 'unshare')
  assert.throws(() => sharedView(r, second.token, now), { status: 404 })
  const expiring = prepare()
  expiring.expiresAt = later(2)
  act(expiring, 'submit', { name })
  assert.equal(view(expiring, lead).inviteExpiresAt, later(2))
  r.expiresAt = later(2)
  act(r, 'share')
  assert.equal(view(r, lead).shareExpiresAt, later(2))
})

test('canonical Ed25519 signature independently verifies sorted JSON, rejects reordered arrays and untrusted keys', () => {
  const { report, signed } = sealed()
  const sort = (value) =>
    Array.isArray(value)
      ? value.map(sort)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((k) => [k, sort(value[k])]),
          )
        : value
  const sorted = sort(report)
  const bytes = Buffer.from(JSON.stringify(sorted))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), signed.hash)
  assert(checkEd25519(null, bytes, keys.publicKey, Buffer.from(signed.signature, 'base64')))
  assert(verify(sorted, signed, keys.publicKey))
  assert(verify(report, signed))
  assert(!verify(report, signed, undefined))
  assert(!verify({ ...report, items: [...report.items].reverse() }, signed))
  assert(!verify({ ...report, unknown: 'injected' }, signed))
  assert(!verify(report, { ...signed, signature: 'not valid' }))
  assert(!verify(report, { ...signed, hash: '0'.repeat(64) }))
  assert(!verify(report, { ...signed, another: 'field' }))
  const alternate = sealed(keypair())
  assert(verify(report, alternate.signed))
  assert(!verify(report, alternate.signed, keys.publicKey))
  for (const malformed of [null, undefined, 42, {}, { items: [Infinity] }]) {
    assert(!verify(malformed, signed))
    assert(!verify(report, malformed))
  }
})

test('a draft with every item excluded needs an approved observation and a second reviewer', () => {
  const r = draft()
  for (const { id } of r.analysis.observations)
    act(r, 'decide', { observationId: id, verdict: 'exclude', reason: 'Outside this release.' })
  denied(r, 409, 'submit', { name })
  act(r, 'decide', { observationId: 'revision', verdict: 'accept' })
  const token = act(r, 'submit', { name })
  denied(r, 403, 'sign', { name })
  act(r, 'join', token, peer)
  act(r, 'sign', { name: returnArgs.name }, peer)
  assert.equal(r.report.items.length, 1)
  assert.match(r.report.summary, /Reviewers approved 1 finding about this release: 0 supported/)
  assert.match(r.report.summary, /Resolve the open finding/)
  assert.match(r.report.summary, /does not certify/)
  assert(!JSON.stringify(r.report).includes('budget'))
})

test('a reviewer sets the status and title that the signed report carries', () => {
  const r = draft()
  const correction = {
    observationId: 'approval',
    verdict: 'edit',
    text: 'Approval is not complete: 3 of 4 required confirmations are recorded.',
    kind: 'gap',
    title: 'Approval threshold not met',
  }
  denied(r, 400, 'decide', { ...correction, verdict: 'accept' })
  denied(r, 400, 'decide', { ...correction, kind: 'approved' })
  denied(r, 400, 'decide', { ...correction, title: ' ' })
  act(r, 'decide', correction)
  assert.deepEqual(view(r, lead).decisions.approval, {
    verdict: 'edit',
    text: correction.text,
    reason: '',
    kind: 'gap',
    title: 'Approval threshold not met',
  })
  // Support always needs a quoted excerpt, even when a reviewer asserts it.
  const unsupported = { observationId: 'validation', verdict: 'edit', text: 'All tests passed.' }
  denied(r, 409, 'decide', { ...unsupported, kind: 'supported' })
  act(r, 'decide', { ...unsupported, text: 'No test run was supplied.', kind: 'gap' })
  // A model conflict can be downgraded to a gap without its pair of excerpts.
  act(r, 'decide', { observationId: 'revision', verdict: 'accept' })
  const token = act(r, 'submit', { name })
  act(r, 'join', token, peer)
  act(r, 'sign', { name: returnArgs.name }, peer)
  const byId = Object.fromEntries(r.report.items.map((item) => [item.id, item]))
  assert.equal(byId.approval.kind, 'gap')
  assert.equal(byId.approval.title, 'Approval threshold not met')
  assert.equal(byId.approval.text, correction.text)
  assert.equal(byId.revision.kind, 'conflict')
  assert.equal(byId.validation.kind, 'gap')
  assert.match(
    r.report.summary,
    /^Reviewers approved 3 findings about this release: 0 supported, 2 evidence gaps and 1 conflict\. Resolve the 3 open findings/,
  )
  const sha = (text) => createHash('sha256').update(text).digest('hex')
  assert.deepEqual(r.report.sources, [
    { name: 'manifest.txt', sha256: sha('Scope v2.0. Internal appendix.') },
    { name: 'release.md', sha256: sha('Scope v2.1. Restricted budget.') },
  ])
  assert(verify(r.report, r.signed, keys.publicKey))
})

test('verification fails closed for malformed signatures, unexpected key material and deep input', () => {
  const { report, signed } = sealed()
  const bytes = Buffer.from(signed.signature, 'base64')
  bytes[0] ^= 1
  for (const signature of [bytes.toString('base64'), '!'.repeat(88), 'a'.repeat(88)]) {
    assert.equal(verify(report, { ...signed, signature }), false)
  }
  for (const publicKey of ['invalid', signed.publicKey + '\n', '-----BEGIN PUBLIC KEY-----\n']) {
    assert.equal(verify(report, { ...signed, publicKey }), false)
  }
  const deep = { items: [] }
  let node = deep
  for (let index = 0; index < 50; index++) {
    node.child = {}
    node = node.child
  }
  assert.equal(verify(deep, signed), false)
  assert.equal(verify({ ...report, title: '\ud800' }, signed), false)
})

test('reviewers retain contextual joiners but cannot use them to distinguish names', () => {
  const r = prepare()
  const title = 'क्\u200Dष 👩🏽\u200D💻'
  const edit = { observationId: 'validation', verdict: 'edit', text: 'Check again.', title }
  for (const bad of ['\u200D', 'A\u200CB', 'می\u200C\u200Cنا', 'a\u202Eb', 'a\u0000b', 'a\u200Bb']) {
    denied(r, 400, 'decide', { ...edit, title: bad })
    denied(r, 400, 'submit', { name: bad })
  }
  act(r, 'decide', edit)
  const leadName = 'علی\u200Cرضا'
  const peerName = 'क्\u200Dषितिज 👨\u200D👩\u200D👧'
  const token = act(r, 'submit', { name: leadName })
  act(r, 'join', token, peer)
  denied(r, 400, 'sign', { name: 'علیرضا' }, peer)
  act(r, 'sign', { name: peerName }, peer)
  assert.equal(r.report.leadName, leadName)
  assert.equal(r.report.peerName, peerName)
  assert.equal(r.report.items.find((item) => item.id === 'validation').title, title)
})

test('signed approvals preserve the threshold and every counted signer', () => {
  const r = draft()
  const quotes = ['Release: v2.0', 'Threshold: 2 of 3', 'Ana,confirmed', 'Ben,confirmed']
  r.documents[0].text = quotes.join('\n')
  const approval = r.analysis.observations.find((o) => o.id === 'approval')
  approval.citations = quotes.map((quote) => ({ source: 0, quote }))
  r.analysis.observations = [approval]
  act(r, 'decide', { observationId: 'approval', verdict: 'accept' })
  const token = act(r, 'submit', { name })
  act(r, 'join', token, peer)
  act(r, 'sign', { name: returnArgs.name }, peer)
  assert.deepEqual(
    r.report.items[0].citations.map((c) => c.quote),
    quotes,
  )
})
