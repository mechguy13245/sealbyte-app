import { useEffect, useState } from 'react'
import { ArrowRight, Check, LockKeyhole, RotateCw } from 'lucide-react'
import { call } from './api.js'
import { GoogleSignIn } from './Account.jsx'
import { Badge, Button, Loading, localDate, Problem, useTask } from './kit.jsx'
import { destination, destinationLabel, restartAt } from './routes.js'
import './owner.css'

export function Welcome({ token, session, sync }) {
  const [info, setInfo] = useState(null)
  const { busy, error, task } = useTask()
  const load = () =>
    task('load', async () => {
      setInfo(null)
      if (!token) throw Error('This invitation is unavailable. Ask the workspace owner for a new link.')
      const result = await call('invitationInfo', { token })
      setInfo(result)
    })
  useEffect(() => {
    load()
  }, [])
  const signedIn = session.profile?.method === 'google' && session.access?.allowed
  if (busy === 'load' || (!info && !error)) return <Loading>Checking invitation…</Loading>
  return (
    <section className="center-card panel pane stack">
      <LockKeyhole size={28} />
      {info?.kind === 'peer' ? (
        <>
          <h1>You’re invited to peer-review a release</h1>
          <p>
            <strong>{info.invitedBy}</strong> asked you to be the independent reviewer. You’ll see the
            release documents, AI findings and the lead’s decisions, then sign the report or return it
            for changes. Use the Google account this invitation was sent to.
          </p>
        </>
      ) : (
        <>
          <h1>You’re invited to SealByte</h1>
          <p>
            Use the Google account the owner invited. Accepting gives you your own private review
            workspace.
          </p>
        </>
      )}
      <Problem message={error} />
      {info ? (
        <>
          <p className="fine">
            Expires {localDate(info.expiresAt)}. Continue to{' '}
            {destinationLabel(info.destination).toLowerCase()}.
          </p>
          {signedIn ? (
            <>
              <p>
                Signed in as <strong>{session.profile.email}</strong>.
              </p>
              <Button
                icon={Check}
                loading={busy === 'accept'}
                disabled={!!busy}
                onClick={() =>
                  task('accept', async () => {
                    await sync.flush()
                    const result = await call('acceptInvitation', { token })
                    restartAt(result.returnTo, sync)
                  })
                }
              >
                Accept invitation
              </Button>
              <p className="fine">
                If you were invited at a different address, use My workspace to sign out, then reopen
                this invitation.
              </p>
            </>
          ) : (
            <GoogleSignIn
              session={session}
              sync={sync}
              invitation={token}
              returnTo={destination(info.destination, 'onboarding')}
            />
          )}
          <p className="fine">
            The invitation is checked after Google verifies your account. A different account cannot
            claim it.
          </p>
        </>
      ) : (
        <>
          <p>Ask the workspace owner for a current invitation. Invitations can expire or be replaced.</p>
          <Button variant="secondary" icon={RotateCw} onClick={load}>
            Check again
          </Button>
        </>
      )}
    </section>
  )
}

export default function Onboarding({ records = [] }) {
  const lead = records.filter((record) => record.role === 'lead')
  const active = records.find((record) => record.status !== 'signed')
  const ready = records.filter((record) => ['review', 'returned'].includes(record.status))
  const pending = records.filter((record) => record.status === 'peer')
  const signed = records.filter((record) => record.status === 'signed')
  return (
    <div className="stack onboarding">
      <div className="heading">
        <div>
          <h1>
            {records.length ? 'Continue your review workflow' : 'Get started with your first review'}
          </h1>
          <p>Turn release evidence into a report checked by two independent reviewers.</p>
        </div>
        <a className="btn primary" href="#new">
          <ArrowRight size={17} />
          {lead.length ? 'Start a new review' : 'Start your first review'}
        </a>
      </div>
      <section className="panel pane stack" aria-labelledby="onboarding-progress">
        <h2 id="onboarding-progress">Your review progress</h2>
        <p>
          Based on your {records.length} retained {records.length === 1 ? 'review' : 'reviews'} from the
          last 30 days. Older work is not counted.
        </p>
        <ol className="onboarding-steps">
          <li>
            <h3>1. Submit release evidence</h3>
            <p>
              Add documents or evidence notes, identify the release and run analysis. Review any
              permission request before sharing evidence with an external AI provider.
            </p>
            <p className="onboarding-state">
              {lead.length
                ? `${lead.length} retained ${lead.length === 1 ? 'review' : 'reviews'} started by you`
                : 'No retained reviews started by you yet'}
            </p>
          </li>
          <li>
            <h3>2. Check each citation</h3>
            <p>
              Read the supporting excerpts. Accept, edit or exclude every observation before sending the
              report to a peer.
            </p>
            <p className="onboarding-state">
              {ready.length} reviews awaiting lead decisions or requested changes
            </p>
          </li>
          <li>
            <h3>3. Get independent approval</h3>
            <p>
              Invite a different approved Google account to review the evidence. The peer can request
              changes or sign the report.
            </p>
            <p className="onboarding-state">
              {pending.length} awaiting peer review · {signed.length} signed
            </p>
          </li>
          <li>
            <h3>4. Download the signed report</h3>
            <p>
              Keep a PDF for readers and JSON for independent verification. Download copies you need
              before the 30-day retention period ends.
            </p>
            <p className="onboarding-state">
              {signed.length} signed {signed.length === 1 ? 'report' : 'reports'} available · downloads
              are not tracked
            </p>
          </li>
        </ol>
      </section>
      {active && (
        <section className="panel pane stack" aria-labelledby="continue-review">
          <h2 id="continue-review">Continue your review</h2>
          <strong>{active.title}</strong>
          <Badge status={active.status} />
          <a className="btn secondary" href={'#review/' + active.id}>
            Open review <ArrowRight size={17} />
          </a>
        </section>
      )}
      <div className="account-actions">
        <a href="#history">View all your reviews</a>
        {!active && signed[0] && <a href={'#review/' + signed[0].id}>Open your latest signed report</a>}
      </div>
    </div>
  )
}
