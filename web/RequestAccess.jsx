import { useRef, useState } from 'react'
import { Check, Send } from 'lucide-react'
import { call } from './api.js'
import { Button, Problem, useTask } from './kit.jsx'

// SealByte is in a private pilot. A visitor without an approved account can ask
// for one here; owners see the request on their dashboard.
export default function RequestAccess() {
  const [sent, setSent] = useState(null)
  const [open, setOpen] = useState(false)
  const { busy, error, task } = useTask()
  const done = useRef(null)
  if (sent)
    return (
      <div className="notice success stack" role="status" tabIndex={-1} ref={done}>
        <strong>
          <Check size={16} /> Request received
        </strong>
        <p>
          A SealByte owner will review it and reply to <strong>{sent}</strong>. Once approved, sign in
          with that Google account.
        </p>
      </div>
    )
  if (!open)
    return (
      <Button variant="secondary" icon={Send} onClick={() => setOpen(true)}>
        Request access
      </Button>
    )
  return (
    <form
      className="stack request-access"
      aria-label="Request access"
      onSubmit={(e) => {
        e.preventDefault()
        const data = Object.fromEntries(new FormData(e.currentTarget))
        task('request', async () => {
          await call('requestAccess', data)
          window.dispatchEvent(new CustomEvent('helion:analytics', { detail: { event: 'workspace access requested' } }))
          setSent(data.email.trim())
          setTimeout(() => done.current?.focus(), 0)
        })
      }}
    >
      <h2>Request access</h2>
      <label className="field">
        Google account email
        <input
          name="email"
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          readOnly={!!busy}
        />
      </label>
      <label className="field">
        Your name
        <input name="name" required maxLength={100} autoComplete="name" readOnly={!!busy} />
      </label>
      <label className="field">
        Company or protocol
        <input name="organization" maxLength={120} autoComplete="organization" readOnly={!!busy} />
      </label>
      <label className="field">
        What do you want to review?
        <textarea
          name="note"
          rows={3}
          maxLength={2000}
          readOnly={!!busy}
          placeholder="For example: our v2.4 upgrade goes to Safe signers next week."
        />
      </label>
      <Problem message={error} />
      <Button type="submit" icon={Send} loading={busy === 'request'} disabled={!!busy}>
        {busy === 'request' ? 'Sending…' : 'Send request'}
      </Button>
      <p className="fine">
        Use the Google account you will sign in with. A SealByte owner approves each account during the
        pilot.
      </p>
    </form>
  )
}
