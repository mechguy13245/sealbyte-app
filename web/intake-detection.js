import { evidenceLimits } from '../lib/limits.js'
// These hints organize the draft only. Keep the submitted evidence byte-for-byte intact.
const kinds = [
  ['Sign-off', /\b(?:votes?|sign[- ]?off|approved|approval|rejected|declined|vetoed)\b/i],
  ['Audit scope', /\b(?:audit(?:ed)?|in scope|out of scope|review scope)\b/i],
  [
    'Test results',
    /\b(?:test(?:s|ing|suite)?|regression|validation|checks|unexpected failures|expected passes|QA|CI|result\s+(?:pass|fail))\b/i,
  ],
  ['Release manifest', /\b(?:manifest|build id|artifact digest|revision|commit)\b/i],
  ['Release tag', /^(?:release )?tag\b/i],
  [
    'Change log',
    /\b(?:change ?log|additions summary|changes since|changes in|were added|was changed|is changed)\b/i,
  ],
  [
    'Release notes',
    /\b(?:release|what['’]s (?:new )?in|now (?:supports|allows|offers)|new features|major update|yanked)\b/i,
  ],
]

export const documentTypes = [...kinds.map(([label]) => label), 'Other']

// Keep the full identifier, including prerelease and build suffixes. A number in
// a paragraph, date, file path or dependency range is not a release identifier.
const versions =
  /(?<![\w./+-])(?:v?\d+(?:\.\d+){1,3}|(?:r|rc|build)-\d+|v\d+)(?:-[\w-]+(?:\.[\w-]+)*)?(?:\+[\w-]+(?:\.[\w-]+)*)?(?![\w/+-]|\.\w)/gi
const commits =
  /\b(?:commit|revision|sha(?:-?1)?)\s*[:=#]?\s*[`"']?([a-f\d]{7,64})\b|\b([a-f\d]{7,64})\s+commit\b/gi
const titleKey = /^(?:project(?: name)?|product|repository|repo|review title|title)$/i
const revisionKey = /^(?:release|version|revision|commit|sha|tag|build(?: id)?)$/i
const simpleId = /^(?=.*\d)(?:\d+:)?[\w][\w.+/-]{2,99}$/
const heading = /^(?:what['’]s (?:new )?in|results for|version|release|tag|revision|build)\s*[:=]?\s*$/i

function projectBefore(prefix) {
  const name = prefix
    .replace(/^.*\b(?:release of|changes in|release|announcing):?\s+/i, '')
    .replace(/(?:\s+(?:release|version|build|tag|revision)|\s*\(incubating\))$/i, '')
    .trim()
  if (
    name.length < 2 ||
    name.length > 100 ||
    !/^[\p{L}@][\p{L}\d_./@+-]*(?: [\p{L}\d_./+-]+){0,4}$/u.test(name)
  )
    return
  if (
    /\b(?:for|from|to|in|on|or|of|with|against|previous|next|upcoming|future|since|supports?|requires?|is|was|before|after|release|version|build|manifest|tests?|tested|section|results|approved|failed|passed|revision|tag)\b/i.test(
      name,
    )
  )
    return
  return name
}

function unique(entries) {
  const seen = new Set()
  return entries.filter(({ value }) => {
    if (seen.has(value)) return false
    seen.add(value)
    return true
  })
}

export function inspectSource({ text, name }) {
  // A paste is editable even over the limit. Don't scan an arbitrarily large
  // clipboard or infer an identifier from a truncated record.
  if (text.length > evidenceLimits.perDocument)
    return { titles: [], revisions: [], type: { value: 'Other' } }
  const raw = text.split(/\r\n?|\n/)
  const lines = raw.map((line) => line.trim().replace(/^(?:#+\s*|(?:\[[\w -]+\]\s*)+)/, ''))
  const first = lines.findIndex(Boolean)
  const titles = [],
    headings = [],
    mentions = [],
    projects = []
  const hint = (value, index) => ({ value, name, line: index + 1 })
  function field(key, value, index) {
    if (titleKey.test(key) && value.length >= 2 && value.length <= 100) titles.push(hint(value, index))
    if (
      revisionKey.test(key) &&
      value.length <= 100 &&
      (simpleId.test(value) || /^[a-f]{7,64}$/i.test(value))
    )
      headings.push(hint(value, index))
  }

  // Read common structured records without interpreting nested dependency versions.
  const header = lines[first]?.split(',').map((key) => key.trim().replace(/^"|"$/g, ''))
  const csv = header?.length > 1 && header.some((key) => revisionKey.test(key))
  const json = lines[first]?.startsWith('{')
  if (json) {
    try {
      const data = JSON.parse(text)
      for (const [key, value] of Object.entries(data)) {
        if (
          typeof value !== 'string' ||
          (!titleKey.test(key) && !revisionKey.test(key) && key !== 'name')
        )
          continue
        const index = lines.findIndex((line) => line.includes(JSON.stringify(key)))
        if (index >= 0) field(key === 'name' && data.version ? 'project' : key, value.trim(), index)
      }
    } catch {
      // An incomplete paste can still be edited.
    }
  }

  lines.forEach((line, index) => {
    if (
      json ||
      !line ||
      /^(?:previous|next)$/i.test(lines[index - 1]) ||
      /^(?:previous|next|upcoming|future|consider using|upgrade to)\b/i.test(line)
    )
      return
    if (csv && index > first) {
      const cells = line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, ''))
      if (cells.length === header.length) cells.forEach((value, i) => field(header[i], value, index))
      return
    }
    // A dated release tag can include the project prefix without a space.
    const dated = line.match(/^(([a-z]{2,24})\d+(?:\.\d+){1,3})\s+\(released\b/i)
    if (dated) {
      projects.push(hint(dated[2], index))
      headings.push(hint(dated[1], index))
      return
    }
    const row = line.split('\t')
    if (row.length === 2 && revisionKey.test(row[0])) {
      field(row[0], row[1].trim(), index)
      return
    }
    if (/^triggers$/i.test(row[0]) && row[1]) {
      const [project, revision] = row[1].split('/')
      if (headings.some((item) => item.value === revision)) field('project', project, index)
    }
    const label = line.match(/^\*{0,2}([\w ]{2,20})\s*[:=]\s*\*{0,2}\s*[`"']?([^`"',;]{1,100})/i)
    if (label) field(label[1].trim(), label[2].trim().replace(/\.$/, ''), index)
    if (/^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(line)) headings.push(hint(line, index))
    const repo = line.match(/\b([\w.-]+\/[\w.-]+)\s+repository\b/i)
    if (repo) titles.push(hint(repo[1], index))
    for (const [, left, right] of line.matchAll(commits)) headings.push(hint(left || right, index))

    for (const match of line.matchAll(versions)) {
      const value = match[0]
      if (value.length < 3 || value.length > 100) continue
      const before = line.slice(Math.max(0, match.index - 140), match.index).trim()
      const after = line.slice(match.index + value.length)
      const project = match.index <= 140 && !/\. |\bor$|\bvs\.?$/i.test(before) && projectBefore(before)
      const headline =
        !before ||
        heading.test(before) ||
        (project &&
          (index === first ||
            /^(?:$|\s+(?:release|now|is a major update)\b)/i.test(after) ||
            /\b(?:release of|changes in)\b/i.test(before)))
      if (
        headline ||
        (headings.at(-1)?.line === index + 1 && /(?:,| (?:and|or|vs\.?))$/i.test(before))
      ) {
        headings.push(hint(value, index))
        if (project) projects.push(hint(project, index))
      } else if (
        /\b(?:release|build|version|tag|revision|for|on|approved|against|or|vs\.?)\s*[:=]?$/i.test(
          before,
        ) ||
        (/^[vr]/i.test(value) &&
          !/\b(?:from|since|before|after|supports?|requires?|dependency|next|previous)$/i.test(before))
      ) {
        mentions.push(hint(value, index))
      }
    }
  })

  const revisions = unique(headings.length ? headings : mentions)
  if (!titles.length) {
    titles.push(...projects)
    if (!titles.length) {
      const index = lines.findIndex(
        (line) =>
          /^[\w.+-]+ now (?:supports|offers|allows)\b/.test(line) ||
          /^=== [\w.+-]+ Summary ===$/.test(line),
      )
      if (index >= 0) titles.push(hint(lines[index].replace(/^=== /, '').split(' ')[0], index))
    }
  }
  let type = { value: 'Other' }
  for (let i = 0; i < lines.length; i++) {
    const kind = kinds.find(([, pattern]) => pattern.test(raw[i]))
    if (kind) {
      type = hint(kind[0], i)
      break
    }
  }
  if (type.value === 'Other' && revisions.length) {
    type = hint(
      text.trim() === revisions[0].value ? 'Release tag' : 'Release notes',
      revisions[0].line - 1,
    )
  }
  return { titles: unique(titles), revisions, type }
}

export function detectRelease(documents) {
  const sources = documents.map(inspectSource)
  const titles = unique(sources.flatMap((source) => source.titles))
  const revisions = unique(sources.flatMap((source) => source.revisions))
  if (!titles.length && revisions.length === 1) {
    const revision = revisions[0]
    const label = sources.some((source) => source.type.value === 'Test results')
      ? 'Test results'
      : 'Release'
    const value = label + ' ' + revision.value
    if (value.length <= 100) titles.push({ ...revision, value, fallback: true })
  }
  return { titles, revisions, types: sources.map((source) => source.type) }
}
