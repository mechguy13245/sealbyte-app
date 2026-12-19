import {
  ArrowDown,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  FileSearch,
  ListChecks,
} from 'lucide-react'
import { Signal } from './kit.jsx'

// Keep the review route intact when navigating between the overview, findings and approval.
export function goToSection(id) {
  const target = document.getElementById(id)
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'start' })
}

export function modelMode(record) {
  if (record.reasoning) return 'External evidence review with critique'
  return record.allowExternal ? 'External excerpt selection' : 'Built-in evidence review'
}

function modelStatus(record) {
  const metrics = record.analysis.metrics
  if (record.allowExternal && metrics?.generated === false)
    return 'Built-in review complete · No excerpts sent'
  if (record.reasoning && metrics?.reviewed === 0) return 'Review complete · Built-in findings retained'
  return modelMode(record) + ' complete'
}

const groups = [
  ['attention', CircleAlert, 'Needs attention', 'No conflicting or inconclusive excerpts'],
  ['missing', FileSearch, 'Missing evidence', 'Every topic has a related excerpt'],
  ['supported', CircleCheck, 'Supported findings', 'No findings supported yet'],
]

// A cited failure or inconclusive entry needs checking, even though its verdict is a gap.
function groupFor(item) {
  if (item.kind === 'supported') return 'supported'
  return item.kind === 'conflict' || item.citations.length ? 'attention' : 'missing'
}

function nextStep(record, pending) {
  if (record.status === 'peer') {
    return record.role === 'lead'
      ? 'Check the invitation and wait for feedback or a signature.'
      : 'Check the lead’s decisions against the sources, then sign or request changes.'
  }
  if (record.role !== 'lead') return 'Wait for the lead to submit the revised draft.'
  if (!pending) {
    return Object.values(record.decisions).every((d) => d.verdict === 'exclude')
      ? 'Revisit the exclusions and include at least one finding before peer review.'
      : 'Check the included findings and send the draft for independent review.'
  }
  if (pending.kind === 'conflict')
    return 'Compare both accounts and confirm which applies to this revision.'
  if (pending.kind === 'gap') return pending.question
  return 'Verify the cited records before peer review. Evidence alone cannot establish release safety.'
}

// The lead's edited status and title replace the AI draft's everywhere they appear.
export function reviewed(item, decision) {
  if (decision?.verdict !== 'edit') return item
  return { ...item, kind: decision.kind || item.kind, title: decision.title || item.title }
}

function outcome(items, decisions) {
  if (!items.length) return 'No findings returned'
  const included = items.filter((item) => decisions[item.id]?.verdict !== 'exclude')
  const open = included.filter((item) => item.kind !== 'supported').length
  const supported = included.length - open
  if (open) return 'Not ready to sign · ' + open + (open === 1 ? ' open finding' : ' open findings')
  if (supported === items.length) return 'All ' + items.length + ' topics supported'
  return supported + ' of ' + items.length + ' topics supported'
}

export default function ReviewOverview({ record }) {
  const { metrics } = record.analysis
  const observations = record.analysis.observations.map((item) =>
    reviewed(item, record.decisions[item.id]),
  )
  const sections = groups.map(([id, Icon, label, empty]) => ({
    id,
    Icon,
    label,
    empty,
    items: observations.filter((item) => groupFor(item) === id),
  }))
  const supported = sections.find((section) => section.id === 'supported').items.length
  const ordered = sections.flatMap((section) => section.items)
  const pending = ordered.find((item) => !record.decisions[item.id])
  const allExcluded = ordered.every((item) => record.decisions[item.id]?.verdict === 'exclude')
  const target = pending || (allExcluded && ordered[0])
  return (
    <section
      id="overview"
      className="panel review-overview"
      tabIndex={-1}
      aria-labelledby="overview-title"
    >
      <div className="model summary">
        <Signal />
        <h2 className="chip-line" id="overview-title">
          Executive overview
        </h2>
        <p className="review-outcome">{outcome(ordered, record.decisions)}</p>
        <p className="review-mode">
          <Check size={15} /> {modelStatus(record)}
          {ordered.length > 0 && (
            <span className="review-tally">
              {' · '}
              {supported} of {ordered.length} topics supported
            </span>
          )}
        </p>
      </div>
      {ordered.length > 0 && (
        <>
          <div className="review-groups">
            {sections.map(({ id, Icon, label, items, empty }) => (
              <section className={'review-group ' + id} key={id}>
                <div className="review-group-title">
                  <Icon size={17} aria-hidden="true" />
                  <h3>{label}</h3>
                  <span className="mono">{items.length}</span>
                </div>
                <div className="review-jumps">
                  {items.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      aria-label={item.title}
                      onClick={() => goToSection('finding-' + item.id)}
                    >
                      <span>
                        {item.title}
                        {((id === 'attention' && item.kind === 'gap') ||
                          (item.id === 'limitations' && item.kind === 'supported')) &&
                          !['edit', 'resolve'].includes(record.decisions[item.id]?.verdict) && (
                            <span className="review-detail">{item.draft}</span>
                          )}
                      </span>
                      <ChevronRight size={14} />
                    </button>
                  ))}
                  {!items.length && <p className="fine">{empty}</p>}
                </div>
              </section>
            ))}
          </div>
          {!!metrics?.skipped && (
            <p className="review-warning">
              Some material was skipped. Check the original sources before sign-off.
            </p>
          )}
          <section className="review-next">
            <div>
              <h3>
                <ListChecks size={17} /> Next steps
              </h3>
              <p>{nextStep(record, pending)}</p>
            </div>
            <button
              type="button"
              className="btn secondary"
              onClick={() => goToSection(target ? 'finding-' + target.id : 'review-approval')}
            >
              {target ? target.category : 'Review status'} <ArrowDown size={15} />
            </button>
          </section>
        </>
      )}
    </section>
  )
}
