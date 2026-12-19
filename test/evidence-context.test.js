import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze } from '../lib/engine.js'
import { embed, MODEL } from '../lib/model.js'

const revision = '1.0.0'
const topics = ['revision', 'validation', 'approval', 'scope', 'changes', 'limitations']
const demo = [
  'FICTIONAL TEST DATA',
  '',
  'Project: DemoShop',
  'Release version: 1.0.0',
  '',
  'This release adds a product search feature.',
  '',
  'Testing for version 1.0.0:',
  'All 12 product search tests passed.',
  'The existing checkout tests also passed.',
  '',
  'Release approval for version 1.0.0:',
  'Pending. The product owner has not approved this release yet.',
].join('\n')

// Every case uses the real local MiniLM and its own supplied documents. No
// external editor or vectors from a fixture can substitute for model retrieval.
async function review(texts) {
  const documents = texts.map((text, index) => ({ name: `Evidence ${index + 1}`, text }))
  const result = await analyze(
    { title: 'DemoShop evidence regression', revision, mode: 'standard', documents },
    { embed, model: MODEL },
  )
  assert.equal(result.metrics.model, MODEL)
  assert.equal(result.metrics.generated, false)
  assert.deepEqual(
    result.observations.map(({ id }) => id),
    topics,
  )
  for (const observation of result.observations) {
    for (const { source, quote } of observation.citations) {
      assert.ok(Number.isInteger(source) && source >= 0 && source < documents.length)
      assert.ok(quote.length > 0 && quote.length <= 350, `${observation.id}: quote length`)
      assert.ok(quote.isWellFormed(), `${observation.id}: malformed citation`)
      assert.ok(documents[source].text.includes(quote), `${observation.id}: non-verbatim citation`)
    }
  }
  return Object.fromEntries(result.observations.map((observation) => [observation.id, observation]))
}

const language = ({ title, draft, question }) => [title, draft, question].join(' ')
const decisionLanguage = /\b(?:refus\w*|withheld|reject\w*|denied|declined|veto\w*|revoked|withdrawn)\b/i

function pendingApproval(approval) {
  assert.equal(approval.kind, 'gap', JSON.stringify(approval))
  assert.match(
    language(approval),
    /pending|awaiting|absent|missing|unconfirmed|not establish|not (?:yet )?approved|not been|unrecorded/i,
  )
  assert.doesNotMatch(language(approval), decisionLanguage)
}

function unboundValidation(validation) {
  assert.doesNotMatch(validation.draft, /\bfor (?:version |release )?1\.0\.0\b/)
  if (validation.kind === 'supported') {
    assert.match(validation.draft, /does not (?:name|identify)|unversioned|not (?:linked|bound)/i)
    assert.ok(validation.citations.every(({ quote }) => !quote.includes('1.0.0')))
  }
}

test('DemoShop keeps six topics and the versioned count of passing product-search tests', async () => {
  const result = await review([demo])
  assert.equal(result.revision.kind, 'supported')
  assert.equal(result.validation.kind, 'supported')
  assert.match(result.validation.draft, /\b12\b.{0,40}\b(?:tests|checks|passes)\b/i)
  assert.match(result.validation.draft, /1\.0\.0/)
  assert.doesNotMatch(result.validation.draft, /does not (?:name|identify).*revision/i)
  assert.ok(
    result.validation.citations.some(
      ({ source, quote }) =>
        source === 0 &&
        quote.includes('Testing for version 1.0.0:\nAll 12 product search tests passed.'),
    ),
    JSON.stringify(result.validation),
  )
})

test('DemoShop missing product-owner approval never becomes a refusal', async () => {
  const { approval } = await review([demo])
  pendingApproval(approval)
  assert.ok(approval.citations.some(({ quote }) => /not approved|Pending/i.test(quote)))
})

test('DemoShop Pending label alone does not document substantive open work', async () => {
  const { limitations } = await review([demo])
  assert.equal(limitations.kind, 'gap', JSON.stringify(limitations))
})

for (const text of [
  'The product owner has not approved release 1.0.0 yet.',
  'The product owner has not yet approved release 1.0.0.',
  'Release 1.0.0 has not been approved yet.',
  'Approval for release 1.0.0 is pending.',
  'Release 1.0.0 is awaiting approval from the product owner.',
  'No one approved release 1.0.0.',
  'No release approval has been recorded for 1.0.0.',
  'Release 1.0.0 was never approved.',
  "The product owner hasn't approved release 1.0.0.",
]) {
  test(`missing sign-off is not a refusal: ${text}`, async () => {
    pendingApproval((await review([text])).approval)
  })
}

for (const text of [
  'The product owner rejected release 1.0.0.',
  'The product owner refused approval for release 1.0.0.',
  'The product owner withheld approval for release 1.0.0.',
  'The product owner rejected release 1.0.0; an appeal is pending.',
  'The product owner rejected release 1.0.0; an appeal is awaiting review.',
]) {
  test(`an actual refusal remains explicit: ${text}`, async () => {
    const { approval } = await review([text])
    assert.equal(approval.kind, 'gap', JSON.stringify(approval))
    assert.match(language(approval), /refus\w*|withheld|reject\w*|denied|declined|veto\w*/i)
    assert.ok(approval.citations.some(({ quote }) => /rejected|refused|withheld/i.test(quote)))
  })
}

