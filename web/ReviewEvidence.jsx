import { useRef, useState } from 'react'
import { Check, Copy, Paperclip, RefreshCw, X } from 'lucide-react'
import { Button, Modal, Problem, useTask } from './kit.jsx'
import { modelMode } from './ReviewOverview.jsx'
import { evidenceLimits, formatCount } from '../lib/limits.js'
import { maxPdfBytes, pdfText } from './pdf-text.js'

const checks = {
  revision:
    'Match the version or commit to the build manifest. A mention alone cannot identify the deployed artifact.',
  validation:
    'Check the test suite, revision and outcome together. A single run cannot establish results for other suites.',
  approval: 'Check who made the decision, when it took effect and which revision it covers.',
  scope: 'Compare the named components and exclusions with the boundaries of this review.',
  changes:
    'Compare the change record with the previous revision before carrying prior conclusions forward.',
  limitations: 'Check each open item for an owner, a due date and evidence of completion.',
}

export function Explanation({ item }) {
  const explanation =
    item.kind === 'conflict'
      ? 'The cited accounts disagree. Compare their dates and scope before deciding which one applies.'
      : item.kind === 'supported'
        ? 'The cited text supports this observation. A supported finding does not certify release safety.'
        : item.citations.length
          ? 'The cited text is relevant but leaves a question open. Read it in context before requesting another record.'
          : 'No matching excerpt was found in the submitted material. Check the originals in case the model missed a passage.'
  return (
    <div className="review-explanation">
      <strong>How to read this finding</strong>
      <p>{item.rationale || explanation}</p>
      {item.caveat ? (
        <>
          <strong>Model critique</strong>
          <p>{item.caveat}</p>
        </>
      ) : (
        checks[item.id] && <p>{checks[item.id]}</p>
      )}
    </div>
  )
}

export function EvidenceRequest({ item, revision }) {
  const [result, setResult] = useState('')
  // Copy only the visible request and revision. Do not append source text, reviewer names or private decisions.
  const request = `For revision ${revision} — ${item.category}\n${item.question}\nPlease include the source record and its date.`
  async function copy() {
    try {
      await navigator.clipboard.writeText(request)
      setResult('Copied')
    } catch {
      setResult('Select')
    }
  }
  return (
    <div className="prompt review-request">
      <strong>Follow-up</strong>
      <p>{item.question}</p>
      <Button variant="text" icon={result === 'Copied' ? Check : Copy} onClick={copy}>
        Copy evidence request
      </Button>
      <span role="status">{result === 'Copied' && 'Copied'}</span>
      {result === 'Select' && (
        <label className="field">
          Copy the selected request
          <textarea
            readOnly
            autoFocus
            value={request}
            rows={4}
            onFocus={(event) => event.target.select()}
          />
        </label>
      )}
    </div>
  )
}

async function documentFrom(form, record, item) {
  const file = form.get('file')
  let text = form.get('text') || ''
  let name = form.get('name').trim()
  if (file?.name) {
    if (!/\.(txt|md|csv|json|pdf)$/i.test(file.name))
      throw Error('Choose a TXT, MD, CSV, JSON or PDF file.')
    if (/\.pdf$/i.test(file.name)) {
      if (file.size > maxPdfBytes) throw Error(file.name + ' is larger than 25 MB. Use a smaller PDF.')
      // A recheck adds one source. A PDF that needs splitting belongs in a new review.
      const { sources } = await pdfText(file)
      if (sources.length > 1)
        throw Error(
          `${file.name} needs more than one source. Add its relevant pages as text, or start a new review.`,
        )
      text = sources[0].text
    } else {
      if (file.size > evidenceLimits.perDocument * 4)
        throw Error(`Use up to ${formatCount(evidenceLimits.perDocument)} characters for one source.`)
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      } catch {
        throw Error('Could not read this file. Save it as UTF-8 plain text and try again.')
      }
    }
    name ||= file.name
  }
  if (!text?.trim()) throw Error('Paste evidence or choose a file containing text.')
  if (!text.isWellFormed() || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text.replace(/[\r\n\t]/g, '')))
    throw Error('Remove binary data and control characters. Use plain text only.')
  if (text.length > evidenceLimits.perDocument)
    throw Error(`Use up to ${formatCount(evidenceLimits.perDocument)} characters for one source.`)
  if (
    record.documents.reduce((total, doc) => total + doc.text.length, text.length) > evidenceLimits.total
  )
    throw Error(`Use up to ${formatCount(evidenceLimits.total)} characters across all sources.`)
  const names = new Set(record.documents.map((doc) => doc.name.toLowerCase()))
  if (!name) {
    let n = 1
    do name = item.category + ' notes ' + n++
    while (names.has(name.toLowerCase()))
  }
  if (name.length > 100) throw Error('Enter a shorter source name, up to 100 characters.')
  if (names.has(name.toLowerCase())) throw Error('Give this source a distinct name.')
  return { name, text }
}

