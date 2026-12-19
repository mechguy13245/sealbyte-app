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