for (const text of [
  'Approval for release 1.0.0 was withdrawn by the product owner.',
  'The product owner revoked approval for release 1.0.0.',
]) {
  test(`withdrawn approval is neither pending nor supported: ${text}`, async () => {
    const { approval } = await review([text])
    assert.equal(approval.kind, 'gap', JSON.stringify(approval))
    assert.match(language(approval), /withdraw\w*|revok\w*|rescind\w*|retract\w*/i)
    assert.ok(approval.citations.some(({ quote }) => /withdrawn|revoked/i.test(quote)))
  })
}

test('a clear affirmative decision remains supported', async () => {
  const text = 'The product owner approved release 1.0.0 on 19 December 2026.'
  const { approval } = await review([text])
  assert.equal(approval.kind, 'supported')
  assert.deepEqual(approval.citations, [{ source: 0, quote: text }])
})

for (const text of [
  'Approval for release 1.0.0 was not withdrawn.',
  'The product owner has never revoked approval for release 1.0.0.',
  'The product owner will revoke approval for release 1.0.0.',
  'Approval for release 1.0.0 may get withdrawn tomorrow.',
  'The product owner revoked the travel request approval for release 1.0.0.',
]) {
  test(`a qualified or unrelated withdrawal is not a recorded release decision: ${text}`, async () => {
    const { approval } = await review([text])
    assert.equal(approval.kind, 'gap')
    assert.doesNotMatch(language(approval), /approval withdrawn|records withdrawal|withdrawn approval/i)
  })
}

for (const text of [
  'Approval for release 1.0.0 is scheduled to be withheld tomorrow.',
  'The product owner requested that approval for release 1.0.0 be withheld.',
]) {
  test(`a proposed refusal is not a completed decision: ${text}`, async () => {
    const { approval } = await review([text])
    assert.equal(approval.kind, 'gap')
    assert.doesNotMatch(language(approval), /approval withheld|records a decision|after this refusal/i)
  })
}

for (const pending of ['Integration tests are pending.', 'Integration tests might pass.']) {
  for (const separator of ['\n', ' ']) {
    test(`a test-section failure survives a separate uncertain outcome (${JSON.stringify(separator)}): ${pending}`, async () => {
      const { validation } = await review([
        'Testing for version 1.0.0:\nAll 12 regression tests failed.' +
          separator +
          pending +
          '\n\nSmoke tests for version 1.0.0 passed.',
      ])
      assert.equal(validation.kind, 'gap')
      assert.match(validation.draft, /unsuccessful|failed/i)
      assert.ok(
        validation.citations.some(({ quote }) => quote.includes('All 12 regression tests failed.')),
      )
    })
  }
}

test('a bare foreign semantic version cannot inherit the current test heading', async () => {
  const { validation } = await review([
    'Testing for version 1.0.0:\nAll 71 regression tests passed for 0.9.0.',
  ])
  assert.equal(validation.kind, 'gap')
  assert.doesNotMatch(validation.draft, /positive outcome|for 1\.0\.0/)
})

for (const text of ['0 product search tests passed.', 'Zero product search tests passed.']) {
  test(`qualified zero-pass counts never support validation: ${text}`, async () => {
    const { validation } = await review(['Testing for version 1.0.0:\n' + text])
    assert.equal(validation.kind, 'gap')
    assert.match(validation.title, /no passing checks/i)
    assert.doesNotMatch(validation.draft, /positive outcome/i)
  })
}

