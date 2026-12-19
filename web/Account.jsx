import { useState } from 'react'
import { KeyRound, LogOut } from 'lucide-react'
import { call } from './api.js'
import { Button, localDate, Problem, SessionInfo, useTask } from './kit.jsx'

// A callback code belongs only to this window and is consumed once, off the URL.
export function callback() {
  const method = { '/auth/callback': 'google', '/auth/confirm': 'email' }[location.pathname]
  if (!method) return null
  const query = new URLSearchParams(location.search)
  const fragment = new URLSearchParams(location.hash.slice(1))
  const code = query.get('code')
  const error = query.get('error') || fragment.get('error')
  window.history.replaceState(null, '', '/')
  // Never render provider-supplied text or submit an error as a code.
  if (error || !code) {
    if (method === 'email')
      return { problem: 'This email link is invalid or expired. Request a new link in this browser.' }
    return {
      problem:
        error === 'access_denied'
          ? 'Google sign-in was cancelled. You can try again or stay in your private session.'
          : 'Google sign-in could not finish. Start sign-in again in this browser.',
    }
  }
  return { method, code }
}

export default function Account({ session, close, currentDraft, sync, hasUnsavedWork }) {
  const { busy, error, task, setError } = useTask()
  const [mode, setMode] = useState('')
  const [email, setEmail] = useState('')
  const [key, setKey] = useState('')
  const [copied, setCopied] = useState(false)
  const saved = session?.profile
  const methods = session?.methods || []
  const generated = mode === 'generated'
  function restart(route = 'new') {
    sync.departing = true
    document.getElementById('root').hidden = true
    window.history.replaceState(null, '', '/#' + route)
    window.location.reload()
  }
  function confirmSwitch(discardDraft = false) {
    return (
      !(hasUnsavedWork() || (discardDraft && currentDraft)) ||
      window.confirm('Changing workspaces will discard unfinished edits in this tab. Continue?')
    )
  }
  async function createKey() {
    if (!confirmSwitch()) return
    if (saved && !window.confirm('Replace the recovery key and sign out other devices?')) return
    if (saved) await sync.flush()
    const { key } = await call('makeKey', !saved && currentDraft ? { draft: currentDraft } : {})
    setKey(key)
    setMode('generated')
  }
  async function restore() {
    if (!confirmSwitch(true)) return
    if (mode === 'key') {
      await call('restoreKey', { key: key.trim() })
      restart('history')
    } else {
      const { url } = await call('authStart', { method: mode, email: email.trim() })
      if (url) window.location.assign(url)
      else setMode('sent')
    }
  }
  return (
    <SessionInfo
      saved={saved || generated}
      close={() => {
        if (!busy) generated ? restart() : close()
      }}
    >
      <div className="account-options stack">
        <Problem message={error} />
        {generated ? (
          <>
            <h3>Keep your recovery key</h3>
            <p>
              Save this key in a password manager. Anyone with it can open this workspace for 30 days.
              You’ll only see the key once.
            </p>
            <label className="field">
              Recovery key
              <textarea
                aria-label="Recovery key"
                rows={3}
                readOnly
                value={key}
                onFocus={(e) => e.target.select()}
              />
            </label>
            <div className="account-actions">
              <Button
                variant="secondary"
                onClick={() =>
                  task('copy', async () => {
                    try {
                      await navigator.clipboard.writeText(key)
                      setCopied(true)
                    } catch {
                      throw Error('Select and copy the key above.')
                    }
                  })
                }
              >
                {copied ? 'Copied' : 'Copy key'}
              </Button>
              <Button disabled={!!busy} onClick={() => restart()}>
                I saved my key
              </Button>
            </div>
          </>
        ) : saved ? (
          <>
            <strong>{saved.email || 'Saved workspace'}</strong>
            <p>
              Your new review draft syncs automatically. {saved.method === 'key' ? 'Key' : 'Session'}{' '}
              expires {localDate(saved.expiresAt)}.
            </p>
            <div className="account-actions">
              <Button
                icon={LogOut}
                variant="secondary"
                disabled={!!busy}
                onClick={() =>
                  task('exit', async () => {
                    if (!confirmSwitch()) return
                    try {
                      await sync.flush()
                    } catch {
                      if (
                        !window.confirm(
                          'This draft has unsaved changes. Discard this tab’s changes and sign out?',
                        )
                      )
                        return
                    }
                    await call('signOut')
                    restart()
                  })
                }
              >
                Sign out
              </Button>
              {saved.method === 'key' && (
                <Button variant="text" disabled={!!busy} onClick={() => task('make', createKey)}>
                  Replace recovery key
                </Button>
              )}
            </div>
          </>
        ) : mode === 'sent' ? (
          <>
            <p role="status">
              Check your inbox at <strong>{email.trim()}</strong>. Open the newest sign-in link in this
              browser within 15 minutes.
            </p>
            <div className="account-actions">
              <Button variant="secondary" onClick={() => setMode('email')}>
                Change email address
              </Button>
              <Button variant="text" onClick={close}>
                Done
              </Button>
            </div>
          </>
        ) : mode === 'key' || mode === 'email' ? (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              task('restore', restore)
            }}
          >
            {mode === 'key' ? (
              <label className="field">
                Recovery key
                <input
                  type="password"
                  autoComplete="off"
                  required
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
            ) : (
              <label className="field">
                Email address
                <input
                  type="email"
                  maxLength={254}
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            )}
            <p className="fine">
              This opens a separate workspace. Your private reviews stay in this browser.
            </p>
            <div className="account-actions">
              <Button type="submit" loading={busy === 'restore'}>
                {mode === 'key' ? 'Open workspace' : 'Email me a link'}
              </Button>
              <Button
                variant="text"
                disabled={!!busy}
                onClick={() => {
                  setError('')
                  setMode('')
                }}
              >
                Back
              </Button>
            </div>
          </form>
        ) : (
          <>
            {!!methods.length && (
              <>
                <p>
                  Sign in to sync your account across devices. Your private reviews stay in this browser.
                </p>
                <div className="account-actions">
                  {methods.includes('google') && (
                    <Button
                      loading={busy === 'google'}
                      disabled={!!busy}
                      onClick={() =>
                        task('google', async () => {
                          if (!confirmSwitch(true)) return
                          const { url } = await call('authStart', { method: 'google' })
                          sync.departing = true
                          window.location.assign(url)
                        })
                      }
                    >
                      Continue with Google
                    </Button>
                  )}
                  {methods.includes('email') && (
                    <Button variant="secondary" disabled={!!busy} onClick={() => setMode('email')}>
                      Sign in with email
                    </Button>
                  )}
                </div>
              </>
            )}
            <strong>Return from another device</strong>
            <p>
              Save your current reviews with a recovery key. Your new review draft will autosave to
              encrypted storage for 30 days. External AI sharing always needs fresh permission.
            </p>
            <div className="account-actions">
              <Button
                icon={KeyRound}
                disabled={!session || !!busy}
                loading={busy === 'make'}
                onClick={() => task('make', createKey)}
              >
                Save workspace
              </Button>
              <Button variant="text" disabled={!!busy} onClick={() => setMode('key')}>
                Use a recovery key
              </Button>
            </div>
          </>
        )}
      </div>
    </SessionInfo>
  )
}
