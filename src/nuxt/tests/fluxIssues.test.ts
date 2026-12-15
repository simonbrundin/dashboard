import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectFluxIssues } from '../shared/utils/fluxIssues.ts'

test('samlar bara NotReady och Progressing ur Flux-statusen', () => {
  const issues = collectFluxIssues({
    controllers: [
      { name: 'source-controller', namespace: 'flux-system', status: 'Ready' },
      { name: 'helm-controller', namespace: 'flux-system', status: 'NotReady', message: 'crashloop' },
    ],
    sources: [
      { name: 'infrastructure', namespace: 'flux-system', kind: 'GitRepository', status: 'Progressing' },
      { name: 'charts', namespace: 'flux-system', kind: 'HelmRepository', status: 'Ready' },
    ],
    kustomizations: [
      { name: 'plan', namespace: 'flux-system', status: 'NotReady', error: 'reconciliation failed' },
      { name: 'dashboard', namespace: 'flux-system', status: 'Unknown' },
    ],
    helmReleases: [
      { name: 'cert-manager', namespace: 'cert-manager', status: 'NotReady', message: 'helm failed' },
    ],
  })

  assert.deepEqual(
    issues.map(issue => [issue.kind, issue.namespace, issue.name, issue.status, issue.message]),
    [
      ['Pod', 'flux-system', 'helm-controller', 'NotReady', 'crashloop'],
      ['GitRepository', 'flux-system', 'infrastructure', 'Progressing', null],
      ['Kustomization', 'flux-system', 'plan', 'NotReady', 'reconciliation failed'],
      ['HelmRelease', 'cert-manager', 'cert-manager', 'NotReady', 'helm failed'],
    ],
  )
})

test('tom eller saknad Flux-status ger inga avvikelser', () => {
  assert.deepEqual(collectFluxIssues(null), [])
  assert.deepEqual(collectFluxIssues({}), [])
  assert.deepEqual(collectFluxIssues({
    controllers: [{ name: 'x', status: 'Ready' }],
  }), [])
  assert.deepEqual(collectFluxIssues({
    controllers: [{ name: 'x', status: 'NotReady', message: '  ' }],
  })[0]?.message, null)
})
