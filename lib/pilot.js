// This helper receives the server's participant directory AFTER owner authorization.
// It never authorizes a caller and must not receive client-selected actors.
const DAY = 86400000
const RETENTION_DAYS = 30
const LIMITS = { participants: 60, indexRows: 30, records: 600, concurrency: 4, observations: 32 }
const statuses = new Set(['queued', 'running', 'failed', 'review', 'peer', 'returned', 'signed'])
const actorId = (value) => typeof value === 'string' && /^[\w-]{1,122}$/.test(value)
const reviewId = (value) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const timestamp = (value) =>
  typeof value === 'string' && value.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(value)
    ? Date.parse(value)
    : NaN

function accumulator() {
  return {
    reviews: 0,
    signed: 0,
    failed: 0,
    external: 0,
    edits: 0,
    exclusions: 0,
    analysisSum: 0,
    analysisCount: 0,
    completionSum: 0,
    completionCount: 0,
  }
}

function totals(value) {
  const { reviews, signed, failed, external, edits, exclusions } = value
  return {
    reviews,
    signed,
    failed,
    external,
    edits,
    exclusions,
    meanAnalysisMs: value.analysisCount ? value.analysisSum / value.analysisCount : null,
    meanCompletionMs: value.completionCount ? value.completionSum / value.completionCount : null,
    // Stored reviews have no attributable provider billing. Never estimate it here.
    costUsd: null,
  }
}

async function boundedMap(items, visit) {
  const results = new Array(items.length)
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(LIMITS.concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++
        results[index] = await visit(items[index])
      }
    }),
  )
  return results
}

