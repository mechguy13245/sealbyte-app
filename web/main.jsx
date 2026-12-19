import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource/ibm-plex-mono/latin-400.css'
import {
  ArrowRight,
  ChevronRight,
  CreditCard,
  FileCheck2,
  History,
  LockKeyhole,
  Plus,
  RotateCw,
  UsersRound,
  UserRoundCheck,
} from 'lucide-react'
import { call } from './api.js'
import Account, { callback, GoogleSignIn } from './Account.jsx'
import RequestAccess from './RequestAccess.jsx'
import { draftSync } from './draft.js'
import { currentHash, restartAt, signInDestination } from './routes.js'
import Owner, { Pilot } from './Owner.jsx'
import Onboarding, { Welcome } from './Onboarding.jsx'
import {
  Badge,
  Brand,
  Button,
  Loading,
  Problem,
  stages,
  dialogTrigger,
  localDate,
  useTask,
} from './kit.jsx'
import Intake from './Intake.jsx'
import Review from './Review.jsx'
import Plans from './Plans.jsx'
import { Report, Verify } from './Report.jsx'
import './style.css'

function Header({ hash, session, drafts, sync }) {
  const [showInfo, setShowInfo] = useState(false)
  const [route, invitation] = hash.split('/')
  const current = route === 'review' ? 'history' : route === 'reassess' ? 'new' : route
  return (
    <header className="bar">
      <div className="wrap navbar">
        <Brand />
        <nav aria-label="Workspace" className={session?.access?.owner ? 'owner-nav' : undefined}>
          {[
            // A peer reviewer account cannot start reviews of its own.
            ...(session?.access?.reviewer ? [] : [['new', 'New review', Plus]]),
            ['history', 'Review history', History],
            ['verify', 'Verify report', FileCheck2],
            ['plans', 'Plans', CreditCard],
            ...(session?.access?.owner ? [['owner', 'Owner', UsersRound]] : []),
          ].map(([id, label, Icon]) => (
            <a
              href={'#' + id}
              key={id}
              aria-current={current === id || (id === 'owner' && route === 'pilot') ? 'page' : undefined}
            >
              <Icon size={16} />
              {label}
            </a>
          ))}
        </nav>
        <button className="session-info" disabled={!session} {...dialogTrigger(() => setShowInfo(true))}>
          <LockKeyhole size={14} />
          {!session
            ? 'Workspace'
            : session.profile
              ? 'My workspace'
              : session.access?.required || session.methods?.includes('google')
                ? 'Sign in'
                : 'Private session'}
        </button>
        {showInfo && (
          <Account
            session={session}
            close={() => setShowInfo(false)}
            currentDraft={drafts.current.get('new')?.current?.draft}
            hasUnsavedWork={() =>
              unsavedReview() ||
              [...drafts.current].some(
                ([route, ref]) => route.startsWith('reassess/') && ref.current?.draft,
              )
            }
            sync={sync}
            invitation={route === 'welcome' ? invitation : undefined}
            returnTo={route === 'welcome' ? undefined : signInDestination(hash)}
          />
        )}
      </div>
    </header>
  )
}

