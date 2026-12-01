import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  extractCommitFromImage,
  isSameRepo,
  isWorkloadHealthy,
  parseInventoryId,
  parsePreviewNamespace,
  parseRepoFromGitUrl,
  parseRevision,
  pickEnvironmentHostname,
  resolveAppResources,
  sortByLastCommit
} from '../server/utils/delivery.ts'

test('parseRevision plockar branch och sha ur en flux-revision', () => {
  assert.deepEqual(parseRevision('main@sha1:41183e3af4a5bddf8443bc8e6bb9286708e9d81a'), {
    branch: 'main',
    sha: '41183e3af4a5bddf8443bc8e6bb9286708e9d81a'
  })
  assert.deepEqual(parseRevision('refs/heads/main@sha1:abc123'), {
    branch: 'main',
    sha: 'abc123'
  })
  assert.deepEqual(parseRevision(undefined), { branch: '', sha: '' })
})

test('parsePreviewNamespace hittar PR-numret i namespace-namnet', () => {
  assert.deepEqual(parsePreviewNamespace('plan-pr-142'), { app: 'plan', prNumber: 142 })
  assert.equal(parsePreviewNamespace('plan'), null)
  assert.equal(parsePreviewNamespace('dashboard-main'), null)
})

test('extractCommitFromImage hittar commiten i bildtaggen', () => {
  assert.equal(
    extractCommitFromImage('ghcr.io/simonbrundin/rust-agent:sha-c1de921'),
    'c1de921'
  )
  assert.equal(
    extractCommitFromImage('ghcr.io/simonbrundin/plan/pr-preview:142-a1b2c3d4e5f6'),
    'a1b2c3d4e5f6'
  )
  assert.equal(extractCommitFromImage('postgres:latest'), null)
})

test('parseRepoFromGitUrl ger owner/repo', () => {
  assert.equal(
    parseRepoFromGitUrl('ssh://git@github.com/simonbrundin/dashboard'),
    'simonbrundin/dashboard'
  )
  assert.equal(
    parseRepoFromGitUrl('https://github.com/simonbrundin/dashboard.git'),
    'simonbrundin/dashboard'
  )
  assert.equal(parseRepoFromGitUrl(undefined), null)
})

test('isWorkloadHealthy kräver att alla replicas är redo', () => {
  assert.equal(isWorkloadHealthy([{ replicas: 1, readyReplicas: 1 }]), true)
  assert.equal(isWorkloadHealthy([{ replicas: 2, readyReplicas: 1 }]), false)
  assert.equal(isWorkloadHealthy([]), false)
})

test('parseInventoryId delar upp namespace, namn och kind', () => {
  assert.deepEqual(
    parseInventoryId('dashboard_dashboard-route_gateway.networking.k8s.io_HTTPRoute'),
    { namespace: 'dashboard', name: 'dashboard-route', kind: 'HTTPRoute' }
  )
  assert.deepEqual(
    parseInventoryId('dashboard_dashboard-app_apps_Deployment'),
    { namespace: 'dashboard', name: 'dashboard-app', kind: 'Deployment' }
  )
  assert.equal(parseInventoryId('nonsense'), null)
})

const routes = [
  {
    metadata: { name: 'dashboard-route', namespace: 'dashboard' },
    spec: { hostnames: ['dashboard.simonbrundin.com'] }
  },
  {
    metadata: { name: 'dot-ai-route', namespace: 'flux-system' },
    spec: { hostnames: ['dot-ai.simonbrundin.com'] }
  },
  {
    metadata: { name: 'agentgateway-route', namespace: 'agentgateway-system' },
    spec: { hostnames: ['agentgateway.simonbrundin.com'] }
  }
]

test('resolveAppResources tar URL och namespace ur flux-inventory', () => {
  const result = resolveAppResources(
    [
      { id: 'dashboard_dashboard-route_gateway.networking.k8s.io_HTTPRoute' },
      { id: 'dashboard_dashboard-app_apps_Deployment' }
    ],
    routes,
    'dashboard'
  )
  assert.equal(result.url, 'dashboard.simonbrundin.com')
  assert.equal(result.namespace, 'dashboard')
})

test('resolveAppResources hittar route som kustomizationen inte äger', () => {
  const result = resolveAppResources([], routes, 'dot-ai')
  assert.equal(result.url, 'dot-ai.simonbrundin.com')
  assert.equal(result.namespace, null)
})

test('resolveAppRoutes hittar route med appnamnet i namnet', () => {
  const result = resolveAppResources(
    [
      { id: 'agentgateway-system_agentgateway-route_gateway.networking.k8s.io_HTTPRoute' }
    ],
    routes,
    'gateway'
  )
  assert.equal(result.url, 'agentgateway.simonbrundin.com')
})

test('pickEnvironmentHostname hittar preview-routen via hostname', () => {
  assert.equal(
    pickEnvironmentHostname(
      [
        {
          metadata: { name: 'plan-pr-route', namespace: 'plan-pr-259' },
          spec: { hostnames: ['plan-pr-259.simonbrundin.com'] }
        }
      ],
      'plan-pr-259'
    ),
    'plan-pr-259.simonbrundin.com'
  )
  assert.equal(pickEnvironmentHostname([], 'plan-pr-259'), null)
})

test('isSameRepo matchar owner/repo mot repo-namn', () => {
  assert.equal(isSameRepo('simonbrundin/plan', 'simonbrundin/plan'), true)
  assert.equal(isSameRepo('plan', 'simonbrundin/plan'), true)
  assert.equal(isSameRepo('simonbrundin/plan', 'plan'), true)
  assert.equal(isSameRepo('simonbrundin/plan', 'simonbrundin/dashboard'), false)
  assert.equal(isSameRepo('simonbrundin/plan', 'simonbrundin/plan-preview'), false)
  assert.equal(isSameRepo(null, 'plan'), false)
  assert.equal(isSameRepo('plan', undefined), false)
})

test('sortByLastCommit sorterar nyaste commit först', () => {
  const sorted = sortByLastCommit([
    { name: 'gammal', pushedAt: '2024-01-01T00:00:00Z' },
    { name: 'ny', pushedAt: '2024-06-01T00:00:00Z' },
    { name: 'ingen push', pushedAt: null }
  ])
  assert.deepEqual(sorted.map(repo => repo.name), ['ny', 'gammal', 'ingen push'])
})
