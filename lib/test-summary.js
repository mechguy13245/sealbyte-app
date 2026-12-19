const heading = /^[ \t]*=== ([a-zA-Z][\w.+-]*) Summary ===[ \t]*$/
const counter =
  /^# of (expected passes|unexpected failures|unexpected successes|expected failures|unresolved testcases|untested testcases|unsupported tests)[ \t]+(0|[1-9]\d*)[ \t]*$/

export function testSummary(quote) {
  if (typeof quote !== 'string' || quote.length > 350) return null
  const [header, ...lines] = quote.split(/\r?\n/)
  const suite = heading.exec(header)?.[1]
  if (!suite) return null

  // DejaGNU may leave a blank line after the heading, never between counters.
  if (lines[0] === '') lines.shift()
  if (lines.at(-1) === '') lines.pop()
  const counts = new Map()
  for (const line of lines) {
    const match = counter.exec(line)
    if (!match) return null
    const [, label, digits] = match
    const count = Number(digits)
    if (!Number.isSafeInteger(count) || counts.has(label)) return null
    counts.set(label, count)
  }

  const passes = counts.get('expected passes')
  const unexpectedFailures = counts.get('unexpected failures')
  if (passes === undefined || unexpectedFailures === undefined) return null
  return { suite, passes, unexpectedFailures }
}

// A package test export identifies the version under test separately from the
// packages that triggered the run. A free-standing Result field is ambiguous.
const packageFields = {
  Version: /^[\w.+:~-]+$/,
  Triggers: /^[\w.+-]+\/[\w.+:~-]+(?: [\w.+-]+\/[\w.+:~-]+)*$/,
  Env: /^[\w.,= +:~-]*$/,
  Date: /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?: UTC|Z)?$/,
  Duration: /^(?:\d+h[ \u00a0])?(?:\d+m[ \u00a0])?\d+s$/,
  Requester: /^[\w.@+-]*$/,
  Result: /^(?:pass|fail|tmpfail)$/,
}
const packageColumns = Object.keys(packageFields)

export function packageTest(block) {
  // The tabular export uses the same fields in order, including empty cells.
  // Validate every column before treating a trailing status as a test result.
  if (!block.includes('\n')) {
    const cells = block.split('\t')
    if (cells.length !== packageColumns.length || !/\d/.test(cells[0])) return null
    block = packageColumns.map((key, i) => key + '\t' + cells[i].trim()).join('\n')
  }
  const fields = new Map()
  for (const line of block.split(/\r?\n/)) {
    const [key, value, extra] = line.split('\t')
    if (
      !Object.hasOwn(packageFields, key) ||
      fields.has(key) ||
      extra !== undefined ||
      value === undefined ||
      !packageFields[key].test(value)
    )
      return null
    fields.set(key, value)
  }
  if (!['Version', 'Triggers', 'Date', 'Duration', 'Result'].every((key) => fields.has(key))) return null
  return { version: fields.get('Version'), result: fields.get('Result') }
}

// openQA puts the build between the image and the scenario. Keep an update
// identifier intact and never use the job number or badge counts as a build.
const jobHeader =
  /^Results for #[1-9]\d* [\w.:+-]+-Build(?:((?:[A-Za-z]+\.?)?\d+(?:\.\d+)*)|Update-([A-Z][A-Z0-9]*-\d{4}-[a-f\d]+))-[\w.+-]+@[\w.-]+$/
const duration = /^(?:\d+h )?(?:\d+m )?\d+s$/

// A workflow must show test activity. A job count establishes neither the
// subject nor the outcome by itself.
function testWorkflow(lines) {
  const [file, event, ...jobs] = lines
  if (!/^[\w.-]+\.ya?ml$/.test(file) || event !== 'on: push' || jobs.length % 2) return false
  const tests = /^(?:run[-_.])?tests?\.ya?ml$/i.test(file)
  let tested = false
  for (let i = 0; i < jobs.length; i += 2) {
    const name = jobs[i]
    const value = jobs[i + 1]
    if (/^Matrix: [\w.-]+$/.test(name) && /^[1-9]\d* jobs? completed$/.test(value)) {
      if (tests) tested = true
    } else if (/^[\w.() -]+$/.test(name) && duration.test(value)) {
      if (tests || /^Tests?(?: suite)?(?: \([\w. -]+\))?$/i.test(name)) tested = true
    } else return false
  }
  return tested
}

export function ciExport(block) {
  const lines = block.split(/\r?\n/).map((line) => line.trim())
  const job = jobHeader.exec(lines[0])
  if (job && lines[0].split('-Build').length === 2) {
    const version = job[1] ?? job[2]
    if (lines.length === 1) return { version }
    if (lines[1] !== 'Badge' || !/^\d+(?: +\d+)*$/.test(lines[2])) return null
    if (lines.length === 3) return { version }
    if (lines.length !== 4) return null
    if (lines[3] === 'Result: passed') return { version, result: 'pass' }
    if (lines[3] === 'Result: failed') return { version, result: 'fail' }
    return null
  }

  // GitHub Actions may export a push, status and job list separately. Parse
  // only whole excerpts. Branches, release titles and job names are not SHAs.
  let version, status
  if (lines[0] === 'pushed') {
    lines.shift()
    version = lines.shift()
    if (!/^[a-f\d]{7,40}$/i.test(version)) return null
    if (lines.length && lines[0] !== 'Status' && /^[\w./-]+$/.test(lines[0])) lines.shift()
  }
  if (lines[0] === 'Status') {
    lines.shift()
    const value = lines.shift()
    if (value !== 'Success' && value !== 'Failure') return null
    status = value === 'Success' ? 'pass' : 'fail'
    if (lines[0] === 'Total duration') {
      lines.shift()
      if (!duration.test(lines.shift())) return null
      if (lines[0] === 'Artifacts') {
        lines.shift()
        if (!/^\d+$/.test(lines.shift())) return null
      }
    } else if (!version) return null
  }
  const workflow = testWorkflow(lines)
  if (!workflow && (lines.length || (!version && !status))) return null
  return { actions: true, version, status, workflow, result: workflow ? status : undefined }
}

// Only join a single, unambiguous push export. Never attribute a standalone
// success to a different document, or copy the push SHA onto a status row.
export function linkWorkflow(passages, sourceCount) {
  if (passages.length !== sourceCount || !passages.every((p) => p.run?.actions)) return
  const pushes = passages.filter((p) => p.run.version)
  const statuses = passages.filter((p) => p.run.status)
  const workflows = passages.filter((p) => p.run.workflow)
  if (pushes.length !== 1 || statuses.length !== 1 || workflows.length !== 1) return
  const [push] = pushes,
    [status] = statuses,
    [workflow] = workflows
  if (!push.onTarget || status === workflow || (status !== push && status.run.status !== 'fail')) return
  status.run.result = status.run.status
  status.run.context = workflow
}
