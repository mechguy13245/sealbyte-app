import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { analyze } from '../lib/engine.js'
import { embed, MODEL } from '../lib/model.js'
import { releaseChecks } from '../lib/release-checks.js'

// A fictional but realistic Solidity upgrade pack. The release commit is not
// the commit the auditor reviewed, the Safe is one confirmation short and one
// outside signer requested changes. Every sentence below must be handled with
// exact citations and without treating the release as approved.
const names = [
  'RELEASE_NOTES_v2.4.0.md',
  'northgate-fix-review-NGS-2026-118.md',
  'ci-test-summary-run-1873.txt',
  'safe-signer-approvals.csv',
  'deployment-plan-v2.4.0.json',
]
const original = Object.fromEntries(
  names.map((name) => [
    name,
    readFileSync(new URL('./fixtures/upgrade-pack/' + name, import.meta.url), 'utf8'),
  ]),
)
const release = '9b41f0e3c7a2d85e61f4b09a2c3d7e8f1a6b5c40'
function pack(edit = {}, options = {}) {
  return {
    title: 'Vaultline v2.4.0 upgrade',
    revision: options.revision ?? release,
    mode: options.mode ?? 'standard',
    documents: names.map((name) => ({
      name,
      text: edit[name] ? edit[name](original[name]) : original[name],
    })),
  }
}
const replace = (pairs) => (text) =>
  pairs.reduce((value, [from, to]) => {
    assert.ok(value.includes(from), 'fixture text changed: ' + from)
    return value.replace(from, to)
  }, text)

// The fully approved version of the same release.
const ready = {
  'northgate-fix-review-NGS-2026-118.md': replace([
    ['Fix review commit: 7d2e8b4c19f0a6d3e5b7c8a91d2f4e60b3a7c915', 'Fix review commit: ' + release],
    [
      'src/markets/IsolatedMarket.sol\nOut of scope: src/oracle/OracleAdapter.sol, deployment scripts',
      'src/markets/IsolatedMarket.sol, src/oracle/OracleAdapter.sol\nOut of scope: deployment scripts',
    ],
    ['| Acknowledged, not fixed |', '| Fixed, verified at 9b41f0e |'],
    [
      'All High findings are fixed at commit 7d2e8b4. M-02 remains open. The client stated that a mitigation will be added in a later commit. Northgate has not reviewed any commit after 7d2e8b4.',
      'All High and Medium findings are fixed and verified at the release commit 9b41f0e.',
    ],
  ]),
  'ci-test-summary-run-1873.txt': replace([
    ['411 tests passed, 0 failed, 1 skipped', '412 tests passed, 0 failed, 0 skipped'],
    [
      'Skipped:\n  [SKIP] testFork_BaseSequencerDowntime_RejectsStalePrice() (test/fork/OracleAdapterBase.t.sol): requires BASE_RPC_URL\n\n',
      '',
    ],
    ['Base: not run', 'Base fork at block 23,990,100: success'],
  ]),
  'safe-signer-approvals.csv': replace([
    ['signer,role', 'Release: v2.4.0\nsigner,role'],
    [
      'External signer,Safe,requested changes,2026-12-19,Asked for the Base simulation and M-02 status before signing',
      'External signer,Safe,confirmed,2026-12-20,',
    ],
    [
      'Lena Fischer,External signer,Safe,pending,,',
      'Lena Fischer,External signer,Safe,confirmed,2026-12-20,',
    ],
  ]),
  'RELEASE_NOTES_v2.4.0.md': replace([
    [
      '- M-02 from the Northgate fix review (stale oracle price on Base) is acknowledged. VLT-441 mitigates it.\n- Monitoring alerts for isolated markets are not configured yet. Owner: ops. Due 2026-12-21.',
      '- None.',
    ],
  ]),
}

async function review(input) {
  const result = await analyze(input, { embed, model: MODEL })
  for (const item of result.observations)
    for (const { source, quote } of item.citations) {
      assert.ok(quote.trim() && quote.length <= 350, item.id + ' citation length')
      assert.ok(input.documents[source].text.includes(quote), item.id + ' cites an exact excerpt')
    }
  return { ...result, byId: Object.fromEntries(result.observations.map((o) => [o.id, o])) }
}

