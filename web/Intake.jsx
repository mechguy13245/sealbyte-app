import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleHelp,
  Cpu,
  FileText,
  Layers3,
  LockKeyhole,
  Paperclip,
  Plus,
  Trash2,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react'
import { call } from './api.js'
import { detectRelease, documentTypes, inspectSource } from './intake-detection.js'
import { Button, Modal, Problem, Signal, dialogTrigger, useTask } from './kit.jsx'
import { evidenceLimits, formatCount } from '../lib/limits.js'
import { maxPdfBytes, pdfText } from './pdf-text.js'
import './intake.css'

const limits = {
  count: evidenceLimits.documents,
  length: evidenceLimits.total,
  perDocument: evidenceLimits.perDocument,
}
const formats = ['.txt', '.md', '.csv', '.json', '.pdf']
const chars = (n) => n.toLocaleString('en-US')

// Match the plain-text rules at intake while the original input is still editable.
const plain = (value) => value.isWellFormed() && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)

function automaticName(docs) {
  const used = new Set(docs.map((doc) => doc.name.trim().toLowerCase()))
  let number = 1
  while (used.has('notes ' + number)) number++
  return 'Notes ' + number
}

function How({ close }) {
  return (
    <Modal title="How the review works" close={close}>
      <ol className="steps copy">
        <li>
          <strong>Collect release evidence</strong>
          <p>
            Use test results, change records, existing audit notes and approvals from one exact revision.
            Include only authorized text.
          </p>
        </li>
        <li>
          <strong>Run the model</strong>
          <p>
            SealByte compares passages with review questions, groups related evidence and drafts
            observations with citations. It flags missing or conflicting records for follow-up.
          </p>
        </li>
        <li>
          <strong>Check each statement</strong>
          <p>
            Compare the draft with the original sources. Accept, correct or exclude every observation
            before inviting another reviewer.
          </p>
        </li>
        <li>
          <strong>Obtain independent sign-off</strong>
          <p>
            A second reviewer can request changes or sign the edition. Only a signed report can be shared
            with a client.
          </p>
        </li>
      </ol>
      <p className="notice">
        This review assesses documentation. It does not analyze executable code or certify that a release
        is safe.
      </p>
    </Modal>
  )
}

function Depth({ mode, setMode, disabled }) {
  return (
    <fieldset className="depth">
      <legend>Review depth</legend>
      {[
        ['standard', 'Standard', 'All six evidence checks', Layers3],
        ['light', 'Light', 'Three essential checks', Zap],
      ].map(([id, label, description, Icon]) => (
        <label className={'depth-choice' + (mode === id ? ' selected' : '')} key={id}>
          <input
            type="radio"
            name="mode"
            value={id}
            disabled={disabled}
            checked={mode === id}
            onChange={() => setMode(id)}
          />
          <Icon size={20} />
          <span>
            <strong>{label}</strong>
            <small>{description}</small>
          </span>
          <span className="radio" aria-hidden="true" />
        </label>
      ))}
      <details className="coverage fine">
        <summary>
          What gets checked <ChevronDown size={15} />
        </summary>
        {mode === 'standard'
          ? 'Release identity, validation, sign-off, review scope, change history and open work.'
          : 'Release identity, validation and sign-off.'}
      </details>
    </fieldset>
  )
}

function TypeField({ detected, value, onChange, disabled }) {
  return (
    <label className="type-field">
      <span>Document type</span>
      <select
        aria-label="Document type"
        value={value || ''}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Auto · {detected.line ? detected.value : 'Other'}</option>
        {documentTypes.map((kind) => (
          <option key={kind}>{kind}</option>
        ))}
      </select>
      <span className="fine">
        {value ? 'Draft label only' : detected.line && 'From line ' + detected.line}
      </span>
    </label>
  )
}

function origin(hint) {
  return hint.name + ' · line ' + hint.line
}

