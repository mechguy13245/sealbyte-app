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
