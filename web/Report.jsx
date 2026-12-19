import { useEffect, useState } from 'react'
import { BadgeCheck, Download, FileCheck2, Printer, ShieldCheck, Upload } from 'lucide-react'
import { call } from './api.js'
import { Button, Problem, localDate, useTask } from './kit.jsx'

export function Kind({ value }) {
  return (
    <span className={'badge ' + value}>
      {{ supported: 'Supported', gap: 'Evidence gap', conflict: 'Conflict' }[value]}
    </span>
  )
}

export function Excerpt({ name, quote, onOpen }) {
  return (
    <blockquote>
      {onOpen ? (
        <button type="button" onClick={onOpen} title="View source in context">
          {name}
        </button>
      ) : (
        <strong>{name}</strong>
      )}
      <p dir="auto">{quote}</p>
    </blockquote>
  )
}

function download(report, signed) {
  const data = new Blob([JSON.stringify({ report, signed }, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(data)
  link.download = 'sealbyte-' + signed.hash.slice(0, 12) + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

function Result({ valid }) {
  if (valid === null) return null
  if (!valid)
    return (
      <Problem message="Signature invalid. This report could not be verified against the current SealByte key." />
    )
  return (
    <div className="notice success" role="status">
      <ShieldCheck size={17} />
      <span>Signature verified. This report matches the current SealByte signing key.</span>
    </div>
  )
}

export function Report({ report, signed, verified = false }) {
  const { task, busy, error } = useTask()
  const [valid, setValid] = useState(verified || null)
  useEffect(() => {
    // Browser-generated print headers can include the address, including access tokens.
    const url = window.location.href
    if (!window.location.hash.startsWith('#report/')) return
    const hide = () => window.history.replaceState(window.history.state, '', window.location.pathname)
    const restore = () => {
      if (!window.location.hash) window.history.replaceState(window.history.state, '', url)
    }
    window.addEventListener('beforeprint', hide)
    window.addEventListener('afterprint', restore)
    return () => {
      window.removeEventListener('beforeprint', hide)
      window.removeEventListener('afterprint', restore)
    }
  }, [])
  function verify() {
    task('verify', async () => {
      setValid(null)
      const result = await call('verify', { report, signed })
      setValid(result.valid)
    })
  }
  return (
    <section className="stack edition">
      <div className="row tools">
        <Button variant="secondary" icon={FileCheck2} onClick={verify} loading={busy === 'verify'}>
          Verify signature
        </Button>
        <Button variant="secondary" icon={Download} onClick={() => download(report, signed)}>
          Download JSON
        </Button>
        <Button variant="secondary" icon={Printer} onClick={() => window.print()}>
          Print report
        </Button>
      </div>
      <Problem message={error} />
      <Result valid={valid} />
      <article className="panel paper">
        <div className="row between">
          <span className="report-brand">
            <img src="/sealbyte.svg" height="28" width="28" alt="" />
            SealByte
          </span>
          <span className="chip-line">
            <BadgeCheck size={16} />
            Signed report
          </span>
        </div>
        <header className="paper-head">
          <h1>{report.title}</h1>
          <span className="meta mono">
            Revision {report.revision} · {report.mode} review
          </span>
          <p>{report.summary}</p>
        </header>
        {report.items.map((item, i) => (
          <section className="paper-item stack" key={item.id}>
            <div className="row between">
              <span className="mono meta">
                {String(i + 1).padStart(2, '0')} / {item.category}
              </span>
              <Kind value={item.kind} />
            </div>
            <h2>{item.title}</h2>
            <p className="statement" dir="auto">
              {item.text}
            </p>
            {item.citations.map((citation, j) => (
              <Excerpt key={j} {...citation} />
            ))}
          </section>
        ))}
        <footer className="paper-foot stack">
          <h2>Approval record</h2>
          <dl className="approvals">
            <div>
              <dt>Lead reviewer</dt>
              <dd>{report.leadName}</dd>
            </div>
            <div>
              <dt>Peer reviewer</dt>
              <dd>{report.peerName}</dd>
            </div>
            <div>
              <dt>Issued</dt>
              <dd>{localDate(report.issuedAt)}</dd>
            </div>
          </dl>
          <dl className="proof">
            {report.previous && (
              <div>
                <dt>Previous revision · {report.previous.revision}</dt>
                <dd>{report.previous.digest}</dd>
              </div>
            )}
            <div>
              <dt>Evidence digest</dt>
              <dd>{report.digest}</dd>
            </div>
            <div>
              <dt>Report SHA-256</dt>
              <dd>{signed.hash}</dd>
            </div>
            <div>
              <dt>Ed25519 signature</dt>
              <dd>{signed.signature}</dd>
            </div>
          </dl>
          <p className="fine">
            The signature binds this edition to SealByte. Reviewer names are supplied by participants.
            Verify the original JSON file to check integrity.
          </p>
        </footer>
      </article>
    </section>
  )
}

export function Verify() {
  const [file, setFile] = useState(null)
  const [edition, setEdition] = useState(null)
  const { task, busy, error, setError } = useTask()
  function submit(e) {
    e.preventDefault()
    task('verify', async () => {
      setEdition(null)
      if (!file || file.size > 384 * 1024) throw Error('Select a signed report JSON file up to 384 KB.')
      let data
      try {
        data = JSON.parse(await file.text())
      } catch {
        throw Error('Could not read this file. Use the original downloaded JSON report.')
      }
      if (!data?.report || !data.signed) throw Error('This file is missing a report or signature.')
      const { report, signed } = data
      const { valid } = await call('verify', { report, signed })
      setEdition(valid ? { report, signed } : false)
    })
  }
  return (
    <>
      <form className="panel center-card stack pane tools" onSubmit={submit}>
        <Upload size={26} />
        <h1>Verify report</h1>
        <p>
          SealByte checks the signed JSON against its current signing key. Only upload a report you’re
          authorized to share with SealByte.
        </p>
        <label className="field">
          Signed report file
          <input
            required
            type="file"
            disabled={!!busy}
            accept=".json,application/json"
            onChange={(e) => {
              setEdition(null)
              setError('')
              setFile(e.target.files[0])
            }}
          />
        </label>
        <Problem message={error} />
        {edition === false && <Result valid={false} />}
        <Button type="submit" icon={ShieldCheck} loading={!!busy}>
          Verify report
        </Button>
      </form>
      {edition && <Report {...edition} verified />}
    </>
  )
}