function ReleaseField({
  field,
  label,
  value,
  suggestions,
  manual,
  previous,
  disabled,
  onChange,
  hasEvidence,
}) {
  const input = useRef(null)
  const hint = suggestions.length === 1 ? suggestions[0] : null
  const matched = manual && suggestions.find((item) => item.value === value)
  const ambiguous = !manual && !previous && suggestions.length > 1
  const describe = 'origin-' + field
  function choose(next) {
    onChange(next)
    input.current.focus()
  }
  return (
    <div className="release-field">
      <label className="field">
        {label}
        <input
          ref={input}
          name={field}
          value={value}
          placeholder={field === 'title' ? 'Project or release name' : 'Commit, tag or version'}
          onChange={(event) => onChange(event.target.value)}
          aria-describedby={describe}
          disabled={disabled}
          minLength={field === 'title' ? 2 : 3}
          required
          spellCheck="false"
        />
      </label>
      <div className="origin fine" id={describe}>
        {manual || previous ? (
          <>
            <span>
              {!manual
                ? 'From the previous review'
                : matched
                  ? 'Matches ' + origin(matched)
                  : 'Manual entry'}
            </span>
            {manual && (
              <button type="button" disabled={disabled} onClick={() => choose(null)}>
                {previous
                  ? 'Use previous title'
                  : hint && !matched
                    ? 'Use ' + hint.value
                    : 'Detect automatically'}
              </button>
            )}
          </>
        ) : hint ? (
          <span>
            {hint.fallback ? 'Based on the revision in ' : 'Detected from '}
            {origin(hint)}
          </span>
        ) : ambiguous ? (
          <span>Multiple matches. Choose one or type your own.</span>
        ) : hasEvidence ? (
          <span>No clear match. Enter {field === 'title' ? 'a title' : 'the exact revision'}.</span>
        ) : null}
      </div>
      {ambiguous && (
        <div className="matches">
          {suggestions.slice(0, 4).map((item) => (
            <button
              type="button"
              key={item.value}
              disabled={disabled}
              onClick={() => choose(item.value)}
            >
              {item.value}
              <span className="fine">{origin(item)}</span>
            </button>
          ))}
          {suggestions.length > 4 && (
            <span className="fine">Showing 4 of {suggestions.length} matches</span>
          )}
        </div>
      )}
    </div>
  )
}

function edit(doc, update) {
  return (
    <div className="stack">
      <label className="field">
        Source name
        <input required value={doc.name} onChange={(e) => update({ ...doc, name: e.target.value })} />
      </label>
      <TypeField
        detected={inspectSource(doc).type}
        value={doc.type}
        onChange={(type) => update({ ...doc, type })}
      />
      <label className="field">
        Document text
        <textarea
          required
          rows={10}
          value={doc.text}
          onChange={(e) => update({ ...doc, text: e.target.value })}
        />
      </label>
    </div>
  )
}

const emptyDraft = { title: '', revision: '', docs: [], text: '', name: '', type: '', mode: 'standard' }

