import assert from 'node:assert/strict'
import { test } from 'node:test'
import { repositoryDescriptions } from '../server/utils/docsDescriptions.ts'

const key = 'idp.simonbrundin.com/description'

test('repositoryDescriptions uses Flux annotations before GitHub description', () => {
  const kustomizations = [
    {
      metadata: { name: 'homelab', annotations: { [key]: 'Homelab-beskrivning' } },
      spec: { sourceRef: { kind: 'GitRepository', name: 'homelab' } },
    },
    {
      metadata: { name: 'jellyfin', annotations: { [key]: 'Jellyfin-beskrivning' } },
      spec: { sourceRef: { kind: 'GitRepository', name: 'homelab' } },
    },
    {
      metadata: { name: 'foodflow', labels: { [key]: 'Label-beskrivning' } },
      spec: { sourceRef: { kind: 'GitRepository', name: 'foodflow' } },
    },
  ]

  const gitRepositories = [
    { metadata: { name: 'homelab' }, spec: { url: 'https://github.com/simonbrundin/homelab' } },
    { metadata: { name: 'foodflow' }, spec: { url: 'https://github.com/simonbrundin/foodflow' } },
  ]
  const repositories = [
    { name: 'homelab', fullName: 'simonbrundin/homelab', description: null },
    { name: 'foodflow', fullName: 'simonbrundin/foodflow', description: 'GitHub-beskrivning' },
    { name: 'stk', fullName: 'simonbrundin/stk', description: 'Stk GitHub' },
  ]

  const map = repositoryDescriptions(kustomizations, gitRepositories, [], repositories)
  assert.equal(map.get('simonbrundin/homelab'), 'Homelab-beskrivning')
  assert.equal(map.get('simonbrundin/foodflow'), 'Label-beskrivning')
  assert.equal(map.has('simonbrundin/stk'), false)
})

test('repositoryDescriptions falls back to namespace annotation', () => {
  const kustomizations = [
    {
      metadata: { name: 'bootstrap', namespace: 'flux-system' },
      spec: { sourceRef: { kind: 'GitRepository', name: 'infra' }, targetNamespace: 'platform' },
    },
  ]
  const gitRepositories = [
    { metadata: { name: 'infra' }, spec: { url: 'https://github.com/simonbrundin/infrastructure' } },
  ]
  const namespaces = [
    { metadata: { name: 'platform', annotations: { [key]: 'Namespace-beskrivning' } } },
  ]
  const repositories = [
    { name: 'infrastructure', fullName: 'simonbrundin/infrastructure', description: null },
  ]

  const map = repositoryDescriptions(kustomizations, gitRepositories, namespaces, repositories)
  assert.equal(map.get('simonbrundin/infrastructure'), 'Namespace-beskrivning')
})
