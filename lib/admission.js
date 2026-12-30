import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { mac } from './config.js'
import { normalizedEmail } from './access.js'
import { unsafeDisplayText } from './display-text.js'
import { fail } from './storage.js'

const KEY = 'access-directory'
const TOKEN = /^[\w-]{43}$/
const now = () => new Date().toISOString()
const unavailable = () =>
  fail(403, 'This invitation is unavailable. Ask the owner for a new invitation.')
const changed = () => fail(409, 'Access changed. Reload the directory before trying again.')
const emailAddress = (value) => {
  const email = normalizedEmail(value)
  if (!z.email().max(254).safeParse(email).success) fail(400, 'Enter a complete Google email address.')
  return email
}
const plainText = (value, label, limit, required = false) => {
  const result = typeof value === 'string' ? value.trim().replace(/[\r\n\t]+/g, ' ') : ''
  if (required && !result) fail(400, `${label} is required.`)
  if (result.length > limit) fail(400, `${label} must be at most ${limit} characters.`)
  if (typeof value === 'string' && unsafeDisplayText(value))
    fail(
      400,
      `Retype the ${label.toLowerCase()} without hidden control characters or misplaced joiners.`,
    )
  return result
}
const cohortLabel = (value = '') => {
  if (
    typeof value !== 'string' ||
    value.trim().length > 80 ||
    !value.isWellFormed() ||
    /[\p{Cc}\p{Cf}]/u.test(value)
  )
    fail(400, 'Use a cohort label of at most 80 characters.')
  return value.trim()
}

export function localDestination(value) {
  if (typeof value !== 'string') fail(400, 'Choose a valid SealByte destination.')
  if (['onboarding', 'new', 'history'].includes(value)) return value
  const parts = value.split('/')
  if (
    z.uuid().safeParse(parts[1]).success &&
    ((parts[0] === 'review' && parts.length === 2) ||
      (['invite', 'report'].includes(parts[0]) && parts.length === 3 && TOKEN.test(parts[2])))
  )
    return value
  fail(400, 'Choose a valid SealByte destination.')
}

