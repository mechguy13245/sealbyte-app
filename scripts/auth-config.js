// Operator-only Supabase rollout. A management token never belongs in Vercel.
import { fileURLToPath } from 'node:url'
import { readFile, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'

const origin = 'https://sealbyte-app.vercel.app'
const fields = ['uri_allow_list']
const redirects = (value) =>
  value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

// This helper only adds SealByte's Google callback. Email settings belong to
// the other applications sharing the provider and are never modified here.
export function authChanges(current, appOrigin = origin) {
  const target = new URL(appOrigin)
  if (target.protocol !== 'https:' || target.origin !== appOrigin)
    throw Error('APP_ORIGIN must be an exact HTTPS origin.')
  if (!current.site_url || typeof current.uri_allow_list !== 'string')
    throw Error('Incomplete project Auth configuration.')
  if (!current.external_google_enabled || current.disable_signup)
    throw Error('Unexpected provider or registration settings. No automatic changes.')
  const patch = {}
  const entries = redirects(current.uri_allow_list)
  const callback = appOrigin + '/auth/callback'
  if (!entries.includes(callback))
    patch.uri_allow_list = [current.uri_allow_list, callback].filter(Boolean).join(',')
  return patch
}

async function configure() {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length && args[0] !== '--apply'))
    throw Error('Expected --apply or no arguments.')
  const url = process.env.SEALBYTE_AUTH_URL
  const project = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(url)?.[1]
  const token = process.env.SUPABASE_TOKEN_FILE
    ? (await readFile(process.env.SUPABASE_TOKEN_FILE, 'utf8')).trim()
    : process.env.SUPABASE_ACCESS_TOKEN?.trim()
  if (!project || !/^sbp_[a-zA-Z0-9_-]+$/.test(token))
    throw Error('Provide a Supabase management token and project URL.')
  async function request(patch) {
    const response = await fetch('https://api.supabase.com/v1/projects/' + project + '/config/auth', {
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      method: patch ? 'PATCH' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: patch ? JSON.stringify(patch) : undefined,
    })
    if (!response.ok) throw Error('Management API returned HTTP ' + response.status)
    if (!patch) return response.json()
  }
  const before = await request()
  if (
    !process.env.SHARED_AUTH_SITE_URL ||
    before.site_url?.replace(/\/$/, '') !== process.env.SHARED_AUTH_SITE_URL.replace(/\/$/, '')
  )
    throw Error('Site URL differs from the expected shared host.')
  const appOrigin = process.env.APP_ORIGIN || origin
  const patch = authChanges(before, appOrigin)
  const changed = Object.keys(patch)
  console.log('Pending Auth fields', changed)
  if (!changed.length || !args.length) return
  const backup = await mkdtemp(join(homedir(), '.sealbyte-auth-'))
  await writeFile(
    join(backup, 'previous.json'),
    JSON.stringify(Object.fromEntries(changed.map((k) => [k, before[k]]))),
    { mode: 0o600, flag: 'wx' },
  )
  console.log('Saved previous fields in', backup)
  const same = [
    'site_url',
    'external_google_enabled',
    'external_email_enabled',
    'disable_signup',
    'mailer_autoconfirm',
    ...fields,
  ]
  const latest = await request()
  if (same.some((k) => latest[k] !== before[k]))
    throw Error('Shared settings changed during preflight. Stopped.')
  await request(patch)
  const after = await request()
  if (
    same.some((k) => after[k] !== { ...before, ...patch }[k]) ||
    Object.keys(authChanges(after, appOrigin)).length
  )
    throw Error(
      'Read-back differs from the expected update. Verify project settings before enabling sign-in.',
    )
  console.log('Verified the Google callback and preserved shared provider settings.')
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  configure().catch((error) => {
    console.error(error.name === 'Error' ? error.message : 'Auth configuration request failed.')
    process.exitCode = 1
  })