for (const [lineEnding, label] of [
  ['\n', 'LF'],
  ['\r\n', 'CRLF'],
]) {
  for (const heading of [
    'Testing for version 1.0.0:',
    'Regression tests for release 1.0.0:',
    '## Testing for version 1.0.0',
  ]) {
    test(`${label} test-heading context and pass counts survive in exact citations: ${heading}`, async () => {
      const text = [heading, 'All 12 regression tests passed.'].join(lineEnding)
      const { validation } = await review([text])
      assert.equal(validation.kind, 'supported', JSON.stringify(validation))
      assert.match(validation.draft, /1\.0\.0/)
      assert.match(validation.draft, /12 (?:regression )?(?:tests|checks)/i)
      assert.doesNotMatch(validation.draft, /does not (?:name|identify).*revision/i)
      assert.deepEqual(validation.citations, [{ source: 0, quote: text }])
    })
  }

  test(`${label} a blank line preserves a test section's original contiguous span`, async () => {
    const text = ['Testing for version 1.0.0:', '', 'All 12 regression tests passed.'].join(lineEnding)
    const { validation } = await review([text])
    assert.equal(validation.kind, 'supported')
    assert.match(validation.draft, /1\.0\.0/)
    assert.deepEqual(validation.citations, [{ source: 0, quote: text }])
  })

  test(`${label} a new release section does not reuse an earlier test outcome`, async () => {
    const text = [
      'Testing for version 0.9.0:',
      'All 71 regression tests passed.',
      '',
      'Release version: 1.0.0',
      'Testing for version 1.0.0:',
      'Regression tests are awaiting execution.',
    ].join(lineEnding)
    const { validation } = await review([text])
    assert.equal(validation.kind, 'gap', JSON.stringify(validation))
    assert.doesNotMatch(validation.draft, /71|positive outcome/)
  })

  test(`${label} an explicit foreign test version overrides a current section heading`, async () => {
    const text = [
      'Testing for version 1.0.0:',
      'All 71 regression tests passed for version 0.9.0.',
    ].join(lineEnding)
    const { validation } = await review([text])
    assert.equal(validation.kind, 'gap', JSON.stringify(validation))
  })

  test(`${label} a later old-version section cannot replace the current test results`, async () => {
    const current = ['Testing for version 1.0.0:', 'All 12 regression tests passed.'].join(lineEnding)
    const archive = ['Testing for version 0.9.0:', 'All 71 regression tests passed.'].join(lineEnding)
    const { validation } = await review([current + lineEnding + lineEnding + archive])
    assert.equal(validation.kind, 'supported')
    assert.match(validation.draft, /1\.0\.0/)
    assert.match(validation.draft, /12 (?:regression )?(?:tests|checks)/i)
    assert.doesNotMatch(validation.draft, /71/)
    assert.deepEqual(validation.citations, [{ source: 0, quote: current }])
  })
}

for (const heading of ['Archived results:', '## Archive', 'Release approval:']) {
  test(`test context stops at an intervening section: ${heading}`, async () => {
    const text = ['Testing for version 1.0.0:', heading, 'All 7 regression tests passed.'].join('\n')
    unboundValidation((await review([text])).validation)
  })
}

test('a test heading in another document cannot supply a result with its revision', async () => {
  const { validation } = await review(['Testing for version 1.0.0:', 'All 7 regression tests passed.'])
  unboundValidation(validation)
  if (validation.kind === 'supported')
    assert.deepEqual(validation.citations, [{ source: 1, quote: 'All 7 regression tests passed.' }])
})

test('a current heading cannot relabel explicitly old tests from another document', async () => {
  const { validation } = await review([
    'Testing for version 1.0.0:',
    'Testing for version 0.9.0:\nAll 71 regression tests passed.',
  ])
  assert.equal(validation.kind, 'gap', JSON.stringify(validation))
})

test('a distant test heading cannot be spliced into a fabricated short citation', async () => {
  const text = [
    'Testing for version 1.0.0:',
    'The test environment uses synthetic catalog entries and isolated checkout accounts. '.repeat(6),
    'All 12 regression tests passed.',
  ].join('\r\n')
  const { validation } = await review([text])
  assert.equal(validation.kind, 'supported')
  assert.ok(validation.citations.some(({ quote }) => quote.includes('All 12 regression tests passed.')))
  if (/\bfor (?:version |release )?1\.0\.0\b/.test(validation.draft))
    assert.ok(validation.citations.some(({ quote }) => quote.includes('1.0.0')))
})

for (const label of ['Pending.', 'Unknown.', 'TBD.', 'None.']) {
  test(`a bare ${label} label does not establish open-work details`, async () => {
    const { limitations } = await review([`Release version: 1.0.0\n${label}`])
    assert.equal(limitations.kind, 'gap', JSON.stringify(limitations))
  })
}

for (const text of [
  'Open work: Pending.',
  'Limitations: Unknown.',
  'Open questions: TBD.',
  '- Pending.',
  'Open work: **Pending.**',
  '* **Pending**.',
  '1. Pending.',
]) {
  test(`a labelled placeholder is not substantive open work: ${text}`, async () => {
    const { limitations } = await review([`Release version: 1.0.0\n${text}`])
    assert.equal(limitations.kind, 'gap', JSON.stringify(limitations))
  })
}

for (const text of [
  'The checkout documentation update remains open until 20 December.',
  'The migration checklist is pending review by Avery.',
  'Pending work: Avery must update the rollback checklist before release 1.0.0.',
]) {
  test(`substantive pending work remains supported: ${text}`, async () => {
    const { limitations } = await review([text])
    assert.equal(limitations.kind, 'supported', JSON.stringify(limitations))
    assert.deepEqual(limitations.citations, [{ source: 0, quote: text }])
    assert.doesNotMatch(limitations.draft, /no outstanding work/i)
  })
}

for (const text of [
  'No open items remain for release 1.0.0.',
  'No outstanding work remains for release 1.0.0.',
  'Nothing remains open for release 1.0.0.',
]) {
  test(`explicit absence of open work remains supported: ${text}`, async () => {
    const { limitations } = await review([text])
    assert.equal(limitations.kind, 'supported', JSON.stringify(limitations))
    assert.match(limitations.draft, /no outstanding work|no open|nothing remains/i)
    assert.deepEqual(limitations.citations, [{ source: 0, quote: text }])
  })
}