test('an upgrade one confirmation short of its Safe threshold is never reported as approved', async () => {
  const { byId, summary, metrics } = await review(pack())
  const { approval } = byId
  assert.equal(approval.kind, 'gap')
  assert.equal(approval.title, 'Approval threshold not met')
  assert.match(approval.draft, /3 of 4 required confirmations/)
  assert.match(approval.draft, /Kenji Watanabe requested changes/)
  assert.match(approval.draft, /3 signers are pending/)
  assert.deepEqual(
    approval.citations.map((c) => c.quote),
    [
      'threshold,4 of 7 confirmations required,,,,',
      '0x4D02...b8e3 Kenji Watanabe,External signer,Safe,requested changes,2026-12-19,Asked for the Base simulation and M-02 status before signing',
    ],
  )
  assert.ok(metrics.structured >= 5)
  assert.match(summary, /supports 3 of 6 review topics/)
})

test('a release commit that differs from the reviewed commit is a scope conflict citing both commits', async () => {
  const { scope, revision } = (await review(pack())).byId
  assert.equal(scope.kind, 'conflict')
  assert.equal(scope.title, 'Reviewed commit differs from release')
  assert.deepEqual(
    scope.citations.map((c) => c.quote),
    ['Commit: ' + release, 'Fix review commit: 7d2e8b4c19f0a6d3e5b7c8a91d2f4e60b3a7c915'],
  )
  assert.match(scope.draft, /has not reviewed any later commit/)
  assert.match(scope.draft, /OracleAdapter/)
  assert.equal(revision.kind, 'supported')
  // Light mode has no scope topic, so release identity carries the conflict.
  const light = (await review(pack({}, { mode: 'light' }))).byId
  assert.equal(light.revision.kind, 'conflict')
  assert.equal(light.revision.title, 'Reviewed commit differs from release')
  // Selecting the tag instead of the commit reaches the same conclusion.
  const tagged = (await review(pack({}, { revision: 'v2.4.0' }))).byId
  assert.equal(tagged.scope.kind, 'conflict')
})

test('skipped checks and simulations that did not run keep validation open', async () => {
  const { validation } = (await review(pack())).byId
  assert.equal(validation.kind, 'gap')
  assert.equal(validation.title, 'Checks skipped or not run')
  assert.match(validation.draft, /411 passed, 0 failed and 1 skipped/)
  assert.match(validation.draft, /testFork_BaseSequencerDowntime_RejectsStalePrice/)
  assert.match(validation.draft, /Not run: Upgrade simulation \(Tenderly\) for Base/)
  assert.doesNotMatch(validation.draft, /does not name the selected revision/)
})

