import { useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  CircleHelp,
  Cpu,
  FileText,
  Layers3,
  LockKeyhole,
  Paperclip,
  Plus,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react'
import { call } from './api.js'
import { Button, Modal, Problem, Signal, dialogTrigger, useTask } from './kit.jsx'

const limits = { count: 8, length: 32000 }
const formats = ['.txt', '.md', '.csv', '.json']
const chars = (n) => n.toLocaleString('en-US')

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

function Depth({ mode, setMode }) {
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
      <p className="fine">
        {mode === 'standard'
          ? 'Release identity, validation, sign-off, review scope, change history and open work.'
          : 'Release identity, validation and sign-off.'}
      </p>
    </fieldset>
  )
}

function edit(doc, update) {
  return (
    <div className="stack">
      <label className="field">
        Source name
        <input
          required
          value={doc.name}
          maxLength={100}
          onChange={(e) => update({ ...doc, name: e.target.value })}
        />
      </label>
      <label className="field">
        Document text
        <textarea
          required
          rows={10}
          maxLength={limits.length}
          value={doc.text}
          onChange={(e) => update({ ...doc, text: e.target.value })}
        />
      </label>
    </div>
  )
}

export default function Intake({ session, previous, onCreated }) {
  const [docs, setDocs] = useState([])
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [mode, setMode] = useState('standard')
  const [modal, setModal] = useState(null)
  const [editing, setEditing] = useState(null)
  const [drag, setDrag] = useState(false)
  const [allowExternal, setAllowExternal] = useState(false)
  const mastra = session.gateway === 'Mastra'
  const picker = useRef(null)
  const input = useRef(null)
  const { task, busy, error, setError } = useTask()
  const length = docs.reduce((sum, d) => sum + d.text.length, 0) + text.length
  const count = docs.length + (text.trim() ? 1 : 0)
  const used = new Set(docs.map((doc) => doc.name.trim().toLowerCase()))
  let number = 1
  while (used.has('notes ' + number)) number++
  const note = { name: name.trim() || 'Notes ' + number, text }
  const next = text.trim() ? [...docs, note] : docs

  function validate(documents) {
    if (!documents.length) return 'Add release evidence by pasting notes or attaching a document.'
    if (documents.length > limits.count)
      return 'Use up to eight evidence sources, including pasted notes.'
    if (documents.some((doc) => !doc.text.trim())) return 'Each source must contain some text.'
    if (documents.some((doc) => !doc.name.trim() || doc.name.length > 100))
      return 'Name each source using at most 100 characters.'
    if (documents.some((doc) => doc.text.includes('\0')))
      return 'This file contains binary data. Use plain text instead.'
    if (documents.reduce((sum, d) => sum + d.text.length, 0) > limits.length)
      return 'Reduce the evidence to 32,000 characters in total.'
    const unique = new Set(documents.map((doc) => doc.name.trim().toLowerCase()))
    if (unique.size !== documents.length) return 'Give every evidence source a distinct name.'
  }
  function addNote() {
    const problem = validate(next)
    if (problem) return setError(problem)
    setError('')
    setDocs(next)
    setName('')
    setText('')
    if (next.length < limits.count) input.current.focus()
  }
  function addFiles(files) {
    if (!files.length || busy) return
    task('upload', async () => {
      if (count + files.length > limits.count)
        throw Error('Use up to eight evidence sources, including pasted notes.')
      const incoming = []
      for (const file of files) {
        if (!formats.some((f) => file.name.toLowerCase().endsWith(f)))
          throw Error('Use plain text files in TXT, MD, CSV or JSON format.')
        if (file.size > limits.length * 4) throw Error('This file exceeds the 32,000 character limit.')
        let content
        try {
          content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
        } catch {
          throw Error('Could not read ' + file.name + '. Save it as plain UTF-8 text and retry.')
        }
        incoming.push({ name: file.name, text: content })
      }
      const problem = validate([...next, ...incoming])
      if (problem) throw Error(problem)
      setDocs([...docs, ...incoming])
    })
  }
  function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const title = String(fields.get('title')).trim(),
      revision = String(fields.get('revision')).trim()
    task('create', async () => {
      if (title.length < 2 || revision.length < 3)
        throw Error('Use at least two characters for the title and three for the revision.')
      const problem = validate(next)
      if (problem) throw Error(problem)
      const { record } = await call('create', {
        title,
        revision,
        mode,
        documents: next,
        allowExternal,
        ...(allowExternal && mastra ? { gateway: session.gateway, editor: session.generator } : {}),
        ...(previous ? { previousId: previous.id } : {}),
      })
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
              : 'Turn release evidence into cited observations and follow-up questions.'}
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
          <div className="pane">
            <h2>Release details</h2>
            <div className="input-pair">
              <label className="field">
                Review title
                <input
                  name="title"
                  placeholder="Project or release name"
                  defaultValue={previous?.title || ''}
                  maxLength={100}
                  minLength={2}
                  required
                />
              </label>
              <label className="field">
                Revision
                <input
                  name="revision"
                  placeholder="Commit or version"
                  maxLength={100}
                  minLength={3}
                  required
                  spellCheck="false"
                />
              </label>
            </div>
          </div>
          <div className="pane evidence">
            <div className="row between">
              <h2>Evidence</h2>
              <span className="mono meta">{count} / 8 sources</span>
            </div>
            <p>Use change records, test summaries, approvals or prior audit notes.</p>
            {docs.map((doc, i) => (
              <div className="doc" key={i}>
                <button
                  type="button"
                  className="doc-open"
                  disabled={!!busy}
                  {...dialogTrigger(() => {
                    setEditing(doc)
                    setModal(i)
                  })}
                >
                  <FileText size={17} />
                  <span>{doc.name}</span>
                  <small>{chars(doc.text.length)} characters</small>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={'Remove ' + doc.name}
                  disabled={!!busy}
                  onClick={() => {
                    setError('')
                    setDocs(docs.filter((_, j) => j !== i))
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
                  rows={6}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Paste evidence here or drop files…"
                />
                {drag && (
                  <div className="drop">
                    <UploadCloud size={26} />
                    Drop files here
                  </div>
                )}
                {text.trim() && (
                  <div className="note-name row">
                    <input
                      aria-label="Source name"
                      maxLength={100}
                      placeholder={note.name}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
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
                    {chars(length)} / 32,000
                  </span>
                </div>
              </div>
            )}
            <p className="fine">TXT, MD, CSV or JSON · 32,000 characters total</p>
            <Problem message={error} />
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
            <Depth mode={mode} setMode={setMode} />
            {session.generationAvailable && (
              <label className="consent">
                <input
                  type="checkbox"
                  checked={allowExternal}
                  disabled={!!busy}
                  onChange={(e) => setAllowExternal(e.target.checked)}
                />
                <span>
                  <strong>External excerpt selection (optional)</strong>
                  Share candidate excerpts with {session.generator || 'the external model'}
                  {mastra && ' via Mastra Gateway'}. I confirm this material is nonconfidential and
                  authorized for sharing.
                </span>
              </label>
            )}
            <div className="submit-strip">
              <Button
                className="wide launch"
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
                {allowExternal
                  ? 'SealByte sends excerpts only when several match the same topic.'
                  : 'Evidence stays on SealByte. Only submit material you can share for review.'}
              </span>
            </div>
          </div>
        </aside>
      </form>
      {modal === 'help' && <How close={() => setModal(null)} />}
      {typeof modal === 'number' && (
        <Editor
          source={editing}
          index={modal}
          docs={next}
          close={() => setModal(null)}
          save={(value) => {
            setError('')
            setDocs(docs.map((d, i) => (i === modal ? value : d)))
            setModal(null)
          }}
          validate={validate}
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
