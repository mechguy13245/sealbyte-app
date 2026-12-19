import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze } from '../lib/engine.js'
import { externalEditor } from '../lib/gateway.js'
import { embed, MODEL } from '../lib/model.js'

// Verbatim public material from sealbyte-public-releases-2026-12-19/records.
// Responses below simulate the gateway protocol. They are not model evaluations.
// https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-5.html
const event = 'TypeScript 5.5 now intentionally issues an event to clear these out.'
const stale =
  'While this sounds like a technical detail, it means that when all errors issued in a tsconfig.json are fixed, TypeScript doesn’t issue a new fresh empty set of errors, and users are left with stale errors unless they reload their editor.'
// https://www.php.net/releases/8.3/en.php
const heading = 'PHP 8.3 is a major update of the PHP language.'
const list =
  'It contains many new features, such as explicit typing of class constants, deep-cloning of readonly properties and additions to the randomness functionality.'
const php =
  heading +
  '\n' +
  list +
  ' As always it also includes performance improvements, bug fixes, and general cleanup.'
// https://pandas.pydata.org/docs/whatsnew/v2.2.0.html
const upcoming =
  'These are the changes in pandas 2.2.0. See Release notes for a full changelog including other versions of pandas.\n\nUpcoming changes in pandas 3.0\n\npandas 3.0 will bring two bigger changes to the default behavior of pandas.'
// https://go.dev/doc/go1.22
const loop =
  'In Go 1.22, each iteration of the loop creates new variables, to avoid accidental sharing bugs.'
// https://gcc.gnu.org/pipermail/gcc-testresults/2025-May/846379.html
const report = 'Results for 15.1.0 (GCC) testsuite on x86_64-pc-linux-gnu'
const gcc =
  '=== gcc Summary ===\n\n# of expected passes\t\t639528\n# of unexpected failures\t311\n# of unexpected successes\t69\n# of expected failures\t\t4675\n# of unsupported tests\t\t12717'
const acats = '=== acats Summary ===\n# of expected passes\t\t2328\n# of unexpected failures\t0'
// https://lists.apache.org/thread/5nf1wnnxwsl85w1t9201fj6z8pk19043
const vote = 'With  6 +1 votes (4 binding) the release is approved'
// https://lists.apache.org/thread/2tdfftjmb2g01jnyfokn0ts9cckbp9n5
const cancelled =
  'The PPMC vote on this release candidate was cancelled, so this Incubator PMC vote is cancelled.'

// Reuse the same local vectors when varying only the simulated gateway reply.
const batches = new Map()
const runtime = {
  model: MODEL,
  embed(texts) {
    const key = JSON.stringify(texts)
    if (!batches.has(key)) batches.set(key, embed(texts))
    return batches.get(key)
  },
}
function input(revision, texts, mode = 'standard') {
  return {
    title: 'Private review title',
    revision,
    mode,
    documents: texts.map((text, i) => ({ name: 'Private record ' + i, text })),
  }
}
const opted = { allowExternal: true, reasoning: true }
const change = (out) => out.observations.find(({ id }) => id === 'changes')
const index = (passages, quote) => {
  const i = passages.findIndex((p) => p.quote === quote)
  assert.notEqual(i, -1, quote)
  return i
}
function finding(id, citations, challenge, options = {}) {
  return {
    id,
    citations,
    challenge,
    assessment: 'direct',
    focus: '',
    comparison: '',
    link: 'single',
    ...options,
  }
}
async function review(job, respond, overrides) {
  let calls = 0
  const result = await analyze(
    { ...job, ...opted },
    {
      ...runtime,
      ...overrides,
      generate: async ({ system, prompt, reasoning }) => {
        calls++
        assert.equal(reasoning, true)
        assert.match(system, /Critique/)
        assert.doesNotMatch(prompt, /Private review title|Private record/)
        const { passages, topics } = JSON.parse(prompt)
        assert.ok(passages.length > 0 && passages.length <= 18)
        assert.equal(new Set(passages.map((p) => p.quote)).size, passages.length)
        for (const { source, quote } of passages)
          assert.ok(quote.length <= 350 && job.documents[source].text.includes(quote))
        return { reviews: respond(passages, topics) }
      },
    },
  )
  assert.equal(calls, 1)
  assert.equal(result.metrics.generated, true)
  return result
}

