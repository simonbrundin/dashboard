import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DoraDeployment } from '#shared/types/dora'
import {
  buildIncidents,
  computeApplicationMetrics,
  differenceSeconds,
  extractPrNumberFromMessage,
  isImageUpdateMessage,
  isRevertMessage,
  markRevertedDeployments,
  median,
  parseFluxHistory,
  parseSourceCommitFromCommitMessage,
  parseSourceCommitFromPatch,
  parseSourceCommitFromPullBody,
  rateChangeFailureRate,
  rateDeploymentFrequency,
  rateLeadTime,
  rateMttr,
  selectDoraApplications
} from '../server/utils/dora.ts'

test('rateDeploymentFrequency följer DORA-gränserna', () => {
  assert.equal(rateDeploymentFrequency(2), 'Elite')
  assert.equal(rateDeploymentFrequency(2.5), 'Elite')
  assert.equal(rateDeploymentFrequency(1 / 7), 'High')
  assert.equal(rateDeploymentFrequency(0.5), 'High')
  assert.equal(rateDeploymentFrequency(1 / 30), 'Medium')
  assert.equal(rateDeploymentFrequency(0.1), 'Medium')
  assert.equal(rateDeploymentFrequency(0.03), 'Low')
  assert.equal(rateDeploymentFrequency(0), 'Low')
})

test('rateLeadTime följer DORA-gränserna', () => {
  assert.equal(rateLeadTime(0), 'Elite')
  assert.equal(rateLeadTime(3599), 'Elite')
  assert.equal(rateLeadTime(3600), 'High')
  assert.equal(rateLeadTime(7 * 86400 - 1), 'High')
  assert.equal(rateLeadTime(7 * 86400), 'Medium')
  assert.equal(rateLeadTime(30 * 86400 - 1), 'Medium')
  assert.equal(rateLeadTime(30 * 86400), 'Low')
})

test('rateChangeFailureRate följer DORA-gränserna', () => {
  assert.equal(rateChangeFailureRate(0), 'Elite')
  assert.equal(rateChangeFailureRate(5), 'Elite')
  assert.equal(rateChangeFailureRate(5.1), 'High')
  assert.equal(rateChangeFailureRate(10), 'High')
  assert.equal(rateChangeFailureRate(10.1), 'Medium')
  assert.equal(rateChangeFailureRate(15), 'Medium')
  assert.equal(rateChangeFailureRate(15.1), 'Low')
})

test('rateMttr följer DORA-gränserna', () => {
  assert.equal(rateMttr(0), 'Elite')
  assert.equal(rateMttr(3599), 'Elite')
  assert.equal(rateMttr(3600), 'High')
  assert.equal(rateMttr(86400 - 1), 'High')
  assert.equal(rateMttr(86400), 'Medium')
  assert.equal(rateMttr(7 * 86400), 'Medium')
  assert.equal(rateMttr(7 * 86400 + 1), 'Low')
})

test('median hanterar udda, jämna och tomma listor', () => {
  assert.equal(median([]), null)
  assert.equal(median([5]), 5)
  assert.equal(median([1, 3, 2]), 2)
  assert.equal(median([10, 2, 8, 4]), 6)
})

test('differenceSeconds klampas till noll vid negativ skillnad', () => {
  assert.equal(differenceSeconds('2026-12-07T10:00:00Z', '2026-12-07T10:01:00Z'), 60)
  assert.equal(differenceSeconds('2026-12-07T10:01:00Z', '2026-12-07T10:00:00Z'), 0)
  assert.equal(differenceSeconds(undefined, '2026-12-07T10:00:00Z'), null)
})

