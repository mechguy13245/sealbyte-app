import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { analyze, hasReviewableText } from './engine.js'
import { embed, MODEL } from './model.js'
import { externalEditor, GatewayLimit } from './gateway.js'
import { view, transition, verify, sharedView } from './review.js'
import { intake } from './intake.js'
import { store, DAY, fail } from './storage.js'

const iso = (ms) => new Date(ms).toISOString()
const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const expired = (value) => Date.parse(value.expiresAt) <= Date.now()
const missing = () => fail(404, 'Review unavailable or expired.')
const key = (id) => 'review-' + id
function version(record, expected) {
  if (record.version !== expected) fail(409, 'This review changed. Reload the latest version.')
}

export function workspace(config, { database = store(config), infer = analyze, schedule } = {}) {
  const { read, write, remove } = database
  const model = MODEL
  const generate = externalEditor(config)
  async function retrieve(id) {
    if (!z.uuid().safeParse(id).success) missing()
    const row = await read(key(id))
    if (!row || expired(row.value)) missing()
    return row
  }

  // Retry updates to private indexes and counters. Review decisions never auto-retry.
  async function update(path, change) {
    for (let n = 0; n < 4; n++) {
      const before = await read(path)
      const value = await change(before?.value)
      if (value === before?.value || (!value && !before)) return
      try {
        if (!value) await remove(path, before.etag)
        else await write(path, value, before?.etag)
        return
      } catch (error) {
        if (error.status !== 409 || n === 3) throw error
      }
    }
  }
  async function indexedRole(actor, row) {
    if (row.role) return row
    // Legacy indexes mixed both roles. Count an uncommitted create as a lead
    // reservation even if its record isn't readable yet.
    const found = await read(key(row.id))
    return { ...row, role: found?.value.peerId === actor ? 'peer' : 'lead' }
  }
  async function oldestSigned(actor, peers) {
    const completed = await Promise.all(
      peers.map(async (row) => {
        const record = (await read(key(row.id)))?.value
        if (record?.peerId === actor && record.status === 'signed')
          return { row, issuedAt: record.report.issuedAt }
      }),
    )
    return completed.filter(Boolean).sort((a, b) => a.issuedAt.localeCompare(b.issuedAt))[0]?.row
  }
  async function index(actor, record, { add = true, requestId, restore } = {}) {
    let existing, displaced
    const role = actor === record.ownerId ? 'lead' : 'peer'
    await update('index-' + actor, async (old) => {
      displaced = undefined
      const active = (old?.rows || []).filter((row) => !expired(row))
      let rows = active.filter((row) => row.id !== record.id)
      if (add) {
        // Reserve the submission in this browser's private index atomically.
        // An interrupted response can be retried without a second review.
        if (requestId) {
          existing = rows.find((row) => row.requestId === requestId)
          if (existing) return old
        }
        const classified = await Promise.all(rows.map((row) => indexedRole(actor, row)))
        const leads = classified.filter((row) => row.role === 'lead')
        const peers = classified.filter((row) => row.role === 'peer')
        if (role === 'lead' && leads.length >= 30)
          fail(429, 'You lead 30 active reviews. Remove a review you lead before creating another.')
        if (role === 'peer' && peers.length >= 60) {
          displaced = await oldestSigned(actor, peers)
          if (!displaced)
            fail(
              429,
              'You have 60 pending peer reviews. Finish one or ask a lead to remove an old review before joining another.',
            )
          peers.splice(peers.indexOf(displaced), 1)
        }
        const group = role === 'lead' ? leads : peers
        group.push({ id: record.id, expiresAt: record.expiresAt, requestId, role })
        rows = [...leads, ...peers]
      } else if (restore && active.length > rows.length && !expired(restore)) {
        rows.push(restore)
      }
      if (!rows.length) return null
      return { rows, expiresAt: iso(Math.max(...rows.map((row) => Date.parse(row.expiresAt)))) }
    })
    return { existing: existing?.id, displaced }
  }
  async function history(actor, includeRecords) {
    const list = includeRecords ? await read('index-' + actor) : null
    const rows = list?.value.rows.filter((row) => !expired(row)) || []
    const records = await Promise.all(
      rows.map(async (row) => {
        const found = await read(key(row.id))
        if (!found || expired(found.value)) return null
        const { id, title, revision, status, updatedAt, ownerId, peerId } = found.value
        if (actor !== ownerId && actor !== peerId) return null
        return { id, title, revision, status, updatedAt, role: ownerId === actor ? 'lead' : 'peer' }
      }),
    )
    return {
      records: records.filter(Boolean).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      model,
      generationAvailable: !!generate,
      generator: config.generator,
      gateway: config.gateway,
    }
  }
  async function rate(network, purpose = 'review') {
    if (!network) return
    const hour = Math.floor(Date.now() / 3600000)
    // An exhausted inference allowance must never lock a person out of saved
    // work. Keep the existing review counter and cap account attempts separately.
    const account = purpose === 'account'
    const control = ['management', 'invitation', 'shared', 'request'].includes(purpose)
    const prefix = account ? 'authrate-' : control ? purpose + 'rate-' : 'rate-'
    const allowance = account ? 12 : purpose === 'request' ? 10 : control ? 120 : 50
    await update(prefix + network + '-' + hour, (old) => {
      if (old?.count >= allowance)
        fail(
          429,
          account
            ? 'Sign-in limit reached. Try again next hour.'
            : control
              ? 'Request limit reached. Try again next hour.'
              : 'Review limit reached. Try again next hour.',
        )
      return { count: (old?.count || 0) + 1, expiresAt: iso((hour + 1) * 3600000) }
    })
  }
  async function create(payload, actor, network) {
    const { previousId, requestId, ...input } = intake(payload)
    if (!hasReviewableText(input.documents, input.revision))
      fail(
        400,
        'No usable release evidence found. Add plain text notes without instructions, code or secrets.',
      )
    if (input.reasoning && config.gateway !== 'Mastra') fail(400, 'AI reasoning is unavailable.')
    if (input.allowExternal && !generate) fail(400, 'External editing is disabled for this workspace.')
    if (
      input.allowExternal &&
      (payload.gateway !== config.gateway ||
        (config.gateway === 'Mastra' && payload.editor !== config.generator))
    )
      fail(409, 'The external model changed. Reload and confirm the model before sharing excerpts.')
    let previous
    if (previousId) {
      const { value: prior } = await retrieve(previousId)
      if (prior.ownerId !== actor) missing()
      if (prior.status !== 'signed') fail(409, 'Reassess a signed report.')
      if (prior.revision === input.revision) fail(400, 'Use a new revision for reassessment.')
      previous = { id: prior.id, revision: prior.revision, digest: prior.digest }
    }
    await rate(network)
    const now = Date.now()
    const record = {
      id: randomUUID(),
      ...input,
      ownerId: actor,
      digest: hash(input),
      version: 1,
      status: 'queued',
      createdAt: iso(now),
      updatedAt: iso(now),
      expiresAt: iso(now + 30 * DAY),
      ...(previous ? { previous } : {}),
      ...(input.allowExternal
        ? { editor: config.generator, gateway: config.gateway, projectId: config.projectId }
        : {}),
    }
    const { existing } = await index(actor, record, { requestId })
    if (existing) {
      const prior = (await read(key(existing)))?.value
      if (!prior) fail(409, 'This review is still being saved. Check review history before retrying.')
      if (
        expired(prior) ||
        prior.ownerId !== actor ||
        prior.digest !== record.digest ||
        prior.previous?.id !== previousId ||
        prior.editor !== record.editor ||
        prior.gateway !== record.gateway ||
        prior.projectId !== record.projectId
      )
        fail(409, 'This submission has changed. Check review history before retrying.')
      return { record: view(prior, actor) }
    }
    try {
      await write(key(record.id), record)
    } catch (error) {
      await index(actor, record, { add: false })
      throw error
    }
    if (schedule && !record.allowExternal) {
      let timer
      try {
        await Promise.race([
          schedule(record.id),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('Timed out')), 2500)
          }),
        ])
      } catch {
        console.warn('Background recovery unavailable')
      } finally {
        clearTimeout(timer)
      }
    }
    return { record: view(record, actor) }
  }
  async function save(row) {
    const record = row.value
    if (expired(record)) missing()
    record.updatedAt = iso(Date.now())
    record.version++
    row.etag = await write(key(record.id), record, row.etag)
  }
  function ready(record) {
    return (
      ['queued', 'failed'].includes(record.status) ||
      (record.status === 'running' && Date.parse(record.retryAt) <= Date.now())
    )
  }
  function checkEditor(record) {
    if (
      record.allowExternal &&
      (!generate ||
        record.editor !== config.generator ||
        record.gateway !== config.gateway ||
        record.projectId !== config.projectId)
    )
      fail(409, 'The authorized external editor is unavailable.')
  }
  function evaluate(input) {
    return infer(input, { embed, model, generate: input.allowExternal ? generate : undefined })
  }
  async function recheck(row, actor, payload, network) {
    const record = row.value
    if (!['review', 'returned'].includes(record.status)) fail(409, 'This draft is frozen.')
    const prior = record.analysis.observations
    if (!prior.some((o) => o.id === payload.observationId))
      fail(400, 'Choose an observation in this review.')
    checkEditor(record)
    if (record.allowExternal && payload.allowExternal !== true)
      fail(400, 'Confirm sharing excerpts again before rechecking.')
    const { title, revision, mode, documents, allowExternal, reasoning } = record
    const input = intake({
      title,
      revision,
      mode,
      allowExternal,
      ...(reasoning !== undefined && { reasoning }),
      documents: payload.document === undefined ? documents : [...documents, payload.document],
    })
    if (payload.document !== undefined) {
      const addition = input.documents.at(-1)
      if (documents.some((d) => d.text.trim() === addition.text.trim()))
        fail(400, 'This source is already attached.')
      if (!hasReviewableText([addition], revision)) fail(400, 'Add usable release evidence.')
    }
    await rate(network)
    // Analyze against a snapshot. The conditional write below rejects a concurrent
    // edit, submission or deletion. A failed model call never replaces the draft.
    let analysis
    try {
      analysis = await evaluate(input)
    } catch (error) {
      if (error instanceof GatewayLimit)
        fail(429, 'The daily model limit was reached. Retry after midnight UTC.')
      fail(503, 'Recheck failed. The previous review is unchanged. Try again.')
    }
    const unchanged = new Set(
      analysis.observations
        .filter(
          (o) =>
            o.id !== payload.observationId &&
            prior.some((old) => old.id === o.id && hash(old) === hash(o)),
        )
        .map((o) => o.id),
    )
    record.decisions = Object.fromEntries(
      Object.entries(record.decisions || {}).filter(([id]) => unchanged.has(id)),
    )
    Object.assign(record, {
      documents: input.documents,
      digest: hash(input),
      analysis,
      recheckedAt: iso(Date.now()),
    })
    await save(row)
    return { record: view(record, actor) }
  }
  async function run(row, actor) {
    const record = row.value
    if (!ready(record)) fail(409, 'This run has started or is complete. Reload for the latest result.')
    checkEditor(record)
    if ((record.attempts || 0) >= 4) fail(429, 'Run limit reached. Start a fresh review.')
    record.attempts = (record.attempts || 0) + 1
    record.status = 'running'
    record.retryAt = iso(Date.now() + 120000)
    delete record.error
    await save(row)
    try {
      const { title, revision, documents, mode, allowExternal, reasoning } = record
      record.analysis = await evaluate({
        title,
        revision,
        documents,
        mode,
        allowExternal,
        ...(reasoning && { reasoning }),
      })
      record.status = 'review'
    } catch (error) {
      record.status = 'failed'
      if (error instanceof GatewayLimit)
        record.error =
          'The daily model limit was reached. Retry after midnight UTC or start a built-in review.'
      else
        record.error = record.allowExternal
          ? 'Model or excerpt selection failed. Retry, or submit a new built-in review.'
          : 'Model analysis could not finish. Retry with the saved evidence.'
    }
    delete record.retryAt
    await save(row)
    return { record: view(record, actor) }
  }
  async function recover(id) {
    try {
      const row = await retrieve(id)
      const record = row.value
      if (record.status === 'running' && !ready(record)) return 'busy'
      if (!ready(record) || record.status === 'failed' || record.allowExternal) return 'skipped'
      return (await run(row, record.ownerId)).record.status
    } catch (error) {
      if ([404, 409, 429].includes(error.status)) return 'skipped'
      throw error
    }
  }
  async function request(action, payload, actor, network) {
    if (action === 'verify') return { valid: verify(payload.report, payload.signed, config.publicKey) }
    if (!actor) fail(403, 'Open this workspace with browser cookies enabled.')
    if (action === 'list') return history(actor, payload.history !== false)
    if (action === 'create') return create(payload, actor, network)
    const row = await retrieve(payload.id)
    const record = row.value
    if (action === 'shared') return sharedView(record, payload.token)
    if (action !== 'join' && actor !== record.ownerId && actor !== record.peerId) missing()
    if (action === 'get') return { record: view(record, actor) }
    if (['run', 'remove', 'recheck'].includes(action)) {
      if (actor !== record.ownerId) fail(403, 'Only the lead can perform this action.')
      version(record, payload.version)
      if (action === 'recheck') return recheck(row, actor, payload, network)
      if (action === 'run') {
        await rate(network)
        return run(row, actor)
      }
      await remove(key(record.id), row.etag)
      await Promise.all(
        [actor, record.peerId].filter(Boolean).map((id) => index(id, record, { add: false })),
      )
      return { removed: true }
    }
    const result = transition(record, action, payload, {
      actor,
      now: iso(Date.now()),
      publicKey: config.publicKey,
      privateKey: config.privateKey,
    })
    const reservation = action === 'join' ? await index(actor, record) : null
    try {
      await save(row)
    } catch (error) {
      if (action === 'join' && (await read(key(record.id)))?.value.peerId !== actor)
        await index(actor, record, { add: false, restore: reservation.displaced })
      throw error
    }
    return { record: view(record, actor), ...result }
  }
  return { request, recover, rate }
}
