import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  FilePlus2,
  Link2,
  Link2Off,
  LockKeyhole,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react'
import { call } from './api.js'
import {
  Badge,
  Button,
  Loading,
  Modal,
  PrivateLink,
  Problem,
  dialogTrigger,
  Signal,
  localDate,
  useTask,
} from './kit.jsx'
import { Excerpt, Kind, Report } from './Report.jsx'
import { kindNames } from './reportData.js'
import { evidenceLimits } from '../lib/limits.js'
import ReviewOverview, { goToSection, modelMode } from './ReviewOverview.jsx'
import { EvidenceRequest, Explanation, Recheck } from './ReviewEvidence.jsx'
import './review.css'

function Source({ doc, quote, close }) {
  const target = useRef(null)
  useEffect(() => {
    target.current?.scrollIntoView({ block: 'center' })
  }, [])
  const index = quote ? doc.text.indexOf(quote) : -1
  return (
    <Modal title={doc.name} close={close}>
      <div className="source-text" dir="auto">
        {index < 0 ? (
          doc.text
        ) : (
          <>
            {doc.text.slice(0, index)}
            <mark ref={target}>{quote}</mark>
            {doc.text.slice(index + quote.length)}
          </>
        )}
      </div>
    </Modal>
  )
}

function Snapshot({ record, open }) {
  const info = record.analysis?.metrics
  return (
    <section className="panel pane stack snapshot">
      <h2>Evidence snapshot</h2>
      <div>
        {record.documents.map((doc, i) => (
          <button type="button" className="view-doc" key={i} {...dialogTrigger(() => open({ doc }))}>
            <FileText size={16} />
            <span>{doc.name}</span>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
      <dl className="proof">
        {info?.model && (
          <div>
            <dt>Evidence model</dt>
            <dd>{info.model}</dd>
          </div>
        )}
        {info && Number.isFinite(info.durationMs) && (
          <div>
            <dt>Analysis</dt>
            <dd>
              {info.passages} {info.passages === 1 ? 'passage' : 'passages'} ·{' '}
              {(info.durationMs / 1000).toFixed(2)}s
            </dd>
          </div>
        )}
        {record.allowExternal && (
          <div>
            <dt>{modelMode(record)}</dt>
            <dd>
              {info?.generated === false
                ? record.reasoning
                  ? 'No eligible excerpts'
                  : 'No competing excerpts'
                : info?.generated
                  ? 'Used'
                  : 'Authorized'}
            </dd>
            {record.reasoning && info?.generated && (
              <dd>
                {info.excerpts} {info.excerpts === 1 ? 'excerpt' : 'excerpts'} sent · {info.reviewed}{' '}
                {info.reviewed === 1 ? 'critique' : 'critiques'} applied
                {info.rejected > 0 && ` · ${info.rejected} rejected`}
              </dd>
            )}
            {record.editor && (
              <dd>
                {record.editor}
                {record.gateway === 'Mastra' && ' via Mastra Gateway'}
              </dd>
            )}
          </div>
        )}
        {record.recheckedAt && (
          <div>
            <dt>Last recheck</dt>
            <dd>{localDate(record.recheckedAt)}</dd>
          </div>
        )}
        {record.previous && (
          <div>
            <dt>Previous revision</dt>
            <dd>
              {record.role === 'lead' ? (
                <a href={'#review/' + record.previous.id}>{record.previous.revision}</a>
              ) : (
                record.previous.revision
              )}
            </dd>
          </div>
        )}
        {record.expiresAt && (
          <div>
            <dt>Retained until</dt>
            <dd>{localDate(record.expiresAt)}</dd>
          </div>
        )}
      </dl>
      <details className="review-provenance">
        <summary>Analysis details and digest</summary>
        {record.analysis?.summary && <p>{record.analysis.summary}</p>}
        <dl className="proof">
          <div>
            <dt>Evidence digest</dt>
            <dd>{record.digest}</dd>
          </div>
        </dl>
      </details>
    </section>
  )
}

function Decision({ decision, item, mutate, busy, action, setAction, canResolve }) {
  async function save(verdict, value) {
    if (await mutate('decide', { observationId: item.id, verdict, ...value })) setAction('')
  }
  if (decision && !action)
    return (
      <Button variant="text" icon={Pencil} disabled={!!busy} onClick={() => setAction('choose')}>
        Change decision
      </Button>
    )
  if (action === 'edit' || action === 'exclude' || (canResolve && action === 'resolve')) {
    const edit = action === 'edit'
    const resolve = action === 'resolve'
    const label = resolve ? 'Resolution note' : edit ? 'Edited observation' : 'Reason for exclusion'
    return (
      <form
        data-private-form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          const value = form.get('replacement')
          save(
            action,
            edit
              ? { text: value, kind: form.get('kind'), title: form.get('title') }
              : resolve
                ? { text: value }
                : { reason: value },
          )
        }}
      >
        {resolve && (
          <p>
            Explain how the cited evidence resolves this finding. This note will appear in the report
            with the citation.
          </p>
        )}
        {edit && (
          <fieldset className="verdict-choice" disabled={!!busy}>
            <legend>Status in the signed report</legend>
            <div className="row">
              {Object.entries(kindNames).map(([value, name]) => (
                <label key={value} className="verdict-option">
                  <input
                    type="radio"
                    name="kind"
                    value={value}
                    defaultChecked={(decision?.kind ?? item.kind) === value}
                    disabled={value === 'supported' && !item.citations.length}
                  />
                  {name}
                </label>
              ))}
            </div>
            <p className="fine">
              {item.citations.length
                ? 'Choose what the evidence shows. The report uses your status, not the AI draft’s.'
                : 'Supported needs a quoted excerpt. Record this finding as an evidence gap or conflict.'}
            </p>
          </fieldset>
        )}
        {edit && (
          <label className="field">
            Finding title
            <input
              name="title"
              required
              minLength={2}
              maxLength={80}
              readOnly={!!busy}
              defaultValue={decision?.title ?? item.title}
            />
          </label>
        )}
        <label className="field">
          {label}
          <textarea
            aria-label={label}
            name="replacement"
            required
            autoFocus
            readOnly={!!busy}
            rows={4}
            maxLength={4000}
            defaultValue={
              edit
                ? decision?.text || item.draft
                : resolve
                  ? decision?.verdict === 'resolve'
                    ? decision.text
                    : ''
                  : decision?.reason
            }
          />
        </label>
        <div className="row">
          <Button
            type="submit"
            variant={edit || resolve ? 'primary' : 'danger'}
            loading={busy === 'decide'}
            disabled={!!busy}
          >
            {resolve ? 'Confirm resolution' : edit ? 'Save edit' : 'Confirm exclusion'}
          </Button>
          <Button variant="text" onClick={() => setAction('')} disabled={!!busy}>
            Cancel
          </Button>
        </div>
      </form>
    )
  }
  return (
    <div className="row decisions">
      <Button icon={Check} onClick={() => save('accept')} disabled={!!busy}>
        {['edit', 'resolve'].includes(decision?.verdict) ? 'Restore AI draft' : 'Accept'}
      </Button>
      <Button variant="secondary" icon={Pencil} onClick={() => setAction('edit')} disabled={!!busy}>
        Edit
      </Button>
      <Button variant="text" icon={X} onClick={() => setAction('exclude')} disabled={!!busy}>
        Exclude
      </Button>
      {canResolve && (
        <Button variant="text" icon={BadgeCheck} onClick={() => setAction('resolve')} disabled={!!busy}>
          Mark as resolved
        </Button>
      )}
      {decision && (
        <Button variant="text" onClick={() => setAction('')} disabled={!!busy}>
          Cancel
        </Button>
      )}
    </div>
  )
}

function Observation({
  item,
  number,
  record,
  editable,
  mutate,
  busy,
  open,
  action,
  setAction,
  recheck,
  unsaved,
  receipt,
}) {
  const decision = record.decisions[item.id]
  const [explained, setExplained] = useState(false)
  const edited = decision?.verdict === 'edit'
  const kind = (edited && decision.kind) || item.kind
  const title = (edited && decision.title) || item.title
  const canResolve =
    item.kind === 'supported' &&
    item.citations.length > 0 &&
    item.citations.every(
      ({ source, quote }) =>
        Number.isInteger(source) && quote?.trim() && record.documents[source]?.text.includes(quote),
    )
  const atLimit =
    record.documents.length >= evidenceLimits.documents ||
    record.documents.reduce((n, doc) => n + doc.text.length, 0) >= evidenceLimits.total
  return (
    <article
      className="panel pane stack observation"
      id={'finding-' + item.id}
      tabIndex={-1}
      aria-labelledby={'title-' + item.id}
    >
      <div className="row between">
        <span className="mono meta">
          {String(number).padStart(2, '0')} / {item.category}
        </span>
        <Kind value={kind} />
      </div>
      <h2 id={'title-' + item.id}>{title}</h2>
      {kind !== item.kind && (
        <p className="fine verdict-change">
          The lead changed the status from {kindNames[item.kind]}. The signed report uses{' '}
          {kindNames[kind]}.
        </p>
      )}
      {receipt && (
        <p className="notice success" role="status">
          {receipt}
        </p>
      )}
      {decision && (
        <span className={'decision ' + decision.verdict}>
          {
            {
              accept: 'Accepted',
              edit: 'Edited by lead',
              exclude: 'Excluded from report',
              resolve: 'Resolved',
            }[decision.verdict]
          }
        </span>
      )}
      <p className="statement" dir="auto">
        {decision?.text || item.draft}
      </p>
      {['edit', 'resolve'].includes(decision?.verdict) && (
        <details open={action === 'choose'}>
          <summary>Original AI draft</summary>
          <p className="statement" dir="auto">
            {item.draft}
          </p>
        </details>
      )}
      {decision?.reason && (
        <div className="notice statement">
          <div>
            <strong>Exclusion reason</strong>
            <p>{decision.reason}</p>
          </div>
        </div>
      )}
      <button
        type="button"
        className="review-explain"
        aria-expanded={explained}
        onClick={() => setExplained(!explained)}
      >
        {explained ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        Explain this finding
      </button>
      {explained && <Explanation item={item} />}
      {item.citations.map(({ source, quote }, i) => {
        const doc = record.documents[source]
        if (!doc?.text.includes(quote))
          return (
            <p className="notice issue" key={i}>
              This excerpt no longer matches the source. Recheck the finding.
            </p>
          )
        return <Excerpt key={i} name={doc.name} quote={quote} onOpen={() => open({ doc, quote })} />
      })}
      {!item.citations.length && <p className="fine">No supporting excerpt was identified.</p>}
      {editable && (
        <div className="controls">
          <Decision
            canResolve={canResolve}
            action={action}
            setAction={setAction}
            decision={decision}
            item={item}
            mutate={mutate}
            busy={busy}
          />
        </div>
      )}
      {item.question && (item.kind !== 'supported' || explained) && (
        <EvidenceRequest key={item.question} item={item} revision={record.revision} />
      )}
      {record.status !== 'signed' && (
        <div className="review-rechecks row">
          {editable && (
            <>
              <Button
                variant="text"
                icon={FilePlus2}
                disabled={!!busy || unsaved || atLimit}
                {...dialogTrigger(() => recheck(item, true))}
              >
                Add evidence
              </Button>
              <Button
                variant="text"
                icon={RefreshCw}
                disabled={!!busy || unsaved}
                {...dialogTrigger(() => recheck(item, false))}
              >
                Recheck this finding
              </Button>
            </>
          )}
          <button type="button" className="review-return" onClick={() => goToSection('overview')}>
            <ArrowUp size={14} /> Back to overview
          </button>
          {editable && atLimit && (
            <p className="fine">This review has reached its source or character limit.</p>
          )}
          {editable && unsaved && (
            <p className="fine">Save or cancel open decisions before rechecking evidence.</p>
          )}
        </div>
      )}
    </article>
  )
}

function Progress({ count, total }) {
  return (
    <div className="stack progress" aria-live="polite">
      <strong>
        {count} of {total} observations reviewed
      </strong>
      <progress value={count} max={total || 1} aria-label="Observations reviewed" />
    </div>
  )
}

function Feedback({ record }) {
  const earlier = record.previousFeedback
  const omitted = record.omittedFeedback ?? 0
  return (
    <div className="notice anchored">
      <div>
        <strong>Feedback from {record.peerName}</strong>
        <p className="statement" dir="auto">
          {record.feedback}
        </p>
        {earlier?.length > 0 && (
          <details>
            <summary>Earlier feedback ({earlier.length})</summary>
            {omitted > 0 && (
              <p className="fine">
                {omitted === 1 ? 'One older request was' : omitted + ' older requests were'} omitted.
              </p>
            )}
            <ol start={omitted + 1}>
              {earlier.map((message, index) => (
                <li key={index} className="statement" dir="auto">
                  {message}
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </div>
  )
}

function Name({ name, role, busy }) {
  return (
    <label className="field">
      {role} reviewer
      <input
        type="text"
        name="name"
        key={name}
        defaultValue={name}
        readOnly={!!name || !!busy}
        onKeyDown={(event) => {
          // Finishing a name must not implicitly freeze or sign the report.
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          const form = event.currentTarget.form
          if (event.currentTarget.reportValidity()) {
            form.querySelector('textarea, button[type="submit"]:enabled')?.focus()
          }
        }}
        placeholder="Full name"
        maxLength={100}
        required
      />
    </label>
  )
}

function PeerEmail({ busy, defaultValue }) {
  return (
    <div className="stack">
      <label className="field">
        Peer reviewer’s Google email
        <input
          type="email"
          name="peerEmail"
          maxLength={254}
          autoComplete="off"
          spellCheck="false"
          readOnly={!!busy}
          defaultValue={defaultValue}
          placeholder="name@protocol.org"
          aria-describedby="peer-email-hint"
        />
      </label>
      <p className="fine" id="peer-email-hint">
        Recommended. The link then admits only this Google account as a reviewer, without a separate
        approval.
      </p>
    </div>
  )
}

function Approval({ record, busy, mutate, invitation, peer, unsaved }) {
  const [returning, setReturning] = useState(false)
  const lead = record.role === 'lead'
  const total = record.analysis.observations.length
  const decisions = Object.values(record.decisions)
  const approved = decisions.filter((d) => d.verdict !== 'exclude').length
  const ready = decisions.length === total
  function submit(e) {
    e.preventDefault()
    if (lead && unsaved) return
    const data = Object.fromEntries(new FormData(e.currentTarget))
    mutate(lead ? 'submit' : returning ? 'return' : 'sign', data)
  }
  if (lead && record.status === 'peer')
    return (
      <div className="panel pane stack">
        <h2>Awaiting peer review</h2>
        {record.peerJoined ? (
          <p>The independent reviewer has access. Refresh to check for changes.</p>
        ) : (
          <>
            {peer?.error && <Problem message={peer.error} />}
            {invitation ? (
              <PrivateLink
                key={invitation + (peer?.url ?? '')}
                token={invitation}
                type="invite"
                id={record.id}
                expiresAt={peer?.expiresAt ?? record.inviteExpiresAt}
                url={peer?.url}
                email={peer?.email}
                admitted={peer?.admitted}
              />
            ) : (
              <p>Share the one-use invitation separately. If you no longer have it, replace it below.</p>
            )}
            <form
              data-private-form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                const { peerEmail } = Object.fromEntries(new FormData(e.currentTarget))
                mutate('submit', { name: record.leadName, peerEmail })
              }}
            >
              <PeerEmail busy={busy} defaultValue={peer?.email} key={peer?.email ?? 'peer'} />
              <Button
                type="submit"
                variant="secondary"
                icon={RefreshCw}
                loading={busy === 'submit'}
                disabled={!!busy}
              >
                Replace invitation
              </Button>
              <p className="fine">Replacing the invitation revokes the current link.</p>
            </form>
          </>
        )}
      </div>
    )
  if (!lead && record.status === 'returned')
    return (
      <div className="panel pane stack">
        <h2>Changes requested</h2>
        <p>Refresh this review after the lead submits the revised draft.</p>
      </div>
    )
  return (
    <form data-private-form className="panel pane stack" onSubmit={submit}>
      <h2>{lead ? 'Lead review' : 'Peer review'}</h2>
      {lead && <Progress count={decisions.length} total={total} />}
      {!lead && (
        <p>
          Submitted by <strong>{record.leadName}</strong>. Check each observation and the cited evidence
          before signing.
        </p>
      )}
      {ready && (
        <p>
          {approved
            ? approved + ' of ' + total + ' observations will be included with their cited excerpts.'
            : 'Approve at least one observation to continue.'}
        </p>
      )}
      {lead && unsaved && (
        <p role="status" className="notice">
          Save or cancel open decisions before submitting.
        </p>
      )}
      <Name role={lead ? 'Lead' : 'Peer'} name={lead ? record.leadName : record.peerName} busy={busy} />
      {lead && !record.peerJoined && <PeerEmail busy={busy} />}
      {lead ? (
        <>
          <Button
            type="submit"
            icon={Send}
            loading={busy === 'submit'}
            disabled={!!busy || !ready || !approved || unsaved}
          >
            Send for peer review
          </Button>
          <p className="fine">
            {record.peerJoined
              ? 'Resubmitting freezes your decisions for the same reviewer.'
              : 'This freezes your decisions and creates a one-use invitation valid for up to 24 hours. A peer can view all evidence. The signed report lists every submitted source by name and fingerprint.'}
          </p>
        </>
      ) : returning ? (
        <>
          <label className="field">
            Feedback
            <textarea name="feedback" rows={5} autoFocus required readOnly={!!busy} maxLength={4000} />
          </label>
          <Button type="submit" disabled={!!busy} loading={busy === 'return'}>
            Send feedback
          </Button>
          <Button variant="text" onClick={() => setReturning(false)} disabled={!!busy}>
            Cancel
          </Button>
        </>
      ) : (
        <>
          <p className="fine">
            Signing locks the report. Reviewer names and approved excerpts appear in the signed edition.
          </p>
          <Button type="submit" icon={BadgeCheck} disabled={!!busy} loading={busy === 'sign'}>
            Sign report
          </Button>
          <Button
            variant="secondary"
            icon={RotateCcw}
            disabled={!!busy}
            onClick={() => setReturning(true)}
          >
            Return for changes
          </Button>
        </>
      )}
    </form>
  )
}

function Sharing({ record, token, busy, mutate }) {
  const active = record.shareExpiresAt && Date.parse(record.shareExpiresAt) > Date.now()
  const [days, setDays] = useState('3')
  return (
    <section className="panel pane stack">
      <h2>Report access</h2>
      {active && token ? (
        <PrivateLink
          type="report"
          id={record.id}
          expiresAt={record.shareExpiresAt}
          token={token}
          key={token}
        />
      ) : (
        <p>
          {active
            ? 'The current link expires ' + localDate(record.shareExpiresAt) + '.'
            : 'Create a read-only link to the signed edition and its cited excerpts. Anyone with the link can read it without an account, so signers and delegates can open it on their phones.'}
        </p>
      )}
      <label className="field">
        Link lifetime
        <select value={days} disabled={!!busy} onChange={(e) => setDays(e.target.value)}>
          <option value="3">3 days</option>
          <option value="7">7 days</option>
          <option value="14">14 days</option>
        </select>
      </label>
      <Button
        icon={Link2}
        disabled={!!busy}
        loading={busy === 'share'}
        onClick={() => mutate('share', { days: Number(days) })}
      >
        {active ? 'Replace report link' : 'Create report link'}
      </Button>
      {active && (
        <>
          <p className="fine">Replacing the link revokes the previous one.</p>
          <Button
            variant="secondary"
            icon={Link2Off}
            disabled={!!busy}
            loading={busy === 'unshare'}
            onClick={() => mutate('unshare')}
          >
            Revoke report link
          </Button>
        </>
      )}
      <a className="btn secondary" href={'#reassess/' + record.id}>
        Reassess
        <ArrowRight size={16} />
      </a>
    </section>
  )
}

function AnalysisProgress({ record }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="stack review-processing">
      <div className="row between">
        <Loading>Analyzing evidence…</Loading>
        <span className="mono meta">{elapsed}s elapsed</span>
      </div>
      <progress aria-label="Analyzing evidence" />
      <p>
        SealByte compares passages across {record.mode === 'light' ? 'three' : 'six'} topics and checks
        citations against your sources.{' '}
        {record.reasoning
          ? 'The external model will review the evidence and critique the findings.'
          : record.allowExternal
            ? 'The external model selects between competing excerpts when needed.'
            : 'Evidence stays on SealByte.'}
      </p>
      <p className="fine">
        The results will appear here when analysis finishes. You can reopen this review from Review
        history.
      </p>
    </div>
  )
}

function Inference({ record, busy, retry }) {
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    const delay = Date.parse(record.retryAt) - Date.now()
    if (!(delay > 0)) {
      setWaiting(false)
      return
    }
    setWaiting(true)
    const timer = setTimeout(() => setWaiting(false), delay + 100)
    return () => clearTimeout(timer)
  }, [record.retryAt])
  return (
    <section className="panel stack">
      <div className="model">
        <Signal active={busy === 'run'} />
        <div className="chip-line">
          <LockKeyhole size={15} />
          Evidence saved
        </div>
        <strong>
          {record.documents.length} {record.documents.length === 1 ? 'source' : 'sources'}
        </strong>
        <span>Revision {record.revision}</span>
      </div>
      <div className="pane stack">
        {busy === 'run' ? (
          <AnalysisProgress record={record} />
        ) : (
          <>
            <h2>
              {record.status === 'running'
                ? 'Analysis in progress'
                : record.status === 'queued'
                  ? 'Ready for analysis'
                  : 'Analysis interrupted'}
            </h2>
            <p>
              {record.error ||
                'Refresh to check the latest status. Retrying checks for completed results before starting another run.'}
            </p>
            {waiting && (
              <p className="fine">
                If the run remains interrupted, retry after {localDate(record.retryAt)}.
              </p>
            )}
            <Button icon={RotateCcw} onClick={retry} disabled={!!busy || waiting}>
              {record.reasoning
                ? 'Retry with external review'
                : record.allowExternal
                  ? 'Retry with external selection'
                  : 'Retry analysis'}
            </Button>
            {record.allowExternal && record.status === 'failed' && (
              <a className="btn secondary" href="#new">
                Start a new built-in review
              </a>
            )}
          </>
        )}
      </div>
    </section>
  )
}

export default function Review({ id, entry }) {
  const workspace = useRef(null)
  const [record, setRecord] = useState(entry?.record)
  const [link, setLink] = useState(null)
  const [actions, setActions] = useState({})
  const [source, setSource] = useState(null)
  const [recheck, setRecheck] = useState(null)
  const [receipt, setReceipt] = useState(null)
  const [remove, setRemove] = useState(false)
  const { task, busy, error, setError } = useTask()
  async function request(action, payload = {}) {
    try {
      return await call(action, { id, ...payload })
    } catch (e) {
      if (e.status === 403 || e.status === 404) {
        setRecord(null)
        setSource(null)
        setRecheck(null)
        setReceipt(null)
        setLink(null)
        setActions({})
        setRemove(false)
      }
      throw e
    }
  }
  const latest = async () => {
    const { record: fresh } = await request('get')
    setReceipt(null)
    if (fresh.status !== record?.status) setActions({})
    setRecord(fresh)
    return fresh
  }
  function refresh() {
    return task('refresh', latest)
  }
  function run(initial) {
    return task('run', async () => {
      const current = initial || (await latest())
      if (!['running', 'queued', 'failed'].includes(current.status)) return
      if (current.status === 'running' && Date.parse(current.retryAt) > Date.now()) return
      try {
        const { record: result } = await request('run', { version: current.version })
        setRecord(result)
      } catch (e) {
        if (e.status === 403 || e.status === 404) throw e
        const result = await latest()
        if (!result?.analysis) throw e
      }
    })
  }
  useEffect(() => {
    if (entry?.autoRun) run(entry.record)
    else if (!record) refresh()
  }, [])
  useEffect(() => {
    if (receipt) goToSection('finding-' + receipt.id)
  }, [receipt])
  function mutate(action, payload = {}) {
    return task(action, async () => {
      const result = await request(action, { version: record.version, ...payload })
      if (action === 'remove') {
        // Deletion already confirmed discarding these fields. Ignore a late response after leaving.
        if (!workspace.current) return
        for (const form of workspace.current.querySelectorAll('form[data-private-form]')) form.reset()
        window.location.replace('#history')
        return true
      }
      const next = result.record
      setRecord(next)
      if (action === 'recheck') {
        const invalidated = Object.keys(record.decisions).filter((id) => !next.decisions[id]).length
        const message = [
          payload.document ? 'Evidence added.' : '',
          'Recheck complete.',
          invalidated
            ? invalidated === 1
              ? 'One decision needs review again.'
              : invalidated + ' decisions need review again.'
            : '',
        ]
          .filter(Boolean)
          .join(' ')
        setRecheck(null)
        setReceipt({ id: payload.observationId, message })
      } else setReceipt(null)
      if (result.token) setLink({ token: result.token, version: next.version, peer: result.peer })
      if (next.status !== record.status) {
        const main = document.getElementById('main')
        main.focus({ preventScroll: true })
        window.scrollTo(0, 0)
      }
      return true
    })
  }
  if (!record) {
    return error ? (
      <div className="center-card stack">
        <Problem message={error} />
        <p>
          Use the browser profile that created or joined this review. Deleted or expired reviews cannot
          be reopened.
        </p>
        <a href="#history">Review history</a>
        <Button variant="secondary" onClick={refresh}>
          Retry
        </Button>
      </div>
    ) : (
      <Loading>Loading review…</Loading>
    )
  }
  const lead = record.role === 'lead'
  const editable = lead && ['review', 'returned'].includes(record.status)
  const unsaved = Object.values(actions).some(Boolean)
  const signed = record.status === 'signed'
  const token = link?.version === record.version ? link.token : null
  const observations = record.analysis?.observations.map((item, i) => (
    <Observation
      key={item.id}
      number={i + 1}
      item={item}
      record={record}
      busy={busy}
      editable={editable}
      unsaved={unsaved}
      receipt={receipt?.id === item.id ? receipt.message : ''}
      recheck={(item, adding) => {
        setError('')
        setRecheck({ item, adding })
      }}
      mutate={mutate}
      open={setSource}
      action={actions[item.id]}
      setAction={(value) => setActions((prev) => ({ ...prev, [item.id]: value }))}
    />
  ))
  return (
    <>
      <div className="tools row between top-actions">
        <a href="#history" className="back">
          <ArrowLeft size={15} />
          Review history
        </a>
        <Button
          icon={RefreshCw}
          variant="text"
          onClick={refresh}
          loading={busy === 'refresh'}
          disabled={!!busy}
        >
          Refresh review
        </Button>
      </div>
      <div className="heading tools">
        <div>
          <div className="row">
            <h1>{record.title}</h1>
            <Badge status={record.status} />
          </div>
          <p className="meta mono">
            Revision {record.revision} · {record.mode} · {record.role} workspace
          </p>
        </div>
      </div>
      {!remove && !recheck && <Problem message={error} />}
      {record.feedback && !signed && <Feedback record={record} />}
      <div ref={workspace} className="layout workspace">
        <div className="stack">
          {signed ? (
            <Report report={record.report} signed={record.signed} />
          ) : record.analysis ? (
            <>
              <ReviewOverview record={record} />
              {observations}
            </>
          ) : (
            <Inference record={record} busy={busy} retry={() => run()} />
          )}
          {signed && (
            <details className="tools panel pane">
              <summary>Private review history</summary>
              <div className="stack">
                {record.feedback && <Feedback record={record} />}
                {observations}
              </div>
            </details>
          )}
        </div>
        <aside className="stack tools" id="review-approval" tabIndex={-1}>
          {signed
            ? lead && <Sharing record={record} mutate={mutate} token={token} busy={busy} />
            : record.analysis && (
                <Approval
                  key={record.status}
                  record={record}
                  mutate={mutate}
                  busy={busy}
                  invitation={token}
                  peer={token ? link.peer : null}
                  unsaved={unsaved}
                />
              )}
          <Snapshot record={record} open={setSource} />
          {lead && (
            <Button
              variant="text danger-link"
              disabled={!!busy}
              icon={Trash2}
              {...dialogTrigger(() => {
                setError('')
                setRemove(true)
              })}
            >
              Delete review
            </Button>
          )}
        </aside>
      </div>
      {source && <Source {...source} close={() => setSource(null)} />}
      {recheck && editable && (
        <Recheck
          {...recheck}
          record={record}
          mutate={mutate}
          busy={busy}
          error={error}
          dismiss={() => {
            setRecheck(null)
            setError('')
          }}
        />
      )}
      {remove && (
        <Modal
          title="Delete this review?"
          close={() => {
            if (!busy) {
              setRemove(false)
              setError('')
            }
          }}
        >
          <div className="stack">
            <p>
              This permanently deletes the release evidence and decisions, revoking all invitations and
              report links. Previously downloaded copies remain available.
            </p>
            <Problem message={error} />
            <div className="row">
              <Button
                variant="danger"
                icon={Trash2}
                loading={busy === 'remove'}
                onClick={() => mutate('remove')}
              >
                Delete review
              </Button>
              <Button variant="secondary" disabled={!!busy} onClick={() => setRemove(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