test('parseSourceCommitFromPullBody hittar Build, tagg och sha-format', () => {
  assert.equal(
    parseSourceCommitFromPullBody(
      'Automated image update from commit workflow\n- Image: `ghcr.io/simonbrundin/dashboard:c8df12557052001cb0401c20a8bfe99e4fce95fc`'
    ),
    'c8df12557052001cb0401c20a8bfe99e4fce95fc'
  )
  assert.equal(
    parseSourceCommitFromPullBody(
      'Automated image update from commit workflow\n- Image: `ghcr.io/simonbrundin/plan@sha256:8b8b...`\n- Build: `5708321a4f9c8d3598f68e7613f255f32502f61e`'
    ),
    '5708321a4f9c8d3598f68e7613f255f32502f61e'
  )
  assert.equal(
    parseSourceCommitFromPullBody('Registry: ghcr.io/simonbrundin\n- API: `rust-api:sha-8a023d7`'),
    '8a023d7'
  )
  assert.equal(
    parseSourceCommitFromPullBody('Automated image update from commit workflow\n- Image: `ghcr.io/simonbrundin/foodflow@sha256:2c40ca542010554aa7e81eb5b8ba0266b657b32ebbd7dfd70d55e95d290d8c0d`'),
    null
  )
})

test('parseSourceCommitFromCommitMessage hittar source-sha i bot-meddelanden', () => {
  assert.equal(
    parseSourceCommitFromCommitMessage(
      'chore: update production images to 2b4b7f1e89569f72e4e7c3a3ecbffcca7863d7bb'
    ),
    '2b4b7f1e89569f72e4e7c3a3ecbffcca7863d7bb'
  )
  assert.equal(
    parseSourceCommitFromCommitMessage('chore: uppdatera Rust-imagerna\n\n- API: `rust-api:sha-8a023d7`'),
    '8a023d7'
  )
  assert.equal(parseSourceCommitFromCommitMessage('fix(db): hoja databasvolymen 1Gi -> 2Gi'), null)
})

test('parseSourceCommitFromPatch plockar image/newTag/build-sha ur diffen', () => {
  assert.equal(
    parseSourceCommitFromPatch([
      {
        patch:
          '@@ -8,7 +8,7 @@\n-          image: ghcr.io/simonbrundin/dashboard:721a510\n+          image: ghcr.io/simonbrundin/dashboard:c8df12557052001cb0401c20a8bfe99e4fce95fc'
      }
    ]),
    'c8df12557052001cb0401c20a8bfe99e4fce95fc'
  )
  assert.equal(
    parseSourceCommitFromPatch([
      {
        patch:
          '@@ -9,15 +9,15 @@\n           image: >-\n-            ghcr.io/simonbrundin/plan@sha256:33b795\n+            ghcr.io/simonbrundin/plan@sha256:8b8b33\n-              value: "997eacdb"\n+              value: "5708321a4f9c8d3598f68e7613f255f32502f61e"'
      }
    ]),
    '5708321a4f9c8d3598f68e7613f255f32502f61e'
  )
  assert.equal(
    parseSourceCommitFromPatch([
      {
        patch:
          '@@ -18,13 +18,13 @@\n-  newTag: a61dc95ced88caff3120c077237a5287fd9af4ca\n+  newTag: 2b4b7f1e89569f72e4e7c3a3ecbffcca7863d7bb'
      }
    ]),
    '2b4b7f1e89569f72e4e7c3a3ecbffcca7863d7bb'
  )
  assert.equal(
    parseSourceCommitFromPatch([
      {
        patch:
          '@@ -9,7 +9,7 @@\n-          image: ghcr.io/simonbrundin/foodflow@sha256:52ec\n+          image: ghcr.io/simonbrundin/foodflow@sha256:2c40ca542010554aa7e81eb5b8ba0266b657b32ebbd7dfd70d55e95d290d8c0d'
      }
    ]),
    null
  )
})