export default function Intake({ session, previous, onCreated, draftRef, onDraftChange }) {
  const [draft, setDraft] = useState(() =>
    draftRef?.current?.draft ? { ...emptyDraft, ...draftRef.current.draft } : emptyDraft,
  )
  const { docs, text, name, mode } = draft
  const update = (changes) => setDraft((current) => ({ ...current, ...changes }))
  // Keep retry information across a trip to History. Consent is always fresh.
  const submission = useRef(draftRef?.current?.submission?.current ?? null)
  useLayoutEffect(() => {
    if (draftRef) draftRef.current = draft === emptyDraft ? null : { draft, submission }
    if (draft !== emptyDraft) onDraftChange?.(draft)
  }, [draftRef, draft])
  const [modal, setModal] = useState(null)
  const [drag, setDrag] = useState(false)
  const [sharing, setSharing] = useState('off')
  const mastra = session.gateway === 'Mastra'
  const allowExternal = !!session.generationAvailable && sharing !== 'off'
  const reasoning = mastra && allowExternal && sharing === 'review'
  const picker = useRef(null)
  const input = useRef(null)
  const lastSource = useRef(null)
  const focusAfterChange = useRef(null)
  const { task, busy, error, setError } = useTask()
  // PDF reading can take a few seconds. Show the page being read and what was removed.
  const [reading, setReading] = useState(null)
  const [notice, setNotice] = useState('')
  useLayoutEffect(() => {
    const target = focusAfterChange.current
    if (!target || busy) return
    focusAfterChange.current = null
    target.current?.focus()
  }, [draft, busy, modal])

  function withNote(sources) {
    if (!text.trim()) return sources
    return [...sources, { name: name.trim() || automaticName(sources), text, type: draft.type }]
  }

  const length = docs.reduce((sum, d) => sum + d.text.length, 0) + text.length
  const next = useMemo(() => withNote(docs), [docs, text, name, draft.type])
  const count = next.length
  const detected = useMemo(() => detectRelease(next), [next])
  const { revisions, types } = detected
  // Persist overrides only. Suggestions follow edits, removals and pending notes.
  const titleManual = !!draft.title || draft.manualTitle
  const revisionManual = !!draft.revision || draft.manualRevision
  const revisionValue = revisionManual
    ? draft.revision
    : revisions.length === 1
      ? revisions[0].value
      : ''
  // A generic title based on the detected tag is misleading after a correction.
  const titles = detected.titles.filter(
    (hint) => !hint.fallback || revisionValue === revisions[0]?.value,
  )
  const titleValue = titleManual
    ? draft.title
    : previous?.title || (titles.length === 1 ? titles[0].value : '')
  function clear() {
    submission.current = null
    if (draftRef) draftRef.current = null
    setError('')
    setSharing('off')
    setModal(null)
    focusAfterChange.current = input
    setDraft(emptyDraft)
    onDraftChange?.(null)
  }

  function validate(documents) {
    if (!documents.length) return 'Add release evidence by pasting notes or attaching a document.'
    if (documents.length > limits.count)
      return 'Use up to eight evidence sources, including pasted notes.'
    if (documents.some((doc) => !doc.text.trim())) return 'Each source must contain some text.'
    if (documents.some((doc) => !doc.name.trim() || doc.name.length > 100))
      return 'Name each source using at most 100 characters.'
    if (documents.some((doc) => !plain(doc.name))) return 'Remove control characters from source names.'
    if (documents.some((doc) => doc.text.includes('\0')))
      return 'This file contains binary data. Use plain text instead.'
    const long = documents.find((doc) => doc.text.length > limits.perDocument)
    if (long)
      return `“${long.name}” has ${formatCount(long.text.length)} characters. Trim or split it to at most ${formatCount(limits.perDocument)} characters.`
    if (documents.reduce((sum, d) => sum + d.text.length, 0) > limits.length)
      return `Reduce the evidence to ${formatCount(limits.length)} characters in total.`
    const invalid = documents.find((doc) => !plain(doc.text.replace(/[\r\n\t]/g, '')))
    if (invalid) return 'Remove control characters from ' + invalid.name + '. Use plain text instead.'
    const unique = new Set(documents.map((doc) => doc.name.trim().toLowerCase()))
    if (unique.size !== documents.length) return 'Give every evidence source a distinct name.'
  }
  function addNote() {
    const problem = validate(next)
    if (problem) return setError(problem)
    setError('')
    focusAfterChange.current = next.length === limits.count ? lastSource : input
    update({ docs: next, name: '', text: '', type: '' })
  }
  function addFiles(files) {
    if (!files.length || busy) return
    setNotice('')
    task('upload', async () => {
      if (count + files.length > limits.count)
        throw Error('Use up to eight evidence sources, including pasted notes.')
      const incoming = []
      const notes = []
      for (const file of files) {
        const lower = file.name.toLowerCase()
        if (!formats.some((f) => lower.endsWith(f))) throw Error('Use TXT, MD, CSV, JSON or PDF files.')
        if (lower.endsWith('.pdf')) {
          if (file.size > maxPdfBytes)
            throw Error(file.name + ' is larger than 25 MB. Use a smaller PDF.')
          setReading({ name: file.name })
          try {
            const { sources, removed } = await pdfText(file, (page, pages) =>
              setReading({ name: file.name, page, pages }),
            )
            incoming.push(...sources)
            if (removed)
              notes.push(
                `Removed ${formatCount(removed)} code ${removed === 1 ? 'line' : 'lines'} from ${file.name}.`,
              )
            if (sources.length > 1)
              notes.push(`Split ${file.name} into ${sources.length} sources by page.`)
          } finally {
            setReading(null)
          }
          continue
        }
        if (file.size > limits.perDocument * 4)
          throw Error(
            `${file.name} exceeds the ${formatCount(limits.perDocument)} character limit for one source.`,
          )
        let content
        try {
          content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
        } catch {
          throw Error('Could not read ' + file.name + '. Save it as plain UTF-8 text and retry.')
        }
        incoming.push({ name: file.name, text: content })
      }
      const combined = [...docs, ...incoming]
      const problem = validate(withNote(combined))
      if (problem) throw Error(problem)
      focusAfterChange.current = lastSource
      update({ docs: combined })
      setNotice(notes.join(' '))
    })
  }
  function submit(event) {
    event.preventDefault()
    const title = titleValue.trim()
    const revision = revisionValue.trim()
    task('create', async () => {
      if (title.length < 2 || revision.length < 3)
        throw Error('Use at least two characters for the title and three for the revision.')
      if (title.length > 100 || revision.length > 100)
        throw Error('Use at most 100 characters each for the title and revision.')
      if (!plain(title) || !plain(revision))
        throw Error('Remove control characters from the title and revision.')
      const problem = validate(next)
      if (problem) throw Error(problem)
      const payload = {
        title,
        revision,
        mode,
        documents: next.map(({ name, text }) => ({ name, text })),
        ...(reasoning ? { reasoning: true } : {}),
        allowExternal,
        ...(allowExternal && mastra ? { gateway: session.gateway, editor: session.generator } : {}),
        ...(previous ? { previousId: previous.id } : {}),
      }
      // Retry the same submission if the server saved it but the response was lost.
      const fingerprint = JSON.stringify(payload)
      if (submission.current?.fingerprint !== fingerprint)
        submission.current = { requestId: crypto.randomUUID(), fingerprint }
      const { record } = await call('create', { ...payload, requestId: submission.current.requestId })
      // A delayed save must never clear a newer draft opened in this tab.
      if (!draftRef || draftRef.current?.draft === draft) {
        if (draftRef) draftRef.current = null
        onDraftChange?.(null)
      }
      onCreated(record)
    })
  }
  return (
    <>
      <div className="heading">
        <div>
          <h1>{previous ? 'Reassess a release' : 'New AI review'}</h1>
          <p>
            {previous
              ? 'New evidence and fresh decisions are required for this revision.'
              : 'Add evidence for one release. Check the details we find, then run your review.'}
          </p>
        </div>
        <Button variant="text" icon={CircleHelp} {...dialogTrigger(() => setModal('help'))}>
          How it works
        </Button>
      </div>
      {previous && (
        <div className="notice anchored">
          Previous review{' '}
          <a href={'#review/' + previous.id}>
            {previous.title} · {previous.revision}
          </a>
        </div>
      )}
      <form onSubmit={submit} onInput={() => setError('')} className="layout intake" aria-busy={!!busy}>
        <div className="panel source-panel">
          <div className="pane evidence">
            <div className="row between">
              <h2>Evidence</h2>
              <span className="mono meta" aria-live="polite" aria-atomic="true">
                {count} / 8 sources
              </span>
            </div>
            <p>Use change records, test summaries, approvals or prior audit notes.</p>
            {docs.map((doc, i) => (
              <div className="doc" key={i}>
                <button
                  type="button"
                  ref={i === docs.length - 1 ? lastSource : null}
                  className="doc-open"
                  disabled={!!busy}
                  {...dialogTrigger(() => setModal(i))}
                >
                  <FileText size={17} />
                  <span>
                    {doc.name}
                    <span className="source-kind fine">
                      {doc.type || types[i].value}
                      {doc.type ? ' · manual' : types[i].line ? ' · line ' + types[i].line : ''}
                    </span>
                  </span>
                  <small>{chars(doc.text.length)} characters</small>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={'Remove ' + doc.name}
                  disabled={!!busy}
                  onClick={() => {
                    setError('')
                    focusAfterChange.current = input
                    update({ docs: docs.filter((_, j) => j !== i) })
                  }}
                >
                  <X size={17} />
                </button>
              </div>
            ))}
            {docs.length < limits.count && (
              <div
                className={'composer' + (drag ? ' drag' : '')}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDrag(true)
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  setDrag(false)
                  addFiles([...e.dataTransfer.files])
                }}
              >
                <textarea
                  ref={input}
                  aria-label="Evidence notes"
                  name="notes"
                  rows={5}
                  value={text}
                  disabled={!!busy}
                  onChange={(e) => update({ text: e.target.value })}
                  placeholder="Paste release evidence or drop files here…"
                />
                {drag && (
                  <div className="drop">
                    <UploadCloud size={26} />
                    Drop files here
                  </div>
                )}
                {text.trim() && (
                  <>
                    <div className="note-name row">
                      <input
                        aria-label="Source name"
                        placeholder={automaticName(docs)}
                        value={name}
                        disabled={!!busy}
                        onChange={(e) => update({ name: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                          e.preventDefault()
                          if (!busy) addNote()
                        }}
                      />
                      <Button variant="text" onClick={addNote} icon={Plus} disabled={!!busy}>
                        Add note
                      </Button>
                    </div>
                    <TypeField
                      detected={types.at(-1)}
                      value={draft.type}
                      onChange={(type) => update({ type })}
                      disabled={!!busy}
                    />
                    <span className="fine">This note is included. Use Add note to start another.</span>
                  </>
                )}
                <div className="row between composer-actions">
                  <input
                    ref={picker}
                    aria-label="Evidence files"
                    hidden
                    multiple
                    type="file"
                    accept={formats.join(',')}
                    onChange={(e) => {
                      addFiles([...e.target.files])
                      e.target.value = ''
                    }}
                  />
                  <Button
                    variant="secondary"
                    icon={Paperclip}
                    onClick={() => picker.current.click()}
                    disabled={!!busy || count === 8}
                    loading={busy === 'upload'}
                  >
                    Add files
                  </Button>
                  <span className={'mono meta' + (length > limits.length ? ' over' : '')}>
                    {chars(length)} / {formatCount(limits.length)}
                  </span>
                </div>
              </div>
            )}
            <div className="evidence-foot row between">
              <span className="fine">
                TXT, MD, CSV, JSON or PDF · up to {formatCount(limits.perDocument)} characters per source
              </span>
              {(draft !== emptyDraft || allowExternal) && (
                <Button
                  variant="text"
                  icon={Trash2}
                  className="danger-link"
                  disabled={!!busy}
                  {...dialogTrigger(() => setModal('clear'))}
                >
                  Clear draft
                </Button>
              )}
            </div>
            {reading && (
              <p className="fine reading" role="status">
                Reading {reading.name}
                {reading.pages ? ` · page ${reading.page} of ${reading.pages}` : '…'}
              </p>
            )}
            {notice && !error && (
              <p className="notice" role="status">
                {notice}
              </p>
            )}
            <Problem message={error} />
          </div>
          <div className="pane confirm-release">
            <h2>Confirm release details</h2>
            <div className="input-pair">
              <ReleaseField
                field="title"
                label="Review title"
                suggestions={titles}
                value={titleValue}
                manual={titleManual}
                previous={previous}
                disabled={!!busy}
                hasEvidence={!!count}
                onChange={(title) => update({ title: title ?? '', manualTitle: title !== null })}
              />
              <ReleaseField
                field="revision"
                label="Revision"
                suggestions={revisions}
                value={revisionValue}
                manual={revisionManual}
                disabled={!!busy}
                hasEvidence={!!count}
                onChange={(revision) =>
                  update({ revision: revision ?? '', manualRevision: revision !== null })
                }
              />
            </div>
          </div>
        </div>
        <aside className="setup panel">
          <div className="model">
            <Signal />
            <div className="chip-line">
              <Cpu size={16} />
              Evidence model
            </div>
            <strong>{session.model}</strong>
            <span>Runs on SealByte</span>
          </div>
          <div className="pane">
            <Depth mode={mode} setMode={(mode) => update({ mode })} disabled={!!busy} />
            {session.generationAvailable && (
              <div className="sharing">
                <label className="consent">
                  <input
                    type="checkbox"
                    checked={allowExternal}
                    disabled={!!busy}
                    onChange={(e) => setSharing(e.target.checked ? 'select' : 'off')}
                  />
                  <span>
                    <strong>External excerpt selection (optional)</strong>
                    Share candidate excerpts with {session.generator || 'the external model'}
                    {mastra && ' via Mastra Gateway'}. I confirm this material is nonconfidential and
                    authorized for sharing.
                  </span>
                </label>
                {mastra && allowExternal && (
                  <label className="consent extra-consent">
                    <input
                      type="checkbox"
                      checked={reasoning}
                      disabled={!!busy}
                      onChange={(e) => setSharing(e.target.checked ? 'review' : 'select')}
                    />
                    <span>
                      <strong>AI evidence review</strong>
                      Also share selected evidence passages across sources and preliminary findings with{' '}
                      {session.generator} via Mastra Gateway to propose cited explanations and check
                      conclusions.
                    </span>
                  </label>
                )}
              </div>
            )}
            <div className="submit-strip">
              <Button
                className="wide launch"
                data-analytics-event="review run clicked"
                type="submit"
                disabled={!!busy}
                loading={busy === 'create'}
              >
                {busy === 'create' ? 'Saving evidence…' : 'Run AI review'}
                <ArrowRight size={18} />
              </Button>
            </div>
            <div className="privacy">
              <LockKeyhole size={15} />
              <span aria-live="polite">
                {reasoning
                  ? 'Selected passages can be shared even when only one excerpt matches a topic.'
                  : allowExternal
                    ? 'SealByte sends excerpts only when several match the same topic.'
                    : 'Evidence stays on SealByte. Only submit material you can share for review.'}
              </span>
            </div>
          </div>
        </aside>
      </form>
      {modal === 'clear' && (
        <Modal title="Clear this draft?" close={() => setModal(null)}>
          <div className="stack">
            <p>
              This removes the evidence and review settings in this draft. Saved reviews stay in your
              history.
            </p>
            <div className="row">
              <Button variant="secondary" onClick={() => setModal(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={clear}>
                Clear draft
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {modal === 'help' && <How close={() => setModal(null)} />}
      {typeof modal === 'number' && (
        <Editor
          source={docs[modal]}
          index={modal}
          docs={docs}
          close={() => setModal(null)}
          save={(value) => {
            setError('')
            update({ docs: docs.map((d, i) => (i === modal ? value : d)) })
            setModal(null)
          }}
          validate={(sources) => validate(withNote(sources))}
        />
      )}
    </>
  )
}

function Editor({ source, index, docs, close, save, validate }) {
  const [draft, setDraft] = useState(source)
  const [problem, setProblem] = useState('')
  return (
    <Modal title="Edit evidence" close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const value = { ...draft, name: draft.name.trim() }
          const reason = validate(docs.map((d, i) => (i === index ? value : d)))
          if (reason) return setProblem(reason)
          save(value)
        }}
      >
        {edit(draft, (value) => {
          setProblem('')
          setDraft(value)
        })}
        <Problem message={problem} />
        <Button type="submit" icon={Check}>
          Save source
        </Button>
      </form>
    </Modal>
  )
}
