import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { kubeconfigPath } from '../server/utils/kubectl.ts'

test('kubeconfigPath använder KUBECONFIG när filen finns', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kubectl-test-'))
  const file = join(dir, 'kubeconfig')
  writeFileSync(file, 'apiVersion: v1\n')

  assert.equal(kubeconfigPath({ KUBECONFIG: file }), file)
})

test('kubeconfigPath försummar KUBECONFIG som saknas eller inte är satt', () => {
  assert.equal(kubeconfigPath({ KUBECONFIG: '/tmp/saknas-kubeconfig-12345' }), undefined)
  assert.equal(kubeconfigPath({}), undefined)
})
