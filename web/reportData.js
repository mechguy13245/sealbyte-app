export const kindNames = { supported: 'Supported', gap: 'Evidence gap', conflict: 'Conflict' }

export const verificationSteps = [
  'Keep the original JSON. Use Verify report in SealByte to check it against the current signing key. Compare the verified text and SHA-256 with this copy.',
  'To check offline, first match signed.publicKey to a trusted SealByte public key obtained independently. An embedded key alone cannot establish the issuer.',
  'Encode only the report object as compact UTF-8 JSON. Sort object keys recursively by UTF-16 code unit, preserve array order and use JSON.stringify for keys and scalar values.',
  'Compare SHA-256 of those bytes with signed.hash in lowercase hex. Verify the Base64-decoded signed.signature with Ed25519 over the same bytes using the trusted key.',
]

export const sourcesNote = (data) =>
  data.complete
    ? 'Every submitted source is listed with its SHA-256 fingerprint, including sources no finding cites.'
    : data.documents.length
      ? 'Only documents cited in the signed findings are listed.'
      : 'The approved findings cite no document excerpts.'

export const approvalNote =
  'SealByte signs the original JSON report. Print and PDF copies are for reading. Reviewers supply their own names, so confirm their identities separately.'

const list = new Intl.ListFormat('en')

function limitations(findings) {
  const notes = []
  for (const kind of ['gap', 'conflict']) {
    const topics = findings.filter((item) => item.kind === kind)
    if (!topics.length) continue
    const references = list.format(
      topics.map((item) => item.category.toLowerCase() + ' (' + item.number + ')'),
    )
    notes.push(
      kind === 'gap'
        ? 'Review the evidence ' + (topics.length === 1 ? 'gap' : 'gaps') + ' in ' + references + '.'
        : 'The cited records disagree on ' + references + '.',
    )
  }
  const work = findings.find((item) => item.id === 'limitations' && item.kind === 'supported')
  if (work) notes.push('See finding ' + work.number + ' for the recorded status of open work.')
  if (!notes.length) notes.push('The approved findings show no evidence gaps or conflicts.')
  notes.push('This review cannot establish whether the supplied records are accurate or complete.')
  return notes.join(' ')
}

// Both renderers start from the signed edition. Never infer an inventory of
// uploads, a release decision or an excluded topic from the review mode.
export function reportData(report, signed) {
  const sources = new Map()
  const findings = report.items.map(({ id, category, kind, title, text, citations }, index) => {
    const number = String(index + 1).padStart(2, '0')
    for (const { name } of citations) {
      if (!sources.has(name)) sources.set(name, new Set())
      sources.get(name).add(number)
    }
    return { number, id, category, kind, title, text, citations }
  })
  const supported = findings
    .filter((item) => item.kind === 'supported')
    .map((item) => item.category.toLowerCase())
  const issued = new Date(report.issuedAt).toISOString().slice(0, -1).replace('T', ' ')
  return {
    hash: signed.hash,
    title: report.title,
    revision: report.revision,
    mode: report.mode === 'light' ? 'Light review' : 'Standard review',
    previous: report.previous?.revision,
    summary: report.summary,
    coverage: supported.length ? 'Supported findings cover ' + list.format(supported) + '.' : '',
    counts: Object.entries(kindNames).map(([kind, label]) => {
      const count = findings.filter((item) => item.kind === kind).length
      return { kind, count, label: kind === 'supported' || count === 1 ? label : label + 's' }
    }),
    // Newer editions list every submitted source with its fingerprint, cited or not.
    complete: Array.isArray(report.sources),
    documents: (Array.isArray(report.sources)
      ? report.sources.map(({ name, sha256 }) => [name, sources.get(name) ?? new Set(), sha256])
      : Array.from(sources, ([name, numbers]) => [name, numbers])
    ).map(([name, numbers, sha256]) => ({
      name,
      references: numbers.size
        ? (numbers.size === 1 ? 'Finding ' : 'Findings ') + [...numbers].join(', ')
        : 'Not cited',
      ...(sha256 ? { sha256 } : {}),
    })),
    findings,
    limitations: limitations(findings),
    approvals: [
      ['Lead reviewer', report.leadName],
      ['Peer reviewer', report.peerName],
      ['Issued (UTC)', issued],
    ],
    proofs: [
      ['Evidence digest', report.digest],
      ...(report.previous ? [['Previous evidence digest', report.previous.digest]] : []),
      ['Report SHA-256', signed.hash],
      ['Ed25519 signature', signed.signature],
      ['Public key (PEM)', signed.publicKey.trim()],
    ],
  }
}
