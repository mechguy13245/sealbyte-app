import { call } from './api.js'

// The server schema may re-order fields. Reopening the same draft in a
// second tab must be a read, never a write that invalidates the first tab.
function fingerprint(draft) {
  return JSON.stringify(draft, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  )
}

// One serial queue per tab. A changed version in a different tab must not be
// overwritten by a late response, including a clear after a successful submit.
export function draftSync(notify) {
  let loaded = false,
    version = null,
    previous,
    latest,
    timer,
    failed
  let chain = Promise.resolve()
  function flush() {
    clearTimeout(timer)
    const run = async () => {
      if (latest === undefined) return
      const draft = latest
      latest = undefined
      try {
        if (failed) {
          const remote = await call('getDraft')
          // A lost response may have left the requested state on the server.
          if (fingerprint(remote.draft) === fingerprint(draft)) {
            version = remote.version
            failed = null
            if (latest === undefined) notify(draft ? 'Draft saved' : '')
            return
          }
          if (remote.version !== version)
            throw Error('This draft changed in another tab. Reload to see the latest copy.')
        }
        const result = await call('saveDraft', { draft, version })
        version = result.version
        failed = null
        if (latest === undefined) notify(draft ? 'Draft saved' : '')
      } catch (error) {
        failed = error
        if (latest === undefined) {
          latest = draft
          notify('Draft not synced. ' + error.message, true)
        }
        throw error
      }
    }
    const next = chain.then(run, run)
    chain = next.catch(() => {})
    return next
  }
  return {
    async load(ref) {
      if (loaded) return
      const result = await call('getDraft')
      if (loaded) return
      loaded = true
      version = result.version
      previous = fingerprint(result.draft)
      if (result.draft) {
        ref.current = { draft: result.draft }
        notify('Saved draft restored')
      }
    },
    change(draft) {
      const json = fingerprint(draft)
      if (previous === json && !failed) return
      previous = json
      latest = draft
      notify('Saving draft…')
      clearTimeout(timer)
      timer = setTimeout(() => flush().catch(() => {}), draft ? 650 : 0)
    },
    flush,
  }
}