test('offline capability retrieval cites the behavior or feature list and excludes future plans', async () => {
  for (const [revision, text, quote] of [
    ['5.5', stale + '\n\n' + event, event],
    ['8.3', php, list],
  ]) {
    const item = change(await analyze(input(revision, [text]), runtime))
    assert.equal(item.kind, 'supported')
    assert.deepEqual(item.citations, [{ source: 0, quote }])
  }
  assert.equal(change(await analyze(input('2.2.0', [upcoming]), runtime)).kind, 'gap')
})

test('semantic review requires both opt-ins and skips an empty candidate set', async () => {
  const noCall = { ...runtime, generate: () => assert.fail('consent or material is missing') }
  const job = input('8.3', [php])
  await assert.rejects(analyze({ ...job, reasoning: true }, noCall), { status: 400 })
  assert.equal((await analyze(job, noCall)).metrics.generated, false)
  const none = await analyze({ ...input('1.22', ['Table of Contents'], 'light'), ...opted }, noCall)
  assert.equal(none.metrics.generated, false)
  assert.equal(none.metrics.excerpts, 0)
})

test('one metered Mastra call connects the feature list to its preceding version statement', async () => {
  const calls = []
  const config = { gateway: 'Mastra', gatewayKey: 'test', generator: 'test-model', projectId: 'local' }
  const meter = {
    reserve: async () => {
      calls.push('reserve')
      return 'day'
    },
    complete: async () => {
      calls.push('complete')
    },
  }
  const send = async (url, options) => {
    calls.push('send')
    const body = JSON.parse(options.body)
    const schema = body.response_format.json_schema
    assert.equal(schema.name, 'sealbyte_review')
    assert.equal(schema.strict, true)
    assert.equal(schema.schema.properties.reviews.items.additionalProperties, false)
    assert.equal(options.redirect, 'error')
    assert.ok(body.max_tokens <= 2400)
    const prompt = body.messages[1].content
    assert.doesNotMatch(prompt, /Private|Table of Contents/)
    const { passages } = JSON.parse(prompt)
    const main = index(passages, list)
    const previous = index(passages, heading)
    assert.equal(passages[main].heading, previous)
    const reviews = [
      finding('revision', [previous], 'artifact', { focus: 'PHP 8.3' }),
      finding('changes', [main, previous], 'impact', {
        link: 'version',
        focus: 'class constants',
        comparison: 'PHP 8.3',
      }),
    ]
    return Response.json(
      { choices: [{ message: { content: JSON.stringify({ reviews }) } }] },
      { headers: { 'x-gateway-project': config.projectId } },
    )
  }
  const generate = externalEditor(config, { meter, send })
  const result = await analyze(
    { ...input('8.3', [php, 'Table of Contents']), ...opted },
    { ...runtime, generate },
  )
  assert.deepEqual(calls, ['reserve', 'send', 'complete'])
  assert.equal(result.metrics.reviewed, 2)
  assert.equal(result.metrics.rejected, 0)
  const item = change(result)
  assert.deepEqual(
    item.citations,
    [list, heading].map((quote) => ({ source: 0, quote })),
  )
  assert.match(item.rationale, /class constants.*earlier in the same source.*PHP 8.3/)
  assert.match(item.caveat, /existing users/)
  assert.match(item.question, /compatibility/)
  const legacy = externalEditor({ ...config, gateway: 'Vercel' }, { send, meter })
  await assert.rejects(legacy({ reasoning: true }), /Mastra/)
  assert.equal(calls.length, 3)
})

test('a model can identify a missed versioned change, but cannot credit a heading as a change', async () => {
  const job = input('1.22', [loop])
  assert.equal(change(await analyze(job, runtime)).kind, 'gap')
  const result = await review(job, (p) => [
    finding('changes', [index(p, loop)], 'baseline', { focus: 'the loop' }),
  ])
  assert.equal(change(result).kind, 'supported')
  assert.deepEqual(change(result).citations, [{ source: 0, quote: loop }])
  assert.match(result.summary, /supports 2 of 6/)
  const future = await review(input('2.2.0', [upcoming]), (p, topics) => [
    finding('changes', topics.find((t) => t.id === 'changes').cited, 'baseline'),
  ])
  assert.equal(change(future).kind, 'gap')
  assert.equal(future.metrics.reviewed, 0)
})

