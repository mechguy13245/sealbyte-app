import { useEffect, useState } from 'react'
import { Check, Copy, Download, RotateCw } from 'lucide-react'
import { call } from './api.js'
import { Button, Loading, localDate, Problem, useTask } from './kit.jsx'
import { destination, destinationLabel } from './routes.js'
import './owner.css'

function OwnerLinks({ pilot = false }) {
  return (
    <div className="owner-links" aria-label="Owner pages">
      <a href="#owner" aria-current={!pilot ? 'page' : undefined}>
        Access directory
      </a>
      <a href="#pilot" aria-current={pilot ? 'page' : undefined}>
        Pilot aggregates
      </a>
    </div>
  )
}

function InvitationCopy({ invitation }) {
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState(false)
  return (
    <section className="notice success stack" aria-label="Generated invitation">
      <strong>Invitation ready</strong>
      <p>
        Copy this private, one-use link and send it to the intended recipient. SealByte does not send
        email. Expires {localDate(invitation.expiresAt)}.
      </p>
      <Button
        variant="secondary"
        icon={copied ? Check : Copy}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(invitation.url)
            setCopied(true)
          } catch {
            setManual(true)
          }
        }}
      >
        Copy invitation
      </Button>
      {copied && <p role="status">Invitation copied.</p>}
      {manual && (
        <label className="field">
          Copy invitation manually
          <input
            aria-label="Copy invitation manually"
            aria-describedby="manual-invitation-help"
            readOnly
            autoComplete="off"
            value={invitation.url}
            onFocus={(event) => event.target.select()}
          />
          <span className="fine" id="manual-invitation-help">
            Clipboard access is unavailable. Select this field and copy the link.
          </span>
        </label>
      )}
      <p className="fine">
        This link is shown only now. After leaving this page, create a replacement if you need another
        copy.
      </p>
    </section>
  )
}

