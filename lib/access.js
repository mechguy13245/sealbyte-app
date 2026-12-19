import { z } from 'zod'

export const normalizedEmail = (email) => (typeof email === 'string' ? email.trim().toLowerCase() : '')

export function accessSettings(env, hosted) {
  const read = (name) => {
    const entries = (env[name] || '').split(/[,\n]/).map(normalizedEmail).filter(Boolean)
    if (entries.some((email) => !z.email().max(254).safeParse(email).success))
      throw Error(name + ' must contain complete email addresses.')
    return new Set(entries)
  }
  return {
    required:
      hosted || env.SEALBYTE_ALLOWED_EMAILS !== undefined || env.SEALBYTE_OWNER_EMAILS !== undefined,
    emails: read('SEALBYTE_ALLOWED_EMAILS'),
    owners: read('SEALBYTE_OWNER_EMAILS'),
  }
}

export function workspaceAccess(config, profile) {
  const required = Boolean(config.access?.required)
  const allowed =
    !required ||
    (profile?.method === 'google' &&
      config.auth?.enabled.includes('google') === true &&
      ['owner', 'member', 'reviewer'].includes(profile.role))
  const role = profile?.method === 'google' ? profile.role : null
  return {
    required,
    allowed,
    role: role || null,
    owner: role === 'owner',
    // Reviewers may join and sign reviews they are invited to, but not start their own.
    ...(role === 'reviewer' ? { reviewer: true } : {}),
  }
}