test('the critic can flag unbound sign-off and identify an earlier condition affecting a change', async () => {
  const job = input('53.4.0', [vote], 'light')
  assert.equal((await analyze(job, runtime)).observations[2].kind, 'supported')
  const result = await review(job, (p) => [
    finding('approval', [index(p, vote)], 'revision', { assessment: 'insufficient', focus: 'votes' }),
  ])
  assert.equal(result.observations[2].kind, 'gap')
  assert.match(result.observations[2].caveat, /revision/)
  const contextual = await review(input('5.5', [stale + '\n\n' + event]), (p) => [
    finding('changes', [index(p, event), index(p, stale)], 'baseline', {
      link: 'qualifies',
      focus: 'an event',
      comparison: 'stale errors',
    }),
  ])
  assert.deepEqual(
    change(contextual).citations.map((c) => c.quote),
    [event, stale],
  )
  assert.match(change(contextual).rationale, /an event.*context.*stale errors/)
})

test('different suites are compared across sources without turning 311 failures into a pass or conflict', async () => {
  const job = input('15.1.0', [report, gcc, acats], 'light')
  const result = await review(job, (p) => [
    finding('validation', [index(p, gcc), index(p, acats)], 'coverage', {
      assessment: 'adverse',
      link: 'different_tests',
      focus: 'gcc',
      comparison: 'acats',
    }),
  ])
  const item = result.observations[1]
  assert.equal(item.kind, 'gap')
  assert.match(item.draft, /311 unexpected failures/)
  assert.deepEqual(item.citations, [
    { source: 1, quote: gcc },
    { source: 2, quote: acats },
  ])
  assert.match(item.rationale, /different runs or suites/)
  for (const attack of [
    (p) => finding('validation', [index(p, acats)], 'coverage'),
    (p) => finding('validation', [index(p, gcc)], 'revision', { assessment: 'insufficient' }),
    (p) =>
      finding('validation', [index(p, gcc), index(p, acats)], 'reconcile', {
        assessment: 'conflict',
        link: 'disagreement',
      }),
  ]) {
    const blocked = await review(job, (p) => [attack(p)])
    assert.equal(blocked.metrics.reviewed, 0)
    assert.match(blocked.observations[1].draft, /311 unexpected failures/)
  }
})

test('the model cannot upgrade a cancelled vote or hide either citation of a local conflict', async () => {
  const result = await review(input('0.4.0', [cancelled], 'light'), (p) => [
    finding('approval', [index(p, cancelled)], 'authority'),
  ])
  assert.equal(result.observations[2].title, 'Release vote cancelled')
  assert.equal(result.metrics.reviewed, 0)
  // Force a local conflict for a guard test using two unrelated, unversioned
  // public excerpts. This is not an assertion that the real votes conflict.
  const guarded = await review(
    input('0.4.0', [cancelled, vote], 'light'),
    (p, topics) => {
      const approval = topics.find((t) => t.id === 'approval')
      assert.equal(approval.local, 'conflict')
      assert.equal(approval.cited.length, 2)
      return [finding('approval', [index(p, vote)], 'authority')]
    },
    { embed: async (texts) => texts.map(() => [1]) },
  )
  assert.equal(guarded.observations[2].kind, 'conflict')
  assert.equal(guarded.observations[2].citations.length, 2)
})

test('invalid, repeated, cross-topic or unsupported evidence is discarded per review', async () => {
  const job = input('8.3', [heading, list])
  const expected = change(await analyze(job, runtime))
  for (const invalid of [
    () => ({ citations: [-1] }),
    () => ({ citations: [0.5] }),
    () => ({ citations: [999] }),
    (a) => ({ citations: [a, a], link: 'complement' }),
    (a, b) => ({ citations: [a, b], link: 'version' }),
    () => ({ focus: 'constants'.slice(0, -1) }),
    () => ({ focus: event }),
    () => ({ comparison: heading }),
    () => ({ draft: vote }),
    () => ({ challenge: 'authority' }),
  ]) {
    const result = await review(job, (p) => {
      const a = index(p, list)
      const b = index(p, heading)
      return [finding('changes', [a], 'baseline', invalid(a, b)), finding('revision', [b], 'artifact')]
    })
    assert.deepEqual(change(result), expected)
    assert.equal(result.metrics.reviewed, 1)
    assert.equal(result.metrics.rejected, 1)
  }
})

test('a broken structured response fails the run without a second request', async () => {
  let calls = 0
  await assert.rejects(
    analyze(
      { ...input('8.3', [php]), ...opted },
      {
        ...runtime,
        generate: () => {
          calls++
          return { edits: [] }
        },
      },
    ),
    /semantic review response/,
  )
  assert.equal(calls, 1)
})
