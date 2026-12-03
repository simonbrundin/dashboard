import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  fluxControllerName,
  isTerminatedPod,
  isUnreconciledHelmRepository,
  toFluxControllers
} from '../server/utils/flux.ts'

function pod(
  name: string,
  phase: string,
  ready: { status: string; reason?: string } | null
) {
  return {
    metadata: { name, namespace: 'flux-system', creationTimestamp: '2026-12-03T00:00:00Z' },
    status: {
      phase,
      conditions: ready
        ? [{ type: 'Ready', status: ready.status, reason: ready.reason, message: ready.reason }]
        : []
    }
  }
}

test('fluxControllerName hittar kontrollernamnet i podnamnet', () => {
  assert.equal(fluxControllerName('helm-controller-5fc9d47b87-mldbm'), 'helm-controller')
  assert.equal(fluxControllerName('notification-controller-679bc7b64-r8ccb'), 'notification-controller')
  assert.equal(fluxControllerName('image-reflector-controller-abc-x1y2z'), 'image-reflector-controller')
})

test('fluxControllerName ignorerar poddar som inte är kontroller', () => {
  assert.equal(fluxControllerName('flux-operator-bd97f469-zq6z7'), null)
  assert.equal(fluxControllerName('source-watcher-587548dc8f-cbwlm'), null)
})

test('isTerminatedPod känner igen poddar som aldrig blir Ready igen', () => {
  assert.equal(isTerminatedPod('Succeeded'), true)
  assert.equal(isTerminatedPod('Failed'), true)
  assert.equal(isTerminatedPod('Running'), false)
  assert.equal(isTerminatedPod('Pending'), false)
  assert.equal(isTerminatedPod(undefined), false)
})

// En HelmRepository med type oci får aldrig conditions - source-controller
// reconciler den inte. Utan filtret räknades de som källor som inte är redo,
// och "All synced"-badgen kunde aldrig visas.
test('isUnreconciledHelmRepository pekar ut OCI-baserade HelmRepository', () => {
  assert.equal(isUnreconciledHelmRepository('oci'), true)
  assert.equal(isUnreconciledHelmRepository('default'), false)
  assert.equal(isUnreconciledHelmRepository(undefined), false)
})

// Regression: en podd som ligger kvar i fas Succeeded efter en graceful node
// shutdown (Ready=False, reason=PodCompleted) visades som en trasig kontroller
// i dashboarden, med ReplicaSet-hashen som namn.
test('toFluxControllers hoppar över avslutade poddar', () => {
  const controllers = toFluxControllers([
    pod('helm-controller-5fc9d47b87-wzj9k', 'Succeeded', { status: 'False', reason: 'PodCompleted' }),
    pod('kustomize-controller-5cb99c7564-4ghk8', 'Succeeded', { status: 'False', reason: 'PodCompleted' }),
    pod('notification-controller-679bc7b64-6d8d4', 'Succeeded', { status: 'False', reason: 'PodCompleted' })
  ])

  assert.deepEqual(controllers, [])
})

test('toFluxControllers ger en rad per kontroller med den levande podden', () => {
  const controllers = toFluxControllers([
    pod('helm-controller-5fc9d47b87-mldbm', 'Running', { status: 'True' }),
    pod('helm-controller-5fc9d47b87-wzj9k', 'Succeeded', { status: 'False', reason: 'PodCompleted' }),
    pod('source-controller-768dccbfb8-z7szg', 'Running', { status: 'True' }),
    pod('flux-operator-bd97f469-zq6z7', 'Running', { status: 'True' })
  ])

  assert.equal(controllers.length, 2)
  assert.deepEqual(
    controllers.map(c => [c.name, c.status, c.ready]),
    [
      ['helm-controller', 'Ready', true],
      ['source-controller', 'Ready', true]
    ]
  )
})

// Namnet ska vara kontrollernamnet, inte podnamnet - podnamnet bär
// ReplicaSet-hashen och byts vid varje utrullning.
test('toFluxControllers namnger raden efter kontrollern', () => {
  const controllers = toFluxControllers([
    pod('helm-controller-5fc9d47b87-mldbm', 'Running', { status: 'True' }),
    pod('kustomize-controller-5cb99c7564-z5dfm', 'Running', { status: 'True' })
  ])

  assert.deepEqual(
    controllers.map(c => c.name),
    ['helm-controller', 'kustomize-controller']
  )
  assert.equal(controllers.some(c => c.name.includes('5fc9d47b87')), false)
})

test('toFluxControllers rapporterar en riktigt trasig kontroller', () => {
  const controllers = toFluxControllers([
    pod('helm-controller-5fc9d47b87-mldbm', 'Running', { status: 'False', reason: 'ContainersNotReady' })
  ])

  assert.equal(controllers.length, 1)
  assert.equal(controllers[0].ready, false)
  assert.equal(controllers[0].status, 'NotReady')
})

test('toFluxControllers föredrar den podd som är Ready vid rullande uppdatering', () => {
  const controllers = toFluxControllers([
    pod('helm-controller-aaaa11111-old11', 'Running', { status: 'False', reason: 'ContainersNotReady' }),
    pod('helm-controller-bbbb22222-new22', 'Running', { status: 'True' })
  ])

  assert.equal(controllers.length, 1)
  assert.equal(controllers[0].ready, true)
  assert.equal(controllers[0].name, 'helm-controller')
})
