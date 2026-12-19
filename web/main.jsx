import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource/ibm-plex-mono/latin-400.css'
import {
  ArrowRight,
  ChevronRight,
  FileCheck2,
  History,
  LockKeyhole,
  Plus,
  RotateCw,
  UserRoundCheck,
} from 'lucide-react'
import { call } from './api.js'
import {
  Badge,
  Brand,
  Button,
  Loading,
  Problem,
  SessionInfo,
  dialogTrigger,
  localDate,
  useTask,
} from './kit.jsx'
import Intake from './Intake.jsx'
import Review from './Review.jsx'
import { Report, Verify } from './Report.jsx'
import './style.css'

function Header({ route }) {
  const [showInfo, setShowInfo] = useState(false)
  const current = route === 'review' ? 'history' : route === 'reassess' ? 'new' : route
  return (
    <header className="bar">
      <div className="wrap navbar">
        <Brand />
        <nav aria-label="Workspace">
          {[
            ['new', 'New review', Plus],
            ['history', 'Review history', History],
            ['verify', 'Verify report', FileCheck2],
          ].map(([id, label, Icon]) => (
            <a href={'#' + id} key={id} aria-current={current === id ? 'page' : undefined}>
              <Icon size={16} />
              {label}
            </a>
          ))}
        </nav>
        <button className="session-info" {...dialogTrigger(() => setShowInfo(true))}>
          <LockKeyhole size={14} />
          Private session
        </button>
        {showInfo && <SessionInfo close={() => setShowInfo(false)} />}
      </div>
    </header>
  )
}

function Archive({ records }) {
  return (
    <>
      <div className="heading">
        <div>
          <h1>Review history</h1>
          <p>Reviews accessible to this browser profile are retained for 30 days.</p>
        </div>
        <a className="btn primary" href="#new">
          <Plus size={17} />
          New review
        </a>
      </div>
      <section className="panel archive">
        {!records.length && (
          <div className="pane stack">
            <h2>No reviews in this session</h2>
            <p>Add evidence to run your first review or use a peer invitation to join one.</p>
          </div>
        )}
        {records.map((row) => (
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

function Invitation({ id, token, onJoined }) {
  const { busy, task, error } = useTask()
  return (
    <div className="center-card panel pane stack">
      <UserRoundCheck size={28} />
      <h1>Peer invitation</h1>
      <p>
        Join as the independent reviewer. You’ll see the release documents, AI observations and lead
        decisions. Use a different browser profile from the lead.
      </p>
      <p className="fine">
        This one-use invitation binds access to this browser profile. Clearing cookies can end that
        access.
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

function Screen({ hash, openRecord, entry }) {
  const [route, id, token] = hash.split('/')
  const { task, busy, error } = useTask()
  // Create and join already ran in this session. Begin analysis without reloading history.
  const [loaded, setLoaded] = useState(entry ? {} : null)
  const load = () =>
    task('load', async () => {
      const session = await call('list', { history: route === 'history' })
      if ((route === 'report' || route === 'invite') && (!id || !token)) {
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
  if (error)
    return (
      <div className="center-card stack">
        <Problem message={error} />
        <Button variant="secondary" icon={RotateCw} onClick={load}>
          Retry
        </Button>
      </div>
    )
  if (!loaded || busy) return <Loading />
  switch (route) {
    case 'new':
    case 'reassess':
      return (
        <Intake
          session={loaded.session}
          previous={loaded.previous}
          onCreated={(record) => openRecord(record, true)}
        />
      )
    case 'review':
      return <Review id={id} entry={entry} />
    case 'history':
      return <Archive records={loaded.session.records} />
    case 'invite':
      return <Invitation id={id} token={token} onJoined={(record) => openRecord(record, false)} />
    case 'report':
      return <Report {...loaded.edition} />
    case 'verify':
      return <Verify />
    default:
      return (
        <div className="center-card stack">
          <h1>Page unavailable</h1>
          <a href="#history">View review history</a>
        </div>
      )
  }
}

// Print headers and copied addresses must never include a bearer link.
// Keep the original route on this history entry so reload and Back revalidate it.
function currentHash() {
  const hash = window.location.hash.slice(1) || 'new'
  const [route, id, token] = hash.split('/')
  if (route !== 'report' && route !== 'invite') return hash
  if (id && token) {
    window.history.replaceState({ privateRoute: hash }, '', '#' + route)
    return hash
  }
  const saved = window.history.state?.privateRoute
  return saved?.startsWith(route + '/') ? saved : hash
}
function App() {
  const [page, setPage] = useState(() => ({ hash: currentHash() }))
  const target = useRef(null)
  useEffect(() => {
    const update = () => {
      const hash = currentHash()
      const entry = target.current
      target.current = null
      setPage((previous) =>
        previous.hash === hash
          ? previous
          : { hash, entry: hash === 'review/' + entry?.record.id ? entry : null },
      )
    }
    window.addEventListener('hashchange', update)
    // Two different private links can share the same sanitized URL.
    window.addEventListener('popstate', update)
    return () => {
      window.removeEventListener('hashchange', update)
      window.removeEventListener('popstate', update)
    }
  }, [])
  function openRecord(record, autoRun) {
    target.current = { record, autoRun }
    // Neither the consumed invitation nor an already submitted form should be revisited.
    window.location.replace('#review/' + record.id)
  }
  return (
    <>
      <Header route={page.hash.split('/')[0]} />
      <main className="wrap" id="main" tabIndex={-1}>
        <Screen key={page.hash} {...page} openRecord={openRecord} />
      </main>
    </>
  )
}

createRoot(document.getElementById('root')).render(<App />)
