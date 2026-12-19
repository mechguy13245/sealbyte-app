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

test('only the exact Google callback is added, with shared email settings untouched', () => {
  const delta = authChanges(before)
  assert.deepEqual(delta, { uri_allow_list: before.uri_allow_list + ',' + callback })
  assert.deepEqual(authChanges({ ...before, ...delta }), {})
})

test('standard confirmation links and existing entries remain unchanged', () => {
  const current = {
    ...before,
    [signup]: null,
    [returning]: '<a href="{{.ConfirmationURL}}">Go</a>',
    uri_allow_list: callback,
  }
  assert.deepEqual(authChanges(current), {})
  assert.deepEqual(authChanges({ ...current, uri_allow_list: confirm + ', ' + callback }), {})
})

test('Google preflight is independent of shared email provider and template choices', () => {
  const delta = authChanges({
    ...before,
    external_email_enabled: false,
    mailer_autoconfirm: true,
    [signup]: '<p>Custom email template</p>',
    [returning]: undefined,
  })
  assert.deepEqual(delta, { uri_allow_list: before.uri_allow_list + ',' + callback })
})

test('custom origins use their exact Google callback', () => {
  assert.deepEqual(authChanges(before, 'https://app.example.com'), {
    uri_allow_list: before.uri_allow_list + ',https://app.example.com/auth/callback',
  })
  for (const origin of [
    'http://app.example.com',
    'https://app.example.com/path',
    'https://u@app.example.com',
  ])
    assert.throws(() => authChanges(before, origin))
})

test('missing configuration or disabled Google blocks the update', () => {
  for (const override of [
    { uri_allow_list: undefined },
    { site_url: '' },
    { external_google_enabled: false },
    { disable_signup: true },
  ])
    assert.throws(() => authChanges({ ...before, ...override }))
})