// One encrypted, conditional document commits grants, revocation generations,
// invitation consumption and the audit together. Tokens never become login credentials.
export function admission(config, database) {
  const owner = (email) => config.access?.owners?.has(email) === true
  const bootstrap = (email) => owner(email) || config.access?.emails?.has(email) === true
  async function load() {
    const row = await database.read(KEY)
    const value = row?.value || { version: 0, members: [], invitations: [], audit: [], expiresAt: null }
    if (
      !Number.isSafeInteger(value.version) ||
      value.version < 0 ||
      value.expiresAt !== null ||
      !Array.isArray(value.members) ||
      !Array.isArray(value.invitations) ||
      !Array.isArray(value.audit) ||
      (value.requests !== undefined && !Array.isArray(value.requests))
    )
      fail(503, 'Access management is temporarily unavailable.')
    value.requests ??= []
    return { value, etag: row?.etag }
  }
  function membership(value, email) {
    const saved = value.members.find((member) => member.email === email)
    // A peer reviewer admitted through a lead's invitation can review releases
    // they are invited to. Only an owner can grant a full workspace.
    const reviewer = saved?.source === 'peer' && saved.status === 'approved' && !bootstrap(email)
    const role = owner(email) ? 'owner' : reviewer ? 'reviewer' : 'member'
    const allowed =
      owner(email) ||
      (saved?.status !== 'revoked' &&
        ((['managed', 'peer'].includes(saved?.source) && saved.status === 'approved') ||
          bootstrap(email) ||
          !config.access?.required))
    return {
      email,
      allowed,
      role: allowed ? role : null,
      generation: saved?.generation ?? 0,
      cohort: saved?.cohort || '',
      source: owner(email) ? 'bootstrap' : saved?.source || 'bootstrap',
      status: allowed ? 'approved' : 'revoked',
      updatedAt: saved?.updatedAt || null,
      ...(saved?.actor ? { actor: saved.actor } : {}),
      ...(saved?.lastSignInAt ? { lastSignInAt: saved.lastSignInAt } : {}),
    }
  }
  async function lookup(email) {
    return membership((await load()).value, normalizedEmail(email))
  }
  function remember(value, member) {
    const index = value.members.findIndex((row) => row.email === member.email)
    if (index < 0) {
      if (value.members.length >= 500) fail(429, 'The account directory is full. Contact the operator.')
      value.members.push(member)
    } else value.members[index] = member
  }
  function event(value, action, actorEmail, targetEmail, invitationId) {
    value.audit.push({
      id: randomUUID(),
      action,
      actorEmail,
      targetEmail,
      createdAt: now(),
      ...(invitationId ? { invitationId } : {}),
    })
    value.audit = value.audit.slice(-1000)
  }
  async function commit(snapshot) {
    snapshot.value.version++
    try {
      await database.write(KEY, snapshot.value, snapshot.etag)
    } catch (error) {
      if (error.status === 409) changed()
      throw error
    }
  }
  const pending = (entry) => entry?.status === 'pending' && Date.parse(entry.expiresAt) > Date.now()
  function findInvitation(value, token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) unavailable()
    const proof = mac(config, 'admission', token)
    const entry = value.invitations.find((item) => item.proof === proof)
    if (!pending(entry)) unavailable()
    return entry
  }
  async function invitationInfo(token) {
    const entry = findInvitation((await load()).value, token)
    return {
      available: true,
      expiresAt: entry.expiresAt,
      destination: entry.returnTo.split('/')[0],
      ...(entry.kind === 'peer' ? { kind: 'peer', invitedBy: entry.invitedBy } : {}),
    }
  }
  async function bind(payload) {
    const returnTo = payload.returnTo === undefined ? undefined : localDestination(payload.returnTo)
    if (payload.invitation !== undefined) {
      const entry = findInvitation((await load()).value, payload.invitation)
      return { invitation: { id: entry.id, proof: entry.proof }, returnTo: entry.returnTo }
    }
    return returnTo === undefined ? {} : { returnTo }
  }
  async function resume(bound) {
    if (bound.invitation) {
      const entry = (await load()).value.invitations.find(
        (item) => item.id === bound.invitation.id && item.proof === bound.invitation.proof,
      )
      if (!pending(entry)) unavailable()
      return { invitation: { id: entry.id, proof: entry.proof }, returnTo: entry.returnTo }
    }
    return bound.returnTo === undefined ? {} : { returnTo: localDestination(bound.returnTo) }
  }
  async function prepare(emailValue, actor, bound = {}) {
    const email = emailAddress(emailValue)
    const snapshot = await load()
    const { value } = snapshot
    const prior = membership(value, email)
    const stored = value.members.find((member) => member.email === email)
    let entry
    if (bound.invitation) {
      entry = value.invitations.find(
        (item) => item.id === bound.invitation.id && item.proof === bound.invitation.proof,
      )
      if (!pending(entry)) unavailable()
      if (entry.email !== email) fail(403, 'Use the Google account that received this invitation.')
    }
    if (!entry && !prior.allowed)
      fail(403, 'This Google account is not approved for SealByte. Contact the person who invited you.')
    const generation = prior.generation + (prior.allowed ? 0 : 1)
    // A peer invitation never downgrades or replaces an existing grant.
    const peerOnly = entry?.kind === 'peer'
    remember(value, {
      email,
      // Owner configuration overrides admission without replacing an existing
      // member grant or revocation. Removing the owner restores that decision.
      status: owner(email) ? stored?.status || 'approved' : 'approved',
      source: owner(email)
        ? stored?.source || 'bootstrap'
        : entry
          ? peerOnly && prior.allowed
            ? prior.source
            : peerOnly
              ? 'peer'
              : 'managed'
          : prior.source,
      cohort: entry && !(peerOnly && prior.allowed) ? entry.cohort : prior.cohort,
      ...(peerOnly && !prior.allowed ? { invitedBy: entry.invitedBy } : {}),
      generation,
      actor,
      updatedAt: entry ? now() : prior.updatedAt || now(),
      lastSignInAt: now(),
    })
    if (entry) {
      entry.status = 'accepted'
      entry.acceptedAt = now()
      event(value, 'invitationAccepted', email, email, entry.id)
    } else event(value, 'signedIn', email, email)
    return {
      generation,
      returnTo: entry?.returnTo || bound.returnTo,
      commit: () => {
        if (entry && Date.parse(entry.expiresAt) <= Date.now()) unavailable()
        return commit(snapshot)
      },
    }
  }
  async function accept(ctx, token) {
    if (ctx.profile?.method !== 'google') fail(403, 'Sign in with your approved Google account first.')
    const bound = await bind({ invitation: token })
    const grant = await prepare(ctx.profile.email, ctx.actor, bound)
    await grant.commit()
    return { accepted: true, returnTo: grant.returnTo }
  }
  // A lead invites one peer for one review. The link admits only that Google
  // account, as a reviewer, and then opens the review's peer invitation.
  function peerEmail(ctx, value) {
    const email = emailAddress(value)
    if (email === normalizedEmail(ctx.profile?.email))
      fail(400, 'Invite a different Google account as the independent peer reviewer.')
    return email
  }
  async function invitePeer(ctx, { email: value, returnTo: destination, expiresAt }) {
    if (ctx.profile?.method !== 'google') fail(403, 'Sign in with Google to invite a peer reviewer.')
    const email = peerEmail(ctx, value)
    const returnTo = localDestination(destination)
    if (!returnTo.startsWith('invite/')) fail(400, 'Choose a valid SealByte destination.')
    const snapshot = await load()
    const { value: directory } = snapshot
    const lead = membership(directory, normalizedEmail(ctx.profile.email))
    if (!lead.allowed || lead.role === 'reviewer')
      fail(403, 'Only workspace members can invite a peer reviewer.')
    if (membership(directory, email).allowed) return { admitted: true, email }
    const leadEmail = normalizedEmail(ctx.profile.email)
    const recent = directory.invitations.filter(
      (entry) =>
        entry.kind === 'peer' &&
        entry.invitedBy === leadEmail &&
        Date.parse(entry.createdAt) > Date.now() - 86400000,
    )
    if (recent.length >= 10) fail(429, 'Peer invitation limit reached. Try again tomorrow.')
    directory.invitations = directory.invitations.filter(
      (entry) =>
        pending(entry) || Date.parse(entry.acceptedAt || entry.expiresAt) > Date.now() - 30 * 86400000,
    )
    for (const entry of directory.invitations)
      if (entry.email === email && entry.kind === 'peer' && pending(entry)) {
        entry.status = 'revoked'
        event(directory, 'invitationReplaced', leadEmail, email, entry.id)
      }
    const token = randomBytes(32).toString('base64url')
    const limit = Math.min(Date.parse(expiresAt), Date.now() + 24 * 3600000)
    const entry = {
      id: randomUUID(),
      proof: mac(config, 'admission', token),
      email,
      status: 'pending',
      kind: 'peer',
      invitedBy: leadEmail,
      cohort: lead.cohort,
      returnTo,
      createdAt: now(),
      expiresAt: new Date(Number.isFinite(limit) ? limit : Date.now() + 24 * 3600000).toISOString(),
    }
    directory.invitations.push(entry)
    event(directory, 'peerInvitationCreated', leadEmail, email, entry.id)
    await commit(snapshot)
    return {
      admitted: false,
      email,
      url: config.origin + '/#welcome/' + token,
      expiresAt: entry.expiresAt,
    }
  }
  // Anyone may ask for access. The response never reveals whether an address
  // is already approved or has asked before.
  async function request(payload) {
    const email = emailAddress(payload.email)
    const entry = {
      email,
      name: plainText(payload.name, 'Name', 100, true),
      organization: plainText(payload.organization, 'Organization', 120),
      topic: plainText(payload.topic, 'Topic', 80),
      note: plainText(payload.note, 'Note', 2000),
      source: payload.source === 'website' ? 'website' : 'app',
    }
    const snapshot = await load()
    const { value } = snapshot
    if (membership(value, email).allowed) return { requested: true }
    const existing = value.requests.find((item) => item.email === email && item.status === 'pending')
    if (existing) Object.assign(existing, entry, { updatedAt: now() })
    else {
      value.requests = value.requests
        .filter(
          (item) => item.status === 'pending' || Date.parse(item.updatedAt) > Date.now() - 90 * 86400000,
        )
        .slice(-499)
      if (value.requests.filter((item) => item.status === 'pending').length >= 500)
        fail(429, 'Requests are temporarily paused. Try again later.')
      value.requests.push({
        id: randomUUID(),
        ...entry,
        status: 'pending',
        createdAt: now(),
        updatedAt: now(),
      })
    }
    event(value, 'accessRequested', email, email)
    await commit(snapshot)
    return { requested: true }
  }
  function settleRequests(value, email, status) {
    for (const item of value.requests)
      if (item.email === email && item.status === 'pending') {
        item.status = status
        item.updatedAt = now()
      }
  }
  function assertOwner(ctx) {
    if (ctx.profile?.method !== 'google' || !owner(normalizedEmail(ctx.profile.email)))
      fail(403, 'Only a SealByte owner can manage access and pilot measurements.')
  }
  function members(value) {
    const emails = new Set([
      ...(config.access?.emails || []),
      ...(config.access?.owners || []),
      ...value.members.map((member) => member.email),
    ])
    return [...emails].sort().map((email) => membership(value, email))
  }
  async function participants(ctx) {
    assertOwner(ctx)
    return members((await load()).value)
      .filter((member) => member.actor)
      .map(({ email, actor, cohort, status }) => ({ email, actor, cohort, status }))
  }
  async function manage(ctx, payload) {
    assertOwner(ctx)
    const snapshot = await load()
    const { value } = snapshot
    if (payload.action === 'accessList')
      return {
        version: value.version,
        members: members(value).map(
          ({ email, role, status, cohort, source, updatedAt, lastSignInAt }) => ({
            email,
            role: owner(email) ? 'owner' : role || 'member',
            status,
            cohort,
            source,
            updatedAt,
            ...(lastSignInAt ? { lastSignInAt } : {}),
          }),
        ),
        invitations: value.invitations.map(
          ({
            id,
            email,
            status,
            cohort,
            createdAt,
            expiresAt,
            acceptedAt,
            returnTo,
            kind,
            invitedBy,
          }) => ({
            id,
            email,
            status: status === 'pending' && Date.parse(expiresAt) <= Date.now() ? 'expired' : status,
            cohort,
            createdAt,
            expiresAt,
            ...(acceptedAt ? { acceptedAt } : {}),
            destination: returnTo.split('/')[0],
            ...(kind === 'peer' ? { kind, invitedBy } : {}),
          }),
        ),
        requests: [...value.requests]
          .reverse()
          .map(
            ({ id, email, name, organization, topic, note, source, status, createdAt, updatedAt }) => ({
              id,
              email,
              name,
              organization,
              topic,
              note,
              source,
              status,
              createdAt,
              updatedAt,
            }),
          ),
        audit: [...value.audit].reverse(),
      }
    if (!Number.isSafeInteger(payload.version) || payload.version !== value.version) changed()
    const actorEmail = normalizedEmail(ctx.profile.email)
    let result = { updated: true }
    if (['approveAccount', 'revokeAccount', 'createInvitation'].includes(payload.action)) {
      const email = emailAddress(payload.email)
      const prior = membership(value, email)
      if (payload.action === 'createInvitation') {
        const cohort = cohortLabel(payload.cohort)
        const hours = payload.expiresInHours ?? 72
        if (!Number.isInteger(hours) || hours < 1 || hours > 168)
          fail(400, 'Choose an invitation lifetime from 1 to 168 hours.')
        const returnTo = localDestination(payload.returnTo ?? 'onboarding')
        // Completed invitation history is bounded; pending invitations are never silently dropped.
        value.invitations = value.invitations.filter(
          (entry) =>
            pending(entry) ||
            Date.parse(entry.acceptedAt || entry.expiresAt) > Date.now() - 30 * 86400000,
        )
        if (value.invitations.length >= 1000)
          fail(429, 'The invitation directory is full. Try again after older invitations expire.')
        for (const entry of value.invitations)
          if (entry.email === email && pending(entry)) {
            entry.status = 'revoked'
            event(value, 'invitationReplaced', actorEmail, email, entry.id)
          }
        const token = randomBytes(32).toString('base64url')
        const entry = {
          id: randomUUID(),
          proof: mac(config, 'admission', token),
          email,
          status: 'pending',
          cohort,
          returnTo,
          createdAt: now(),
          expiresAt: new Date(Date.now() + hours * 3600000).toISOString(),
        }
        value.invitations.push(entry)
        settleRequests(value, email, 'invited')
        event(value, 'invitationCreated', actorEmail, email, entry.id)
        result = { id: entry.id, url: config.origin + '/#welcome/' + token, expiresAt: entry.expiresAt }
      } else {
        if (payload.action === 'revokeAccount' && owner(email))
          fail(403, 'Bootstrap owners cannot be revoked here.')
        const approved = payload.action === 'approveAccount'
        const status = approved ? 'approved' : 'revoked'
        const stored = value.members.find((member) => member.email === email)
        remember(value, {
          email,
          status: owner(email) ? stored?.status || 'approved' : status,
          source: owner(email) ? stored?.source || 'bootstrap' : 'managed',
          generation: prior.generation + (approved === prior.allowed ? 0 : 1),
          cohort: approved ? cohortLabel(payload.cohort ?? prior.cohort) : prior.cohort,
          updatedAt: now(),
          ...(prior.actor ? { actor: prior.actor } : {}),
          ...(prior.lastSignInAt ? { lastSignInAt: prior.lastSignInAt } : {}),
        })
        if (!approved)
          for (const entry of value.invitations)
            if (entry.email === email && pending(entry)) {
              entry.status = 'revoked'
              event(value, 'invitationRevoked', actorEmail, email, entry.id)
            }
        if (approved) settleRequests(value, email, 'approved')
        event(value, approved ? 'accountApproved' : 'accountRevoked', actorEmail, email)
      }
    } else if (payload.action === 'dismissRequest') {
      const item = value.requests.find((entry) => entry.id === payload.id && entry.status === 'pending')
      if (!item) fail(404, 'This request is no longer pending.')
      item.status = 'dismissed'
      item.updatedAt = now()
      event(value, 'requestDismissed', actorEmail, item.email)
    } else if (payload.action === 'revokeInvitation') {
      const entry = value.invitations.find((item) => item.id === payload.id)
      if (!pending(entry)) unavailable()
      entry.status = 'revoked'
      event(value, 'invitationRevoked', actorEmail, entry.email, entry.id)
    } else fail(400, 'Unknown access action.')
    await commit(snapshot)
    return result
  }
  return {
    lookup,
    bind,
    resume,
    prepare,
    accept,
    invitationInfo,
    manage,
    participants,
    invitePeer,
    peerEmail,
    request,
  }
}