function Archive({ records, saved }) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const filtered = records.filter(
    (row) =>
      (!status || row.status === status) &&
      [row.title, row.revision, stages[row.status], row.role].some((value) =>
        value?.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  )

  return (
    <>
      <div className="heading">
        <div>
          <h1>Review history</h1>
          <p>Reviews in {saved ? 'this workspace' : 'this browser profile'} are retained for 30 days.</p>
        </div>
        <a className="btn primary" href="#new">
          <Plus size={17} />
          New review
        </a>
      </div>
      {!!records.length && (
        <div className="archive-tools">
          <label className="field">
            Search reviews
            <input
              type="search"
              value={query}
              placeholder="Title, revision or reviewer role"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label className="field">
            Review status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              {Object.entries(stages).map(([key, value]) => (
                <option key={key} value={key}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <span className="fine" role="status">
            {filtered.length} of {records.length}
          </span>
        </div>
      )}
      <section className="panel archive">
        {!!records.length && !filtered.length && (
          <div className="pane stack">
            <h2>No matching reviews</h2>
            <Button
              variant="text"
              onClick={() => {
                setQuery('')
                setStatus('')
              }}
            >
              Clear filters
            </Button>
          </div>
        )}
        {!records.length && (
          <div className="pane stack">
            <h2>No reviews in this session</h2>
            <p>Add evidence to run your first review or use a peer invitation to join one.</p>
          </div>
        )}
        {filtered.map((row) => (
          <a href={'#review/' + row.id} className="archive-row" key={row.id}>
            <div>
              <strong>{row.title}</strong>
              <span className="meta mono">{row.revision}</span>
            </div>
            <div className="meta">
              {row.role === 'lead' ? 'Lead reviewer' : 'Peer reviewer'}
              <span>{localDate(row.updatedAt)}</span>
            </div>
            <Badge status={row.status} />
            <ChevronRight size={17} />
          </a>
        ))}
      </section>
    </>
  )
}

function Invitation({ id, token, onJoined, saved, restricted }) {
  const { busy, task, error } = useTask()
  return (
    <div className="center-card panel pane stack">
      <UserRoundCheck size={28} />
      <h1>Peer invitation</h1>
      <p>
        Join as the independent reviewer. You’ll see the release documents, AI observations and lead
        decisions.{' '}
        {restricted
          ? 'Use a different approved Google account from the lead.'
          : 'Use a different browser profile from the lead.'}
      </p>
      <p className="fine">
        {saved
          ? 'This one-use invitation binds access to your saved workspace.'
          : 'This one-use invitation binds access to this browser profile. Clearing cookies can end that access.'}
      </p>
      <Problem message={error} />
      <Button
        icon={ArrowRight}
        loading={busy === 'join'}
        onClick={() =>
          task('join', async () => {
            const { record } = await call('join', { id, token })
            onJoined(record)
          })
        }
      >
        Join review
      </Button>
    </div>
  )
}

function AccessGate({ session, sync, error, retry, hash, resume }) {
  return (
    <div className="center-card panel pane stack">
      <LockKeyhole size={28} />
      <h1>Sign in to SealByte</h1>
      <p>
        SealByte is in a private pilot. Sign in with an approved Google account, or request access below.
      </p>
      <Problem message={error} />
      <GoogleSignIn session={session} sync={sync} returnTo={signInDestination(hash)} resume={resume} />
      {error && (
        <Button variant="secondary" icon={RotateCw} onClick={retry}>
          Retry
        </Button>
      )}
      <RequestAccess />
      <p className="fine">
        You can verify a report, open a shared report link or view plans without signing in.
      </p>
    </div>
  )
}

function Screen({ hash, openRecord, entry, draftRef, session, setSession, sync, auth }) {
  const [route, id, token] = hash.split('/')
  const { task, busy, error } = useTask()
  // Create and join already ran in this session. Begin analysis without reloading history.
  const [loaded, setLoaded] = useState(entry ? { session } : null)
  const [authRetry, setAuthRetry] = useState(false)
  const load = () =>
    task('load', async () => {
      const session = await call('list', { history: ['history', 'onboarding'].includes(route) })
      setSession(session)
      setLoaded({ session })
      if (!auth.current && session.profile) setAuthRetry(false)
      if (auth.current) {
        const data = auth.current
        auth.current = null
        setAuthRetry(data.resumable !== false)
        if (data.problem) throw Error(data.problem)
        const finished = await call('authFinish', data)
        restartAt(finished.returnTo, sync)
        return
      }
      if (session.access?.required && !session.access.allowed && route !== 'report') return
      if (session.profile && route === 'new') await sync.load(draftRef)
      if (
        (route === 'report' || route === 'invite') &&
        (!id || !token || hash.split('/').length !== 3)
      ) {
        throw Error('This address is incomplete. Open the original private link from the lead reviewer.')
      }
      if (route === 'report') setLoaded({ session, edition: await call('shared', { id, token }) })
      else if (route === 'reassess') {
        const { record } = await call('get', { id })
        if (record.role !== 'lead' || record.status !== 'signed')
          throw Error('Only the lead can reassess a signed release.')
        setLoaded({ session, previous: record })
      } else setLoaded({ session })
    })
  useEffect(() => {
    document.getElementById('main').focus({ preventScroll: true })
    window.scrollTo(0, 0)
    if (!entry) load()
  }, [])
  if (busy || (!loaded && !error)) return <Loading />
  if (authRetry && error)
    return (
      <AccessGate session={loaded.session} sync={sync} error={error} retry={load} hash={hash} resume />
    )
  if (
    loaded?.session.access?.required &&
    !loaded.session.access.allowed &&
    !['verify', 'plans', 'welcome', 'report'].includes(route)
  )
    return (
      <AccessGate
        session={loaded.session}
        sync={sync}
        error={error}
        retry={load}
        hash={hash}
        resume={authRetry}
      />
    )
  if (error)
    return (
      <div className="center-card stack">
        <Problem message={error} />
        <Button variant="secondary" icon={RotateCw} onClick={load}>
          Retry
        </Button>
      </div>
    )
  switch (route) {
    case 'welcome':
      return (
        <Welcome
          token={hash.split('/').length === 2 ? id : undefined}
          session={loaded.session}
          sync={sync}
        />
      )
    case 'onboarding':
      return <Onboarding records={loaded.session.records} />
    case 'owner':
    case 'pilot':
      return loaded.session.access?.owner ? (
        route === 'owner' ? (
          <Owner />
        ) : (
          <Pilot />
        )
      ) : (
        <div className="center-card stack">
          <h1>Owner access required</h1>
          <p>Only workspace owners can manage accounts and view pilot aggregates.</p>
          <a href="#history">View your review history</a>
        </div>
      )
    case 'new':
    case 'reassess':
      if (loaded.session.access?.reviewer)
        return (
          <div className="center-card panel pane stack">
            <UserRoundCheck size={28} />
            <h1>You’re signed in as a peer reviewer</h1>
            <p>
              Your account can review and sign the releases you are invited to. To start your own
              reviews, ask a SealByte owner for a workspace.
            </p>
            <a className="btn secondary" href="#history">
              Your reviews
            </a>
          </div>
        )
      return (
        <Intake
          draftRef={draftRef}
          onDraftChange={route === 'new' && loaded.session.profile ? sync.change : undefined}
          session={loaded.session}
          previous={loaded.previous}
          onCreated={(record) => openRecord(record, record.status === 'queued')}
        />
      )
    case 'review':
      return <Review id={id} entry={entry} />
    case 'history':
      return <Archive records={loaded.session.records} saved={loaded.session.profile} />
    case 'invite':
      return (
        <Invitation
          saved={loaded.session.profile}
          restricted={loaded.session.access?.required}
          id={id}
          token={token}
          onJoined={(record) => openRecord(record, false)}
        />
      )
    case 'report':
      return <Report {...loaded.edition} />
    case 'verify':
      return <Verify />
    case 'plans':
      return <Plans />
    default:
      return (
        <div className="center-card stack">
          <h1>Page unavailable</h1>
          <a href="#history">View review history</a>
        </div>
      )
  }
}

function unsavedReview() {
  const fields = document.querySelectorAll('form[data-private-form] :is(input, textarea)')
  return Array.from(fields).some((field) => field.value !== field.defaultValue)
}

function App() {
  const [session, setSession] = useState(null)
  const [initialCallback] = useState(callback)
  const auth = useRef(initialCallback)
  const [notice, setNotice] = useState(null)
  const [sync] = useState(() => draftSync((text, failed = false) => setNotice({ text, failed })))
  const [page, setPage] = useState(() => ({ hash: currentHash() }))
  const active = useRef(page)
  const target = useRef(null)
  // The current tab can retain unfinished intake across hash navigation.
  // Do not put evidence or permission to share it in browser storage.
  const drafts = useRef(new Map())
  const isIntake = page.hash === 'new' || page.hash.startsWith('reassess/')
  if (isIntake && !drafts.current.has(page.hash)) drafts.current.set(page.hash, { current: null })
  useEffect(() => {
    const beforeUnload = (event) => {
      if (sync.departing || (!unsavedReview() && !document.querySelector('[data-sync-pending]'))) return
      event.preventDefault()
      event.returnValue = true
    }
    const update = () => {
      // Opening the original URL a second time is a fresh access request,
      // even if the previous sanitized page is still mounted in this tab.
      const privateLink = /^#(?:welcome|report|invite)\//.test(window.location.hash)
      const hash = currentHash()
      const previous = active.current
      if (previous.hash === hash && !privateLink) return
      if (
        previous.hash.startsWith('review/') &&
        unsavedReview() &&
        !window.confirm('Leave this review and discard unsaved changes?')
      ) {
        window.history.replaceState(null, '', '#' + previous.hash)
        return
      }
      const entry = target.current
      target.current = null
      active.current = {
        hash,
        navigation: (previous.navigation ?? 0) + 1,
        entry: hash === 'review/' + entry?.record.id ? entry : null,
      }
      setPage(active.current)
    }
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('hashchange', update)
    // Two different private links can share the same sanitized URL.
    window.addEventListener('popstate', update)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('hashchange', update)
      window.removeEventListener('popstate', update)
    }
  }, [])
  function openRecord(record, autoRun) {
    // Creation or joining may finish after the user opened a different screen,
    // even another intake form at the same address.
    if (active.current !== page) return
    target.current = { record, autoRun }
    // Neither the consumed invitation nor an already submitted form should be revisited.
    window.location.replace('#review/' + record.id)
  }
  return (
    <>
      <Header hash={page.hash} session={session} drafts={drafts} sync={sync} />
      <main className="wrap" id="main" tabIndex={-1}>
        {!(session?.access?.required && !session.access.allowed) &&
          !!notice?.text &&
          (page.hash === 'new' || notice.failed || notice.text === 'Saving draft…') && (
            <div
              className={'sync-status' + (notice.failed ? ' failed' : '')}
              role="status"
              data-sync-pending={notice.text === 'Saving draft…' || notice.failed || undefined}
            >
              {notice.text}
              {notice.failed && (
                <div className="account-actions">
                  <Button variant="secondary" onClick={() => sync.flush().catch(() => {})}>
                    Retry save
                  </Button>
                  <Button
                    variant="text"
                    onClick={() => {
                      if (
                        !window.confirm(
                          'Discard unsaved draft changes in this tab and load the saved copy?',
                        )
                      )
                        return
                      sync.departing = true
                      window.location.reload()
                    }}
                  >
                    Load saved copy
                  </Button>
                </div>
              )}
            </div>
          )}
        <Screen
          session={session}
          setSession={setSession}
          sync={sync}
          auth={auth}
          key={page.navigation ?? 0}
          {...page}
          draftRef={drafts.current.get(page.hash)}
          openRecord={openRecord}
        />
      </main>
    </>
  )
}

createRoot(document.getElementById('root')).render(<App />)