export function Recheck({ item, adding, record, busy, error, mutate, dismiss }) {
  const [fileName, setFileName] = useState('')
  const [pasted, setPasted] = useState(false)
  const [consent, setConsent] = useState(false)
  const picker = useRef(null)
  const { task, busy: reading, error: problem, setError } = useTask()
  const locked = !!busy || !!reading
  const remaining = Math.min(
    evidenceLimits.perDocument,
    record.documents.reduce((n, doc) => n - doc.text.length, evidenceLimits.total),
  )
  function changed() {
    setConsent(false)
    setError('')
  }
  function submit(event) {
    event.preventDefault()
    if (locked || (record.allowExternal && !consent)) return
    const form = new FormData(event.currentTarget)
    setConsent(false)
    task('submit', async () => {
      const payload = { observationId: item.id }
      if (adding) payload.document = await documentFrom(form, record, item)
      if (record.allowExternal) payload.allowExternal = true
      await mutate('recheck', payload)
    })
  }
  return (
    <Modal title={adding ? 'Add evidence' : 'Recheck this finding'} close={() => !locked && dismiss()}>
      <form data-private-form className="stack recheck-form" onSubmit={submit}>
        <div>
          <strong>{item.title}</strong>
          <p>{item.question}</p>
        </div>
        {adding && (
          <>
            {!fileName && (
              <label className="field">
                Paste evidence
                <textarea
                  name="text"
                  rows={3}
                  readOnly={locked}
                  onChange={(event) => {
                    setPasted(!!event.target.value)
                    changed()
                  }}
                />
              </label>
            )}
            <div className="row">
              <input
                hidden
                aria-label="Evidence file"
                type="file"
                accept=".txt,.md,.csv,.json,.pdf"
                name="file"
                ref={picker}
                disabled={locked || pasted}
                onChange={(event) => {
                  setFileName(event.target.files[0]?.name || '')
                  changed()
                }}
              />
              <Button
                variant="secondary"
                icon={fileName ? X : Paperclip}
                disabled={locked || pasted}
                onClick={() => {
                  if (!fileName) return picker.current.click()
                  picker.current.value = ''
                  setFileName('')
                  changed()
                }}
              >
                {fileName ? 'Remove file' : 'Attach file'}
              </Button>
              <span className="fine" role="status">
                {fileName || 'TXT, MD, CSV or JSON'}
              </span>
            </div>
            <label className="field">
              Source name (optional)
              <input name="name" maxLength={100} readOnly={locked} onChange={changed} />
            </label>
            <p className="fine">
              {remaining.toLocaleString('en-US')} characters available. Use authorized records only. Omit
              code, credentials and personal data.
            </p>
          </>
        )}
        <div className="notice">
          {adding
            ? 'Your peer can see the full source. SealByte rechecks every topic across all sources. This finding and any changed findings need a new decision.'
            : 'SealByte rechecks every topic across all sources. This finding and any other changed findings will need a new decision.'}
        </div>
        {record.allowExternal ? (
          <label className="consent">
            <input
              type="checkbox"
              required
              autoComplete="off"
              checked={consent}
              disabled={locked}
              onChange={(event) => setConsent(event.target.checked)}
            />
            <span>
              <strong>{modelMode(record)}</strong>I authorize sharing{' '}
              {record.reasoning
                ? 'up to 18 excerpts, preliminary findings and citation references across all topics for review and critique'
                : 'candidate excerpts'}{' '}
              with {record.editor || 'the same external model'}
              {record.gateway === 'Mastra' && ' via Mastra Gateway'} for this recheck. I confirm this
              material is nonconfidential.
            </span>
          </label>
        ) : (
          <p className="fine">Built-in review only. Evidence stays on SealByte.</p>
        )}
        <Problem message={problem || error} />
        <div className="row">
          <Button
            type="submit"
            icon={RefreshCw}
            disabled={locked || (record.allowExternal && !consent)}
            loading={locked}
          >
            {locked ? 'Rechecking evidence…' : 'Recheck this finding'}
          </Button>
          <Button variant="text" disabled={locked} onClick={dismiss}>
            Cancel
          </Button>
        </div>
        {locked && <p role="status">{modelMode(record)} in progress. Keep this window open.</p>}
      </form>
    </Modal>
  )
}
