import test from 'node:test'
import assert from 'node:assert/strict'
import { authChanges } from '../scripts/auth-config.js'

const callback = 'https://sealbyte-app.vercel.app/auth/callback'
const confirm = 'https://sealbyte-app.vercel.app/auth/confirm'
const signup = 'mailer_templates_confirmation_content'
const returning = 'mailer_templates_magic_link_content'
const legacy = '<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">Confirm</a>'
const before = Object.freeze({
  site_url: 'https://other.example',
  uri_allow_list: 'https://other.example/auth/callback,http://localhost:3001/auth/confirm',
  external_google_enabled: true,
  external_email_enabled: true,
  disable_signup: false,
  mailer_autoconfirm: false,
  [signup]: legacy,
  [returning]: '<p>Welcome back</p>' + legacy,
  mailer_templates_recovery_content: legacy,
})

test('only the two exact destinations and their email branches are additive', () => {
  const delta = authChanges(before)
  assert.deepEqual(Object.keys(delta), ['uri_allow_list', signup, returning])
  assert.equal(delta.uri_allow_list, before.uri_allow_list + ',' + callback + ',' + confirm)
  for (const field of [signup, returning]) {
    const [sealbyte, rest] = delta[field].split('{{ else }}')
    assert.ok(sealbyte.startsWith('{{ if eq .RedirectTo "' + confirm + '" }}'))
    assert.ok(sealbyte.includes('href="{{ .ConfirmationURL }}"'))
    assert.equal(rest, before[field] + '{{ end }}')
  }
  assert.deepEqual(authChanges({ ...before, ...delta }), {})
})

test('standard confirmation links and existing entries remain unchanged', () => {
  const current = {
    ...before,
    [signup]: null,
    [returning]: '<a href="{{.ConfirmationURL}}">Go</a>',
    uri_allow_list: callback,
  }
  assert.deepEqual(authChanges(current), { uri_allow_list: callback + ',' + confirm })
  assert.deepEqual(authChanges({ ...current, uri_allow_list: confirm + ', ' + callback }), {})
})

test('missing, disabled or unfamiliar settings block the update', () => {
  for (const override of [
    { uri_allow_list: undefined },
    { site_url: '' },
    { external_google_enabled: false },
    { external_email_enabled: false },
    { disable_signup: true },
    { mailer_autoconfirm: true },
    { [returning]: undefined },
    { [signup]: '<p>{{ .Token }}</p>' },
  ])
    assert.throws(() => authChanges({ ...before, ...override }))
})
