// Bearer routes live only in the current history entry. Never use their full
// value as a visible address, navigation label, analytics value or return link.
export function privateRoute(hash) {
  const parts = hash.split('/')
  return parts[0] === 'welcome'
    ? parts.length === 2 && !!parts[1]
    : ['report', 'invite'].includes(parts[0]) && parts.length === 3 && !!parts[1] && !!parts[2]
}

export function currentHash() {
  const hash = window.location.hash.slice(1) || 'new'
  const route = hash.split('/')[0]
  if (!['welcome', 'report', 'invite'].includes(route)) return hash
  // Scrub malformed links as well; validation must never leave a token visible.
  if (hash.includes('/')) {
    window.history.replaceState({ privateRoute: hash }, '', '#' + route)
    return hash
  }
  const saved = window.history.state?.privateRoute
  return typeof saved === 'string' && saved.startsWith(route + '/') ? saved : hash
}

// This is a defensive display boundary; the server validates and binds the
// actual destination to the OAuth challenge and returns it after sign-in.
export function destination(value, fallback = 'history') {
  if (typeof value !== 'string') return fallback
  if (['new', 'history', 'onboarding'].includes(value)) return value
  const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
  return new RegExp(
    '^(?:review/' + uuid + '|(?:invite|report)/' + uuid + '/[A-Za-z0-9_-]{43})$',
    'i',
  ).test(value)
    ? value
    : fallback
}

export function restartAt(value, sync) {
  const hash = destination(value)
  sync.departing = true
  document.getElementById('root').hidden = true
  window.history.replaceState(
    privateRoute(hash) ? { privateRoute: hash } : null,
    '',
    '/#' + (privateRoute(hash) ? hash.split('/')[0] : hash),
  )
  window.location.reload()
}

export function signInDestination(hash) {
  // Keep the established default sign-in landing page, while preserving an
  // explicitly requested review, peer invitation or shared report.
  return hash === 'new' ? undefined : destination(hash, undefined)
}

export function destinationLabel(value) {
  return (
    {
      onboarding: 'Getting started',
      new: 'New review',
      history: 'Review history',
      review: 'Existing review',
      invite: 'Peer invitation',
      report: 'Shared report',
    }[value?.split('/')[0]] || 'Getting started'
  )
}