test('bot-image- och revert-meddelanden känns igen', () => {
  assert.equal(isImageUpdateMessage('chore: update dashboard-app image [skip ci] (#66)'), true)
  assert.equal(isImageUpdateMessage('Merge pull request #13\n\nchore: update foodflow images'), true)
  assert.equal(isImageUpdateMessage('chore: uppdatera Rust-imagerna (#328)'), true)
  assert.equal(isImageUpdateMessage('fix(db): hoja databasvolymen'), false)
  assert.equal(isRevertMessage('Revert "chore: update dashboard-app image"'), true)
  assert.equal(isRevertMessage('rollback: bad image'), true)
  assert.equal(isRevertMessage('feat: ny sida'), false)
})

test('extractPrNumberFromMessage hittar squash- och merge-PR:er', () => {
  assert.equal(extractPrNumberFromMessage('chore: update plan-app image (#325)'), 325)
  assert.equal(extractPrNumberFromMessage('Merge pull request #13 from bot/branch'), 13)
  assert.equal(extractPrNumberFromMessage('fix: without pr'), null)
})

test('parseFluxHistory tolkar revision, tid och status', () => {
  const entries = parseFluxHistory([
    {
      firstReconciled: '2026-12-07T17:51:13Z',
      lastReconciled: '2026-12-07T18:11:01Z',
      lastReconciledStatus: 'ReconciliationSucceeded',
      metadata: { revision: 'main@sha1:b463dc4b' }
    },
    {
      firstReconciled: '2026-12-07T15:16:55Z',
      lastReconciled: '2026-12-07T15:21:30Z',
      lastReconciledStatus: 'HealthCheckFailed',
      metadata: { revision: 'refs/heads/main@sha1:488b913e' }
    }
  ])

  assert.equal(entries[0]?.commit, 'b463dc4b')
  assert.equal(entries[0]?.branch, 'main')
  assert.equal(entries[0]?.succeeded, true)
  assert.equal(entries[1]?.branch, 'main')
  assert.equal(entries[1]?.status, 'HealthCheckFailed')
  assert.equal(entries[1]?.succeeded, false)
})

test('selectDoraApplications filtrerar bort rot, plattform och preview', () => {
  const apps = selectDoraApplications(
    [
      {
        metadata: { name: 'dashboard', namespace: 'flux-system' },
        spec: { sourceRef: { kind: 'GitRepository', name: 'dashboard' }, path: 'environments/production' },
        status: {
          lastAppliedRevision: 'main@sha1:abc123',
          conditions: [{ type: 'Ready', status: 'True' }],
          history: []
        }
      },
      {
        metadata: { name: 'flux-system', namespace: 'flux-system' },
        spec: { sourceRef: { kind: 'GitRepository', name: 'flux-system' }, path: 'infrastructure-flux' },
        status: { conditions: [{ type: 'Ready', status: 'True' }] }
      },
      {
        metadata: { name: 'plan-preview', namespace: 'flux-system' },
        spec: { sourceRef: { kind: 'GitRepository', name: 'plan-previews' }, path: 'environments/pr' },
        status: { conditions: [{ type: 'Ready', status: 'True' }] }
      }
    ],
    [
      { metadata: { name: 'dashboard' }, spec: { url: 'ssh://git@github.com/simonbrundin/dashboard' } },
      { metadata: { name: 'flux-system' }, spec: { url: 'ssh://git@github.com/simonbrundin/infrastructure' } },
      { metadata: { name: 'plan-previews' }, spec: { url: 'https://github.com/simonbrundin/plan', ref: { branch: 'previews' } } }
    ]
  )

  assert.equal(apps.length, 1)
  assert.equal(apps[0]?.name, 'dashboard')
  assert.equal(apps[0]?.repo, 'simonbrundin/dashboard')
  assert.equal(apps[0]?.path, 'environments/production')
  assert.equal(apps[0]?.ready, true)
})

function deployment(overrides: Partial<DoraDeployment>): DoraDeployment {
  return {
    app: 'dashboard',
    repo: 'simonbrundin/dashboard',
    commit: 'deploy',
    sourceCommit: 'source',
    message: 'feat: change',
    deployedAt: '2026-12-07T10:00:00Z',
    firstCommitAt: '2026-12-07T09:00:00Z',
    leadTimeSeconds: 3600,
    prNumber: 1,
    prTitle: 'change',
    prUrl: 'https://github.com/example/pull/1',
    author: 'simon',
    htmlUrl: 'https://github.com/example/commit/deploy',
    failed: false,
    ...overrides
  }
}

