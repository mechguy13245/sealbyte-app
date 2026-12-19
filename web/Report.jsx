import { useState } from 'react'
import {
  BadgeCheck,
  Download,
  FileCheck2,
  FileJson,
  FileText,
  Printer,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import { call } from './api.js'
import { Button, Problem, dialogTrigger, useTask } from './kit.jsx'
import { approvalNote, kindNames, reportData, sourcesNote, verificationSteps } from './reportData.js'
import './report.css'

export function Kind({ value }) {
  return <span className={'badge ' + value}>{kindNames[value]}</span>
}

export function Excerpt({ name, quote, onOpen }) {
  return (
    <blockquote>
      {onOpen ? (
        <button type="button" {...dialogTrigger(onOpen)} title="View source in context">
          {name}
        </button>
      ) : (
        <strong>{name}</strong>
      )}
      <p className={quote.includes('\t') ? 'mono' : undefined} dir="auto">
        {quote}
      </p>
    </blockquote>
  )
}

function download(data, filename) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(data)
  link.download = filename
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

function RecordFields({ entries, className }) {
  return (
    <dl className={className}>
      {entries.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd dir="auto">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function SignedEdition({ data }) {
  return (
    <article className="panel release-sheet">
      <header className="release-heading">
        <div className="row between release-masthead">
          <span className="report-brand">
            <img src="/sealbyte.svg" height="30" width="30" alt="" />
            SealByte
          </span>
          <span className="release-seal">
            <BadgeCheck size={17} />
            Signed report
          </span>
        </div>
        <h1 dir="auto">{data.title}</h1>
        <div className="release-identity">
          <span>
            Revision <bdi className="mono">{data.revision}</bdi>
          </span>
          <span>{data.mode}</span>
          {data.previous && (
            <span>
              Previous revision <bdi className="mono">{data.previous}</bdi>
            </span>
          )}
        </div>
      </header>

      <section className="release-summary">
        <h2>Executive summary</h2>
        <p>
          {data.summary} {data.coverage}
        </p>
        <ul className="release-counts">
          {data.counts.map(({ kind, label, count }) => (
            <li key={kind} className={kind}>
              <strong>{count}</strong> {label}
            </li>
          ))}
        </ul>
      </section>

      <section className="release-sources">
        <h2>{data.complete ? 'Submitted sources' : 'Reviewed documents'}</h2>
        <p>{sourcesNote(data)}</p>
        {data.documents.length > 0 && (
          <ul>
            {data.documents.map(({ name, references, sha256 }) => (
              <li key={name}>
                <FileText size={16} />
                <strong dir="auto">{name}</strong>
                <span className="mono">{references}</span>
                {sha256 && (
                  <span className="mono fingerprint" title={'SHA-256 ' + sha256}>
                    SHA-256 {sha256}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="release-findings">
        <h2>Approved findings</h2>
        {data.findings.map((item) => (
          <section key={item.id} className="release-finding">
            <div className="row between">
              <span className="mono">
                {item.number} / {item.category}
              </span>
              <Kind value={item.kind} />
            </div>
            <h3>{item.title}</h3>
            <p className="statement" dir="auto">
              {item.text}
            </p>
            {item.citations.map(({ name, quote }, index) => (
              <Excerpt key={index} name={name} quote={quote} />
            ))}
            {!item.citations.length && <p className="fine">No excerpt cited.</p>}
          </section>
        ))}
      </section>

      <section className="release-limits">
        <h2>Remaining limitations</h2>
        <p>{data.limitations}</p>
      </section>
      <section className="release-approvals">
        <h2>Approval record</h2>
        <RecordFields className="release-reviewers" entries={data.approvals} />
        <p>{approvalNote}</p>
      </section>
      <footer className="release-verification">
        <h2>Independent verification</h2>
        <ol>
          {verificationSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <RecordFields className="release-proofs" entries={data.proofs} />
      </footer>
    </article>
  )
}

export function Report({ report, signed, verified = false }) {
  const { task, busy, error } = useTask()
  const [valid, setValid] = useState(verified || null)
  const data = reportData(report, signed)
  const filename = 'sealbyte-' + signed.hash.slice(0, 12)

  function verify() {
    task('verify', async () => {
      setValid(null)
      const result = await call('verify', { report, signed })
      setValid(result.valid)
    })
  }

  function saveJSON() {
    const json = JSON.stringify({ report, signed }, null, 2)
    download(new Blob([json], { type: 'application/json' }), filename + '.json')
  }

  function savePDF() {
    task('pdf', async () => {
      try {
        const { reportPDF } = await import('./reportPDF.js')
        download(await reportPDF(data), filename + '.pdf')
      } catch {
        throw Error('Could not create the PDF. Choose Print report and save as PDF instead.')
      }
    })
  }

  return (
    <section className="stack edition">
      <div className="tools release-actions" role="group" aria-label="Report actions">
        <Button icon={Download} onClick={savePDF} aria-busy={busy === 'pdf'} aria-disabled={!!busy}>
          {busy === 'pdf' ? 'Preparing PDF…' : 'Download PDF'}
        </Button>
        <Button variant="secondary" icon={Printer} onClick={() => window.print()}>
          Print report
        </Button>
        <Button variant="secondary" icon={FileJson} onClick={saveJSON}>
          Download JSON
        </Button>
        <Button
          variant="secondary"
          icon={FileCheck2}
          onClick={verify}
          loading={busy === 'verify'}
          disabled={!!busy}
        >
          Verify signature
        </Button>
      </div>
      <Problem message={error} />
      <Result valid={valid} />
      <SignedEdition data={data} />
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
