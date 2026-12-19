import { z } from 'zod'

export const normalizedEmail = (email) => (typeof email === 'string' ? email.trim().toLowerCase() : '')

export function accessSettings(env, hosted) {
  const value = env.SEALBYTE_ALLOWED_EMAILS
  const required = hosted || value !== undefined
  const entries = (value || '').split(/[,\n]/).map(normalizedEmail).filter(Boolean)
  if (entries.some((email) => !z.email().max(254).safeParse(email).success))
    throw Error('SEALBYTE_ALLOWED_EMAILS must contain complete email addresses.')
  return { required, emails: new Set(entries) }
}

export function approvedGoogleAccount(config, email) {
  const normalized = normalizedEmail(email)
  return Boolean(normalized) && (!config.access?.required || config.access.emails.has(normalized))
}

export function workspaceAccess(config, profile) {
  const required = Boolean(config.access?.required)
  const allowed =
    !required ||
    (profile?.method === 'google' &&
      config.auth?.enabled.includes('google') === true &&
      approvedGoogleAccount(config, profile.email))
  return { required, allowed }
}