export async function pilotSummary({ database, participants, now = Date.now() }) {
  if (!database || typeof database.read !== 'function' || !Array.isArray(participants))
    throw new TypeError('A database and server participant directory are required.')
  if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime()))
    throw new TypeError('A valid summary time is required.')

  let incomplete = participants.length > LIMITS.participants
  const directory = new Map()
  for (let index = 0; index < Math.min(participants.length, LIMITS.participants); index++) {
    const person = participants[index]
    if (!object(person) || !['approved', 'revoked'].includes(person.status)) {
      incomplete = true
      continue
    }
    // A member who has never signed in has no actor or review index yet.
    if (person.actor === undefined || person.actor === null || person.actor === '') continue
    if (!actorId(person.actor)) {
      incomplete = true
      continue
    }
    let name = 'Unassigned'
    if (person.cohort !== undefined && person.cohort !== null && person.cohort !== '') {
      if (
        typeof person.cohort === 'string' &&
        person.cohort.length <= 80 &&
        person.cohort.isWellFormed() &&
        !/[\p{Cc}\p{Cf}]/u.test(person.cohort)
      )
        name = person.cohort.trim() || name
      else incomplete = true
    }
    const prior = directory.get(person.actor)
    if (prior && prior.name !== name) {
      prior.name = 'Unassigned'
      incomplete = true
    } else if (!prior) directory.set(person.actor, { actor: person.actor, name })
  }

  const groups = new Map()
  for (const { name } of directory.values()) {
    if (!groups.has(name)) groups.set(name, { participants: 0, ...accumulator() })
    groups.get(name).participants++
  }

  async function read(path) {
    try {
      return await database.read(path)
    } catch {
      // Storage errors may include a path, identifier, or provider response.
      incomplete = true
      return null
    }
  }

  // Reduce each index before retaining it. Do not accumulate full review records.
  const indexes = await boundedMap([...directory.values()], async ({ actor }) => {
    const found = await read('index-' + actor)
    if (!found) return { actor, ids: [] }
    const value = found.value
    const expiresAt = timestamp(value?.expiresAt)
    if (!object(value) || !Number.isFinite(expiresAt) || !Array.isArray(value.rows)) {
      incomplete = true
      return { actor, ids: [] }
    }
    if (expiresAt <= now) return { actor, ids: [] }
    if (value.rows.length > LIMITS.indexRows) incomplete = true
    const ids = []
    for (let index = 0; index < Math.min(value.rows.length, LIMITS.indexRows); index++) {
      const row = value.rows[index]
      const expiry = timestamp(row?.expiresAt)
      if (!object(row) || !reviewId(row.id) || !Number.isFinite(expiry)) {
        incomplete = true
        continue
      }
      if (expiry > now) ids.push(row.id)
    }
    return { actor, ids }
  })

  const candidates = new Map()
  for (const { actor, ids } of indexes) {
    for (const id of ids) {
      if (!candidates.has(id)) {
        if (candidates.size === LIMITS.records) {
          incomplete = true
          continue
        }
        candidates.set(id, new Set())
      }
      candidates.get(id).add(actor)
    }
  }

  const combined = accumulator()
  await boundedMap([...candidates], async ([id, indexedActors]) => {
    const found = await read('review-' + id)
    if (!found) return // Deleted records and stale index entries are not retained reviews.
    const record = found.value
    const expiresAt = timestamp(record?.expiresAt)
    if (
      !object(record) ||
      record.id !== id ||
      !actorId(record.ownerId) ||
      (record.peerId !== undefined && record.peerId !== null && !actorId(record.peerId)) ||
      !Number.isFinite(expiresAt) ||
      !statuses.has(record.status)
    ) {
      incomplete = true
      return
    }
    if (expiresAt <= now) return
    if (!indexedActors.has(record.ownerId) && !indexedActors.has(record.peerId)) {
      incomplete = true
      return
    }

    // Prefer the lead's cohort even if discovered through a peer's valid index.
    // If the lead is outside this directory, use the participating bound peer.
    const participant = directory.get(record.ownerId) || directory.get(record.peerId)
    const value = accumulator()
    value.reviews = 1
    value.signed = Number(record.status === 'signed')
    value.failed = Number(record.status === 'failed')
    value.external = Number(record.allowExternal === true)
    const duration = record.analysis?.metrics?.durationMs
    if (duration !== undefined && duration !== null) {
      if (Number.isFinite(duration) && duration >= 0 && duration <= RETENTION_DAYS * DAY) {
        value.analysisSum = duration
        value.analysisCount = 1
      } else incomplete = true
    }
    if (record.status === 'signed') {
      const start = timestamp(record.createdAt)
      const end = timestamp(record.report?.issuedAt)
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end && end <= now) {
        if (end - start <= RETENTION_DAYS * DAY) {
          value.completionSum = end - start
          value.completionCount = 1
        } else incomplete = true
      } else if (record.createdAt != null && record.report?.issuedAt != null) incomplete = true
    }

    const observations = record.analysis?.observations
    const decisions = record.decisions
    if (observations != null && !Array.isArray(observations)) incomplete = true
    if (decisions != null && !object(decisions)) incomplete = true
    if (Array.isArray(observations) && object(decisions)) {
      if (observations.length > LIMITS.observations) incomplete = true
      const seen = new Set()
      for (let index = 0; index < Math.min(observations.length, LIMITS.observations); index++) {
        const observation = observations[index]
        const observationId = observation?.id
        if (
          !object(observation) ||
          typeof observationId !== 'string' ||
          !observationId.length ||
          observationId.length > 100 ||
          seen.has(observationId)
        ) {
          incomplete = true
          continue
        }
        seen.add(observationId)
        if (!Object.hasOwn(decisions, observationId)) continue
        const verdict = decisions[observationId]?.verdict
        if (verdict === 'edit') value.edits++
        if (verdict === 'exclude') value.exclusions++
      }
    }
    for (const target of [combined, groups.get(participant.name)]) {
      for (const field of Object.keys(value)) target[field] += value[field]
    }
  })

  return {
    generatedAt: new Date(now).toISOString(),
    retentionDays: RETENTION_DAYS,
    coverage: {
      participants: directory.size,
      records: combined.reviews,
      incomplete,
      limit: LIMITS.records,
    },
    totals: totals(combined),
    cohorts: [...groups]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([name, value]) => ({ name, participants: value.participants, ...totals(value) })),
  }
}