test('markRevertedDeployments markerar föregående deployment som misslyckad', () => {
  const result = markRevertedDeployments([
    deployment({ commit: 'good', deployedAt: '2026-12-07T10:00:00Z' }),
    deployment({ commit: 'revert', message: 'Revert "bad"', deployedAt: '2026-12-07T11:00:00Z' })
  ])

  assert.equal(result[0]?.failed, true)
  assert.equal(result[1]?.failed, false)
})

test('buildIncidents parar misslyckad deployment med nästa lyckade', () => {
  const incidents = buildIncidents([
    deployment({ commit: 'a', deployedAt: '2026-12-07T10:00:00Z', failed: true }),
    deployment({ commit: 'b', deployedAt: '2026-12-07T10:30:00Z', failed: false }),
    deployment({ commit: 'c', deployedAt: '2026-12-07T12:00:00Z', failed: true })
  ])

  assert.equal(incidents.length, 2)
  assert.equal(incidents[0]?.ongoing, false)
  assert.equal(incidents[0]?.durationSeconds, 1800)
  assert.equal(incidents[1]?.ongoing, true)
  assert.equal(incidents[1]?.durationSeconds, null)
})

test('buildIncidents markerar inte en återhämtad app som ongoing', () => {
  const incidents = buildIncidents(
    [deployment({ commit: 'a', deployedAt: '2026-12-07T10:00:00Z', failed: true })],
    { appReady: true }
  )

  assert.equal(incidents[0]?.ongoing, false)
  assert.equal(incidents[0]?.recoveredAt, null)
  assert.equal(incidents[0]?.durationSeconds, null)
})

test('computeApplicationMetrics räknar alla fyra DORA-mått', () => {
  const deployments = [
    deployment({ commit: 'a', leadTimeSeconds: 1800, failed: false }),
    deployment({ commit: 'b', leadTimeSeconds: 5400, failed: true }),
    deployment({ commit: 'c', leadTimeSeconds: null, failed: false })
  ]
  const incidents = buildIncidents([
    deployment({ commit: 'b', deployedAt: '2026-12-07T10:00:00Z', failed: true }),
    deployment({ commit: 'c', deployedAt: '2026-12-07T10:15:00Z', failed: false })
  ])
  const metrics = computeApplicationMetrics(deployments, incidents, 30)

  assert.equal(metrics.deploymentFrequency.deployments, 3)
  assert.equal(metrics.deploymentFrequency.perDay, 3 / 30)
  assert.equal(metrics.deploymentFrequency.performance, 'Medium')
  assert.equal(metrics.leadTime.medianSeconds, 3600)
  assert.equal(metrics.leadTime.samples, 2)
  assert.equal(metrics.leadTime.performance, 'High')
  assert.equal(metrics.changeFailureRate.failed, 1)
  assert.ok(
    Math.abs((metrics.changeFailureRate.ratePercent ?? 0) - 100 / 3) < 1e-9
  )
  assert.equal(metrics.changeFailureRate.performance, 'Low')
  assert.equal(metrics.mttr.medianSeconds, 900)
  assert.equal(metrics.mttr.resolved, 1)
  assert.equal(metrics.mttr.performance, 'Elite')
})

test('computeApplicationMetrics ger null-betyg när inget finns att mäta', () => {
  const metrics = computeApplicationMetrics([], [], 30)

  assert.equal(metrics.deploymentFrequency.deployments, 0)
  assert.equal(metrics.deploymentFrequency.performance, null)
  assert.equal(metrics.leadTime.medianSeconds, null)
  assert.equal(metrics.changeFailureRate.ratePercent, null)
  assert.equal(metrics.mttr.medianSeconds, null)
})