test('change lists, scope sections and open findings are read below another revision label', async () => {
  const { changes, limitations } = (await review(pack())).byId
  assert.equal(changes.kind, 'supported')
  assert.equal(changes.citations[0].quote, '## Changes since v2.3.2 (commit 4c1d9e7)')
  assert.match(changes.draft, /5 changes since v2\.3\.2/)
  assert.equal(limitations.kind, 'supported')
  assert.match(limitations.draft, /^M-02|M-02 \(Medium\)/)
  assert.match(limitations.draft, /not fixed/)
  assert.match(limitations.draft, /Monitoring alerts/)
  assert.doesNotMatch(limitations.draft, /Lena Fischer/)
  for (const item of Object.values((await review(pack())).byId))
    assert.ok(
      item.citations.every((c) => !/^\s*"\w+"\s*:\s*\[\s*$/.test(c.quote)),
      'no JSON fragments',
    )
})

test('the same release with every signature, check and fix in place is fully supported', async () => {
  const { byId, summary } = await review(pack(ready))
  for (const item of Object.values(byId)) assert.equal(item.kind, 'supported', item.id)
  assert.equal(byId.approval.title, 'Approval threshold met')
  assert.match(byId.approval.draft, /5 of 7 signers confirmed/)
  assert.match(byId.scope.draft, /covers the release commit 9b41f0e/)
  assert.equal(byId.validation.citations[1].quote, 'Commit: ' + release)
  assert.match(summary, /supports 6 of 6 review topics/)
})

test('failed tests and a rejecting signer stay gaps with the rejection named', async () => {
  const worse = {
    'ci-test-summary-run-1873.txt': replace([
      ['411 tests passed, 0 failed', '405 tests passed, 6 failed'],
    ]),
    'safe-signer-approvals.csv': replace([
      ['Risk Council,Safe,confirmed,2026-12-19,', 'Risk Council,Safe,rejected,2026-12-19,'],
    ]),
  }
  const { validation, approval } = (await review(pack(worse))).byId
  assert.equal(validation.kind, 'gap')
  assert.equal(validation.title, 'Failed checks reported')
  assert.equal(approval.kind, 'gap')
  assert.match(approval.draft, /Priya Nair rejected the release/)
  assert.match(approval.draft, /2 of 4 required confirmations/)
})

test('markdown signer tables and stated thresholds are counted', () => {
  const doc = (decisions) =>
    [
      'Safe owners for release v3.1.0. The Safe requires 2 of 3 confirmations.',
      '',
      '| Signer | Status |',
      '|---|---|',
      ...decisions.map(([name, status]) => `| ${name} | ${status} |`),
    ].join('\n')
  const check = (decisions) =>
    releaseChecks([{ name: 'safe.md', text: doc(decisions) }], 'v3.1.0').approval
  assert.equal(
    check([
      ['Ana', 'Signed'],
      ['Ben', 'Pending'],
      ['Cho', 'Signed'],
    ]).kind,
    'supported',
  )
  const short = check([
    ['Ana', 'Signed'],
    ['Ben', 'Pending'],
    ['Cho', 'Pending'],
  ])
  assert.equal(short.kind, 'gap')
  assert.match(short.draft, /1 of 2 required confirmations/)
  const objection = check([
    ['Ana', 'Signed'],
    ['Ben', 'Signed'],
    ['Cho', 'Changes requested'],
  ])
  assert.equal(objection.title, 'Approval threshold met with objections')
  // A collected count is evidence of the shortfall, never the rule itself.
  const collected = releaseChecks(
    [
      {
        name: 'plan.json',
        text: '{ "status": "pending Safe threshold (3 of 4 confirmations collected)" }',
      },
    ],
    'v3.1.0',
  ).approval
  assert.equal(collected.kind, 'gap')
  assert.match(collected.draft, /3 of 4 required confirmations/)
})

test('notes without structured release evidence keep their retrieval findings', async () => {
  const notes =
    'FICTIONAL TEST DATA\n\nProject: DemoShop\nRelease version: 1.0.0\n\nThis release adds a product search feature.\n\nTesting for version 1.0.0:\nAll 12 product search tests passed.\nThe existing checkout tests also passed.\n\nRelease approval for version 1.0.0:\nPending. The product owner has not approved this release yet.'
  const { metrics } = await review({
    title: 'DemoShop',
    revision: '1.0.0',
    mode: 'standard',
    documents: [{ name: 'notes', text: notes }],
  })
  assert.equal(metrics.structured, 0)
})

test('only distinct signers for the selected revision establish approval', async () => {
  const approval = async (second, revision = 'v3.1.0') => {
    const { byId } = await review({
      title: 'Release review',
      revision: 'v3.1.0',
      mode: 'light',
      documents: [
        { name: 'release.txt', text: 'Release: v3.1.0' },
        {
          name: 'votes.md',
          text: [
            revision && 'Safe owners for release ' + revision + '.',
            'Threshold: 2 of 3',
            '| Signer | Status |',
            '|---|---|',
            '| Ana | Signed |',
            second,
            '| Cho | Pending |',
          ].join('\n'),
        },
      ],
    })
    return byId.approval
  }
  for (const row of ['| Ana | Signed |', '| ANA | Signed |', '| Ana | Pending |', '|  | Signed |'])
    assert.notEqual((await approval(row)).kind, 'supported')
  for (const revision of ['v3.0.0', 'v3.1.0-rc1', ''])
    assert.notEqual((await approval('| Ben | Signed |', revision)).kind, 'supported')
  const result = await approval('| Ben | Signed |')
  assert.equal(result.kind, 'supported')
  assert.deepEqual(
    result.citations.map((c) => c.quote),
    ['Safe owners for release v3.1.0.', 'Threshold: 2 of 3', '| Ana | Signed |', '| Ben | Signed |'],
  )
})

test('CSV signer addresses survive display-name changes and old thresholds cannot authorize a release', () => {
  const check = (text) =>
    releaseChecks(
      [
        { name: 'votes.csv', text: 'Release: v3.1.0\n' + text },
        { name: 'old.txt', text: 'Release: v3.0.0\nThreshold: 1 of 3' },
      ],
      'v3.1.0',
    ).approval
  const rows = 'signer,address,status\nAna,0xaabbccdd,signed\nAnn,0xAABBCCDD,signed'
  assert.equal(check(rows + '\nthreshold,2 of 3,').kind, 'gap')
  assert.equal(check(rows).kind, 'gap')
})

test('a current heading cannot override an older revision in a signer row', () => {
  const result = (revision) =>
    releaseChecks(
      [
        {
          name: 'decisions.csv',
          text: [
            'Release: v3.1.0',
            'Threshold: 2 of 3',
            'signer,revision,status',
            'Ana,3.1.0,signed',
            'Ben,' + revision + ',signed',
          ].join('\n'),
        },
      ],
      'v3.1.0',
    ).approval
  assert.equal(result('3.0.0').kind, 'gap')
  assert.equal(result('').kind, 'gap')
  assert.equal(result('3.1.0').kind, 'supported')
})