function invitationDestination(choice, input) {
  if (choice !== 'private') return choice
  let route = input.trim().replace(/^#/, '')
  if (/^https?:\/\//i.test(route)) {
    let url
    try {
      url = new URL(route)
    } catch (cause) {
      throw Error('Enter a complete SealByte review, peer invitation or report link.', { cause })
    }
    if (
      url.origin !== window.location.origin ||
      url.pathname !== '/' ||
      url.search ||
      url.username ||
      url.password
    )
      throw Error('Use a private link from this SealByte workspace.')
    route = url.hash.slice(1)
  }
  if (!/^(?:review|invite|report)\//.test(route) || !destination(route, null))
    throw Error('Enter a complete SealByte review, peer invitation or report link.')
  return route
}

// "signedIn" reads as "Signed in", not "signed In".
const auditLabel = (action) => {
  const words = action
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]/g, ' ')
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// Requests from the sign-in page and the public website. Approving uses the
// normal account approval, with the person's organization as the cohort.
function Requests({ directory, disabled, task, mutate }) {
  const requests = directory.requests ?? []
  const pending = requests.filter((item) => item.status === 'pending')
  const earlier = requests.filter((item) => item.status !== 'pending').slice(0, 20)
  const row = (item, actions) => (
    <li className="owner-row" key={item.id}>
      <div className="stack">
        <strong>{item.email}</strong>
        <p className="fine">{[item.name, item.organization, item.topic].filter(Boolean).join(' · ')}</p>
        {item.note && (
          <p className="statement" dir="auto">
            {item.note}
          </p>
        )}
        <p className="fine">
          {item.source === 'website' ? 'From sealbyte.org' : 'From the sign-in page'} ·{' '}
          {localDate(item.createdAt)}
          {item.status !== 'pending' ? ' · ' + item.status : ''}
        </p>
      </div>
      {actions}
    </li>
  )
  return (
    <section className="panel pane stack" aria-labelledby="requests-title">
      <h2 id="requests-title">Access requests</h2>
      {!pending.length && <p>No pending requests.</p>}
      <ul className="owner-list">
        {pending.map((item) =>
          row(
            item,
            <div className="account-actions">
              <Button
                disabled={disabled}
                onClick={() =>
                  task('approve-request', () =>
                    mutate(
                      'approveAccount',
                      { email: item.email, cohort: item.organization.slice(0, 80) },
                      `Approve ${item.email}${item.organization ? ' in cohort ' + item.organization : ''}? They can then sign in with Google.`,
                      'Account approved. Tell them they can sign in now.',
                    ),
                  )
                }
              >
                Approve account
              </Button>
              <Button
                variant="text"
                disabled={disabled}
                onClick={() =>
                  task('dismiss-request', () =>
                    mutate(
                      'dismissRequest',
                      { id: item.id },
                      `Dismiss the request from ${item.email}?`,
                      'Request dismissed.',
                    ),
                  )
                }
              >
                Dismiss
              </Button>
            </div>,
          ),
        )}
      </ul>
      {earlier.length > 0 && (
        <details>
          <summary>Earlier requests ({earlier.length})</summary>
          <ul className="owner-list">{earlier.map((item) => row(item, null))}</ul>
        </details>
      )}
    </section>
  )
}

export default function Owner() {
  const [directory, setDirectory] = useState(null)
  const [ready, setReady] = useState(false)
  const [email, setEmail] = useState('')
  const [cohort, setCohort] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteCohort, setInviteCohort] = useState('')
  const [hours, setHours] = useState('72')
  const [returnTo, setReturnTo] = useState('onboarding')
  const [privateDestination, setPrivateDestination] = useState('')
  const [generated, setGenerated] = useState(null)
  const [notice, setNotice] = useState('')
  const { task, busy, error } = useTask()
  async function reload() {
    setReady(false)
    const data = await call('accessList')
    setDirectory(data)
    setReady(true)
  }
  useEffect(() => {
    task('load', reload)
  }, [])
  async function mutate(action, payload, confirmation, message) {
    if (!ready || !window.confirm(confirmation)) return
    setNotice('')
    setGenerated(null)
    setReady(false)
    let result
    try {
      result = await call(action, { ...payload, version: directory.version })
    } catch (failure) {
      if (failure.status === 409) {
        await reload()
        throw Error(
          'The directory changed in another tab. The latest directory is loaded. Review it and submit your change again.',
          { cause: failure },
        )
      }
      throw failure
    }
    if (action === 'createInvitation') setGenerated(result)
    // A failed refresh leaves all mutation controls disabled until an explicit
    // reload, including when the original response was lost in transit.
    await reload()
    setNotice(message)
  }
  const disabled = !ready || !!busy
  if (!directory && busy) return <Loading>Loading access directory…</Loading>
  return (
    <div className="stack owner-screen">
      <div className="heading">
        <div>
          <h1>Owner dashboard</h1>
          <p>Approve Google accounts and invite people to their own private workspaces.</p>
        </div>
        <Button
          variant="secondary"
          icon={RotateCw}
          disabled={!!busy}
          onClick={() => task('load', reload)}
        >
          Reload directory
        </Button>
      </div>
      <OwnerLinks />
      <Problem message={error} />
      {notice && (
        <p className="notice success" role="status">
          {notice}
        </p>
      )}
      {!ready && !busy && (
        <p className="notice">
          Reload the directory before making changes. Your last change may already have been saved.
        </p>
      )}
      {generated && <InvitationCopy key={generated.id} invitation={generated} />}
      <p className="fine">
        Approval does not give access to another person’s private reviews. Bootstrap owners cannot be
        revoked here.
      </p>
      <div className="owner-forms">
        <section className="panel pane stack" aria-labelledby="approve-title">
          <h2 id="approve-title">Approve an account</h2>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              task('approve', () =>
                mutate(
                  'approveAccount',
                  { email: email.trim(), cohort: cohort.trim() },
                  `Approve ${email.trim()} for Google access${cohort.trim() ? ` in cohort ${cohort.trim()}` : ''}?`,
                  'Account approval saved.',
                ),
              )
            }}
          >
            <label className="field">
              Google account email
              <input
                type="email"
                required
                maxLength={254}
                autoComplete="off"
                value={email}
                disabled={disabled}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="field">
              Account cohort
              <input
                maxLength={80}
                value={cohort}
                disabled={disabled}
                onChange={(event) => setCohort(event.target.value)}
                placeholder="Optional team label"
              />
            </label>
            <p className="fine">
              Use an existing address to update its cohort or reapprove access. Earlier revoked sessions
              stay signed out.
            </p>
            <Button type="submit" disabled={disabled} loading={busy === 'approve'}>
              Approve account
            </Button>
          </form>
        </section>
        <section className="panel pane stack" aria-labelledby="invitation-title">
          <h2 id="invitation-title">Invite a person</h2>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              task('invite', () =>
                mutate(
                  'createInvitation',
                  {
                    email: inviteEmail.trim(),
                    cohort: inviteCohort.trim(),
                    expiresInHours: Number(hours),
                    returnTo: invitationDestination(returnTo, privateDestination),
                  },
                  `Create a ${hours}-hour invitation for ${inviteEmail.trim()}? Any pending invitation for this address will be replaced.`,
                  'Invitation created. Copy it before leaving this page.',
                ),
              )
            }}
          >
            <label className="field">
              Invitation email
              <input
                type="email"
                required
                maxLength={254}
                autoComplete="off"
                disabled={disabled}
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
              />
            </label>
            <label className="field">
              Invitation cohort
              <input
                maxLength={80}
                disabled={disabled}
                value={inviteCohort}
                onChange={(event) => setInviteCohort(event.target.value)}
                placeholder="Optional team label"
              />
            </label>
            <div className="owner-field-pair">
              <label className="field">
                Expires in hours
                <input
                  type="number"
                  min="1"
                  max="168"
                  step="1"
                  required
                  disabled={disabled}
                  value={hours}
                  onChange={(event) => setHours(event.target.value)}
                />
              </label>
              <label className="field">
                After acceptance
                <select
                  aria-label="After acceptance"
                  disabled={disabled}
                  value={returnTo}
                  onChange={(event) => setReturnTo(event.target.value)}
                >
                  <option value="onboarding">Getting started</option>
                  <option value="new">New review</option>
                  <option value="history">Review history</option>
                  <option value="private">Existing review or private link</option>
                </select>
              </label>
            </div>
            {returnTo === 'private' && (
              <label className="field">
                Review destination
                <input
                  aria-label="Review destination"
                  aria-describedby="invitation-destination-help"
                  type="password"
                  autoComplete="off"
                  required
                  maxLength={2048}
                  disabled={disabled}
                  value={privateDestination}
                  onChange={(event) => setPrivateDestination(event.target.value)}
                />
                <span className="fine" id="invitation-destination-help">
                  Paste a review, peer invitation or report link from this workspace. Its private address
                  stays hidden.
                </span>
              </label>
            )}
            <Button type="submit" disabled={disabled} loading={busy === 'invite'}>
              Create invitation
            </Button>
          </form>
        </section>
      </div>
      {directory && (
        <>
          <Requests directory={directory} disabled={disabled} task={task} mutate={mutate} />
          <section className="panel pane stack" aria-labelledby="members-title">
            <h2 id="members-title">Access directory</h2>
            {!directory.members.length && <p>No accounts are listed.</p>}
            <ul className="owner-list">
              {directory.members.map((member) => (
                <li key={member.email} className="owner-row">
                  <div className="stack">
                    <strong>{member.email}</strong>
                    <p className="fine">
                      {{ owner: 'Owner', reviewer: 'Peer reviewer' }[member.role] || 'Member'} ·{' '}
                      {member.status} ·{' '}
                      {{ bootstrap: 'Bootstrap', peer: 'Peer invitation' }[member.source] || 'Managed'}
                    </p>
                    <p className="fine">
                      Cohort: {member.cohort || 'Unassigned'}
                      {member.updatedAt ? ` · Updated ${localDate(member.updatedAt)}` : ''}
                    </p>
                    {member.lastSignInAt && (
                      <p className="fine">Last sign-in: {localDate(member.lastSignInAt)}</p>
                    )}
                  </div>
                  <div className="account-actions">
                    <Button
                      variant="secondary"
                      disabled={disabled}
                      onClick={() => {
                        setEmail(member.email)
                        setCohort(member.cohort || '')
                        document.getElementById('approve-title').scrollIntoView({ block: 'center' })
                        document.querySelector('input[type="email"]').focus()
                      }}
                    >
                      Edit approval
                    </Button>
                    {member.role !== 'owner' && member.status === 'approved' && (
                      <Button
                        variant="text"
                        disabled={disabled}
                        onClick={() =>
                          task('revoke', () =>
                            mutate(
                              'revokeAccount',
                              { email: member.email },
                              `Revoke access for ${member.email}? Active sessions and pending invitations will stop working.`,
                              'Account access revoked.',
                            ),
                          )
                        }
                      >
                        Revoke access
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
          <section className="panel pane stack" aria-labelledby="invitations-title">
            <h2 id="invitations-title">Invitations</h2>
            {!directory.invitations.length && <p>No invitations yet.</p>}
            <ul className="owner-list">
              {directory.invitations.map((invitation) => (
                <li className="owner-row" key={invitation.id}>
                  <div className="stack">
                    <strong>{invitation.email}</strong>
                    <p className="fine">
                      {invitation.status} · Cohort: {invitation.cohort || 'Unassigned'} ·{' '}
                      {invitation.kind === 'peer'
                        ? 'Peer review from ' + invitation.invitedBy
                        : destinationLabel(invitation.destination)}
                    </p>
                    <p className="fine">
                      Created {localDate(invitation.createdAt)} · Expires{' '}
                      {localDate(invitation.expiresAt)}
                    </p>
                    {invitation.acceptedAt && (
                      <p className="fine">Accepted {localDate(invitation.acceptedAt)}</p>
                    )}
                  </div>
                  {invitation.status === 'pending' && (
                    <Button
                      variant="secondary"
                      disabled={disabled}
                      onClick={() =>
                        task('revoke-invitation', () =>
                          mutate(
                            'revokeInvitation',
                            { id: invitation.id },
                            `Revoke the pending invitation for ${invitation.email}? Its link will stop working.`,
                            'Invitation revoked.',
                          ),
                        )
                      }
                    >
                      Revoke invitation
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <section className="panel pane stack" aria-labelledby="audit-title">
            <h2 id="audit-title">Access audit</h2>
            <p className="fine">
              Recent access changes retained by the service. Invitation tokens and review evidence are
              not included.
            </p>
            {!directory.audit.length && <p>No access changes recorded.</p>}
            <ol className="owner-list">
              {directory.audit.map((entry) => (
                <li className="owner-row" key={entry.id}>
                  <div className="stack">
                    <strong>{auditLabel(entry.action)}</strong>
                    <p className="fine">
                      {entry.actorEmail} → {entry.targetEmail}
                    </p>
                    <time className="fine" dateTime={entry.createdAt}>
                      {localDate(entry.createdAt)}
                    </time>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  )
}

const columns = [
  ['reviews', 'Reviews'],
  ['signed', 'Signed'],
  ['failed', 'Interrupted'],
  ['external', 'External AI reviews'],
  ['edits', 'Edits'],
  ['exclusions', 'Exclusions'],
  ['meanAnalysisMs', 'Mean analysis time'],
  ['meanCompletionMs', 'Mean completion time'],
]
const duration = (value) =>
  value == null
    ? 'Unavailable'
    : value < 1000
      ? Math.round(value) + ' ms'
      : value < 60000
        ? (value / 1000).toFixed(1) + ' s'
        : (value / 60000).toFixed(1) + ' min'
function MetricList({ totals }) {
  return (
    <dl className="pilot-metrics">
      {columns.map(([key, label]) => (
        <div key={key}>
          <dt>{label}</dt>
          <dd>{key.endsWith('Ms') ? duration(totals[key]) : (totals[key] ?? 'Unavailable')}</dd>
        </div>
      ))}
    </dl>
  )
}
function csvCell(value) {
  const text = String(value ?? '')
  // Team labels are user input. Keep spreadsheet formulas inert on export.
  return '"' + (/^[\s]*[=+\-@\t\r]/.test(text) ? "'" + text : text).replaceAll('"', '""') + '"'
}
function exportSummary(summary) {
  const keys = ['participants', ...columns.map(([key]) => key), 'costUsd']
  const header = [
    'scope',
    'cohort',
    ...keys,
    'generatedAt',
    'retentionDays',
    'coverageParticipants',
    'coverageRecords',
    'coverageIncomplete',
    'coverageLimit',
    'billingNote',
  ]
  const data = [
    { scope: 'total', name: '', participants: summary.coverage.participants, ...summary.totals },
    ...summary.cohorts.map((cohort) => ({ scope: 'cohort', ...cohort })),
  ]
  const rows = data.map((row) => [
    row.scope,
    row.name,
    ...keys.map((key) => (key === 'costUsd' ? '' : row[key])),
    summary.generatedAt,
    summary.retentionDays,
    summary.coverage.participants,
    summary.coverage.records,
    summary.coverage.incomplete,
    summary.coverage.limit,
    'Per-review billing unavailable; record actual invoices in the pilot worksheet.',
  ])
  const blob = new Blob(
    ['\ufeff' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'],
    { type: 'text/csv;charset=utf-8' },
  )
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'sealbyte-pilot-aggregates.csv'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function Pilot() {
  const [summary, setSummary] = useState(null)
  const { task, busy, error } = useTask()
  const load = () =>
    task('load', async () => {
      setSummary(null)
      setSummary(await call('pilotSummary'))
    })
  useEffect(() => {
    load()
  }, [])
  return (
    <div className="stack owner-screen">
      <div className="heading">
        <div>
          <h1>Pilot aggregates</h1>
          <p>Retained review activity grouped by the account’s cohort.</p>
        </div>
        <Button variant="secondary" icon={RotateCw} disabled={!!busy} onClick={load}>
          Refresh totals
        </Button>
      </div>
      <OwnerLinks pilot />
      <Problem message={error} />
      {busy && <Loading>Loading retained review totals…</Loading>}
      {summary && (
        <>
          <section className="panel pane stack" aria-labelledby="coverage-title">
            <h2 id="coverage-title">Coverage and privacy</h2>
            <p>
              {summary.coverage.participants} participants · {summary.coverage.records} retained records
              · {summary.retentionDays}-day retention.
            </p>
            <p className={summary.coverage.incomplete ? 'notice issue' : 'fine'} role="status">
              {summary.coverage.incomplete
                ? 'Partial coverage: some records or participants could not be included. These totals are incomplete.'
                : 'Coverage is complete within the retained records returned by this bounded query.'}{' '}
              Query limit: {summary.coverage.limit}.
            </p>
            <p className="fine">
              Participants are distinct signed-in accounts recorded in the directory, including approved
              and revoked accounts; they are not a count of approved seats. Generated{' '}
              {localDate(summary.generatedAt)}. Deleted and expired reviews are excluded. These
              aggregates include no participant emails, document titles, evidence or private links.
            </p>
            <p>
              Model billing is unavailable per review. Costs are not zero: record actual provider
              invoices in the pilot worksheet. The CSV leaves cost fields blank.
            </p>
            <Button variant="secondary" icon={Download} onClick={() => exportSummary(summary)}>
              Export aggregate CSV
            </Button>
          </section>
          <section className="panel pane stack" aria-labelledby="totals-title">
            <h2 id="totals-title">All retained reviews</h2>
            <MetricList totals={summary.totals} />
          </section>
          <section className="stack" aria-labelledby="cohorts-title">
            <h2 id="cohorts-title">By cohort</h2>
            <p className="fine">
              Use up to three distinct team labels in the access directory for your first customer pilot.
              Labels do not imply that recruitment or customer feedback is complete.
            </p>
            {!summary.cohorts.length && (
              <p className="panel pane">No cohort activity is available yet.</p>
            )}
            {summary.cohorts.map((cohort) => (
              <article className="panel pane stack" key={cohort.name}>
                <h3>{cohort.name || 'Unassigned'}</h3>
                <p>{cohort.participants} participants</p>
                <MetricList totals={cohort} />
              </article>
            ))}
          </section>
        </>
      )}
    </div>
  )
}
