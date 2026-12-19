import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertCircle, Check, Copy, LoaderCircle, LockKeyhole, X } from 'lucide-react'

export const stages = {
  queued: 'Queued',
  running: 'Analyzing',
  failed: 'Interrupted',
  review: 'Lead review',
  peer: 'Peer review',
  returned: 'Changes requested',
  signed: 'Signed',
}

export function localDate(value) {
  return new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function useTask() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const locked = useRef(false)
  const task = async (key, fn) => {
    if (locked.current) return
    locked.current = true
    setError('')
    setBusy(key)
    try {
      return await fn()
    } catch (e) {
      setError(e.message || 'Please try again.')
    } finally {
      locked.current = false
      setBusy('')
    }
  }
  return { busy, task, error, setError }
}

export function Button({
  children,
  className = '',
  variant = 'primary',
  icon: Icon,
  loading,
  disabled,
  ...props
}) {
  return (
    <button
      type="button"
      className={'btn ' + variant + ' ' + className}
      disabled={Boolean(disabled || loading)}
      {...props}
    >
      {loading ? <LoaderCircle className="spin" size={17} /> : Icon && <Icon size={17} />}
      {children}
    </button>
  )
}

export function Problem({ message, children }) {
  const target = useRef(null)
  useEffect(() => {
    if (message) target.current?.focus({ preventScroll: false })
  }, [message])
  if (!message) return null
  return (
    <div ref={target} className="notice issue" tabIndex={-1} role="alert">
      <AlertCircle size={17} />
      <div>
        {message}
        {children}
      </div>
    </div>
  )
}

export function Loading({ children = 'Loading workspace…' }) {
  return (
    <div role="status" className="loading">
      <LoaderCircle size={20} className="spin" />
      {children}
    </div>
  )
}

export function dialogTrigger(show) {
  return {
    'aria-haspopup': 'dialog',
    onClick(event) {
      // WebKit can leave focus on the previous field when a button is clicked.
      event.currentTarget.focus({ preventScroll: true })
      show()
    },
  }
}

export function Modal({ title, close, children }) {
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const node = dialog.current
    const opener = document.activeElement
    node.showModal()
    return () => {
      node.close()
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      aria-labelledby="dialog-title"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="modal-title">
        <h2 id="dialog-title">{title}</h2>
        <button className="icon-btn" aria-label="Close dialog" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  )
}

export function Badge({ status }) {
  return <span className={'badge ' + status}>{stages[status] || status}</span>
}

export function Brand() {
  return (
    <a className="brand" href="#new" aria-label="SealByte home">
      <img src="/sealbyte.svg" height="33" width="33" alt="" />
      SealByte
    </a>
  )
}

export function PrivateLink({ token, id, type, expiresAt, url, email, admitted }) {
  const [copied, setCopied] = useState('')
  const el = useRef(null)
  const invite = type === 'invite'
  // A peer admission link signs the named reviewer in and then opens the invitation.
  const value =
    url ||
    window.location.origin + '/#' + type + '/' + encodeURIComponent(id) + '/' + encodeURIComponent(token)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied('Copied')
    } catch {
      el.current.focus()
      el.current.select()
      setCopied('Copy the selected link')
    }
  }
  const expiry = expiresAt ? 'Expires ' + localDate(expiresAt) + '. ' : ''
  return (
    <div className="secret-link stack">
      <label className="field">
        <span>{invite ? 'Peer invitation link' : 'Read-only report link'}</span>
        <input className="mono" readOnly value={value} ref={el} onFocus={(e) => e.target.select()} />
      </label>
      <Button variant="secondary" icon={copied === 'Copied' ? Check : Copy} onClick={copy}>
        {copied || 'Copy link'}
      </Button>
      <p role="status" className="fine">
        {invite
          ? url
            ? `This link works only for ${email}. It signs them in as a reviewer and opens this review, including its full evidence. `
            : admitted
              ? `${email} already has access. Send this link to them privately; they will see the full evidence. `
              : 'Share privately with one independent reviewer. They will see the full evidence and need an approved Google account. '
          : 'Anyone with this link can read the signed report and its cited excerpts. No account is needed. Revoke it any time. '}
        {expiry}
        Copy before leaving this page.
      </p>
    </div>
  )
}

export function SessionInfo({ close, children, saved, restricted = false }) {
  return (
    <Modal
      title={restricted ? (saved ? 'Your workspace' : 'Workspace sign-in') : 'Your private workspace'}
      close={close}
    >
      <div className="stack copy">
        {children}
        {!saved && !restricted && (
          <p>
            This browser profile holds your access key in a private cookie. Switching profiles, clearing
            cookies or ending a private session can cut off access.
          </p>
        )}
        <p>
          {restricted
            ? 'Only approved Google accounts can use peer invitations and shared report links. The independent reviewer must use a different Google account. Confirm their identity before sharing an invitation.'
            : 'Use a separate profile for the independent reviewer. Confirm their identity before sharing a one-use invitation.'}{' '}
          A report link exposes only the signed edition and the excerpts you approve.
        </p>
        <p>
          Review records are retained for 30 days. Download signed reports you need to keep. Deleting a
          review revokes its links but cannot recall downloaded copies.
        </p>
        <div className="notice">
          <LockKeyhole size={16} />
          <span>
            Use only material you are authorized to process. Keep passwords, keys and personal data out
            of evidence.
          </span>
        </div>
      </div>
    </Modal>
  )
}

// A mesh of evidence paths curving through a common axis.
export function Signal({ active = false }) {
  return (
    <svg
      className={'signal' + (active ? ' moving' : '')}
      viewBox="0 0 360 138"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="trace">
          <stop stopColor="#63dbbc" stopOpacity="0" />
          <stop offset=".47" stopColor="#73efc2" />
          <stop offset="1" stopColor="#affed4" />
        </linearGradient>
        <pattern id="net" width="13" height="13" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r=".75" fill="#b1f2d6" opacity=".3" />
        </pattern>
      </defs>
      <rect width="360" height="138" fill="url(#net)" />
      <g transform="translate(271 61) rotate(-23)">
        {Array.from({ length: 44 }, (_, i) => (
          <ellipse
            key={i}
            rx={85 - i * 0.6}
            ry={22 + i * 0.39}
            cx={i * 0.64 - 14}
            transform={'rotate(' + i * 3.75 + ')'}
            stroke="url(#trace)"
            strokeWidth=".86"
            opacity={0.37 + 0.3 * Math.sin(i * 0.22) ** 2}
          />
        ))}
      </g>
      <path d="M321 25h10m-5-5v10M198 97h8m-4-4v8" stroke="#bff9db" opacity=".76" />
    </svg>
  )
}
