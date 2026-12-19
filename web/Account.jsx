import { useState } from 'react'
import { KeyRound, LogOut } from 'lucide-react'
import { call } from './api.js'
import { Button, localDate, Problem, SessionInfo, useTask } from './kit.jsx'

// A callback code belongs only to this window and is consumed once, off the URL.
export function callback() {
  const legacy = location.pathname === '/auth/confirm'
  if (!legacy && location.pathname !== '/auth/callback') return null
  const query = new URLSearchParams(location.search)
  const fragment = new URLSearchParams(location.hash.slice(1))
  const code = query.get('code')
  const error = query.get('error') || fragment.get('error')
  window.history.replaceState(null, '', '/')
  if (legacy)
    return {
      problem: 'Email sign-in is no longer available. Continue with an approved Google account.',
      resumable: false,
    }
  // Never render provider-supplied text or submit an error as a code.
  if (error || !code) {
    return {
      problem:
        error === 'access_denied'
          ? 'Google sign-in was cancelled. Try again with your approved Google account.'
          : 'Google sign-in could not finish. Start sign-in again in this browser.',
    }
  }
  return { method: 'google', code }
}

export function GoogleSignIn({
  session,
  sync,
  confirm = () => true,
  actions,
  invitation,
  returnTo,
  resume,
}) {
  const local = useTask()
  const { busy, error, task } = actions || local
  const available = session?.methods?.includes('google')
  return (
    <>
      <Problem message={!actions && error} />
      <div className="account-actions">
        <Button
          loading={!!busy}
          disabled={!available || !!busy}
          onClick={() =>
            task('google', async () => {
              if (!confirm()) return
              const { url } = await call('authStart', { method: 'google', invitation, returnTo, resume })
              if (!url) throw Error('Google sign-in is currently unavailable. Try again later.')
              sync.departing = true
              window.location.assign(url)
            })
          }
        >
          Continue with Google
        </Button>
      </div>
      {!available && (
        <p role="status">Google sign-in is currently unavailable. Contact the workspace owner.</p>
      )}
    </>
  )
}

export default function Account({
  session,
  close,
  currentDraft,
  sync,
  hasUnsavedWork,
  invitation,
  returnTo,
}) {
  const actions = useTask()
  const { busy, error, task, setError } = actions
  const [mode, setMode] = useState('')
  const [key, setKey] = useState('')
  const [copied, setCopied] = useState(false)
  const restricted = session?.access?.required
  const saved = (!restricted || session.access.allowed) && session?.profile
  const generated = !restricted && mode === 'generated'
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
    await call('restoreKey', { key: key.trim() })
    restart('history')
  }
  return (
    <SessionInfo
      saved={saved || generated}
      restricted={restricted}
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
              {saved.method === 'google' && (
                <a href="#onboarding" onClick={close}>
                  Getting started
                </a>
              )}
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
              {!restricted && saved.method === 'key' && (
                <Button variant="text" disabled={!!busy} onClick={() => task('make', createKey)}>
                  Replace recovery key
                </Button>
              )}
            </div>
          </>
        ) : !restricted && mode === 'key' ? (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              task('restore', restore)
            }}
          >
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
            <p className="fine">
              This opens a separate workspace. Your private reviews stay in this browser.
            </p>
            <div className="account-actions">
              <Button type="submit" loading={busy === 'restore'}>
                Open workspace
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
            {(restricted || session?.methods?.includes('google')) && (
              <>
                <p>
                  {restricted
                    ? 'Only approved Google accounts can access this workspace. Ask the workspace owner to approve your account before signing in.'
                    : 'Sign in with Google to sync your account across devices. Your private reviews stay in this browser.'}
                </p>
                <GoogleSignIn
                  session={session}
                  sync={sync}
                  confirm={() => confirmSwitch(true)}
                  actions={actions}
                  invitation={invitation}
                  returnTo={returnTo}
                />
              </>
            )}
            {!restricted && (
              <>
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
          </>
        )}
      </div>
    </SessionInfo>
  )
}
