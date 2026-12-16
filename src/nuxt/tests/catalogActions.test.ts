import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeRollbackTreeEdits,
  entriesInPath,
  isFullCommitSha,
  normalizeKustomizationPath,
  rollbackBranchName,
  type GitTreeEntry,
} from '../shared/utils/catalogActions.ts'

const COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

function entry(
  path: string,
  sha: string,
  overrides: Partial<GitTreeEntry> = {},
): GitTreeEntry {
  return {
    path,
    mode: '100644',
    type: 'blob',
    sha,
    ...overrides,
  }
}

test('normalizeKustomizationPath tar bort inledande ./ och ledande/avslutande slash', () => {
  assert.equal(normalizeKustomizationPath('./environments/production'), 'environments/production')
  assert.equal(normalizeKustomizationPath('./environments/production/'), 'environments/production')
  assert.equal(normalizeKustomizationPath('/environments/prod'), 'environments/prod')
  assert.equal(normalizeKustomizationPath('  environments/prod  '), 'environments/prod')
  assert.equal(normalizeKustomizationPath('.'), '')
  assert.equal(normalizeKustomizationPath('./'), '')
  assert.equal(normalizeKustomizationPath(''), '')
  assert.equal(normalizeKustomizationPath(undefined), '')
  assert.equal(normalizeKustomizationPath(null), '')
})

test('isFullCommitSha kräver 40 små hextecken', () => {
  assert.equal(isFullCommitSha(COMMIT), true)
  assert.equal(isFullCommitSha('abc1234'), false)
  assert.equal(isFullCommitSha('ABC1234D5E6F60718293A4B5C6D7E8F9012345678'), false)
  assert.equal(isFullCommitSha(''), false)
  assert.equal(isFullCommitSha(null), false)
  assert.equal(isFullCommitSha(COMMIT.slice(0, 39)), false)
})

test('rollbackBranchName är stabil per tjänst och revision', () => {
  assert.equal(
    rollbackBranchName('dashboard', COMMIT),
    'bot/rollback-dashboard-a1b2c3d',
  )
  assert.equal(
    rollbackBranchName('Foodflow App', COMMIT),
    'bot/rollback-foodflow-app-a1b2c3d',
  )
  assert.equal(
    rollbackBranchName('./weird__name!!', COMMIT),
    'bot/rollback-weird-name-a1b2c3d',
  )
  assert.equal(
    rollbackBranchName('x'.repeat(80), COMMIT),
    `bot/rollback-${'x'.repeat(40)}-a1b2c3d`,
  )
  assert.equal(rollbackBranchName('', COMMIT), 'bot/rollback-service-a1b2c3d')
})

test('entriesInPath tar bara med filer under katalogen och hoppar över träd', () => {
  const tree: GitTreeEntry[] = [
    entry('environments/production/app.yaml', 'aaa'),
    entry('environments/production/secrets/db.yaml', 'bbb'),
    entry('environments/production', 'ccc', { type: 'tree', mode: '040000' }),
    entry('environments/production-extra/app.yaml', 'ddd'),
    entry('environments/prod/app.yaml', 'eee'),
  ]

  const files = entriesInPath(tree, 'environments/production')
  assert.deepEqual([...files.keys()], [
    'environments/production/app.yaml',
    'environments/production/secrets/db.yaml',
  ])
  assert.equal(entriesInPath(tree, 'environments').size, 4)
  assert.equal(entriesInPath([], 'environments/production').size, 0)
})

test('computeRollbackTreeEdits ändrar, lägger till och tar bort filer under path', () => {
  const head: GitTreeEntry[] = [
    entry('environments/production/app.yaml', 'head-app'),
    entry('environments/production/unchanged.yaml', 'same'),
    entry('environments/production/deleted.yaml', 'old-only'),
    entry('docs/guide.md', 'outside'),
    entry('environments/production', 'tree-sha', { type: 'tree', mode: '040000' }),
  ]
  const target: GitTreeEntry[] = [
    entry('environments/production/app.yaml', 'old-app'),
    entry('environments/production/unchanged.yaml', 'same'),
    entry('environments/production/added.yaml', 'new-in-target'),
    entry('docs/guide.md', 'outside-changed'),
  ]

  const { edits, changedFiles } = computeRollbackTreeEdits(
    head,
    target,
    'environments/production',
  )

  assert.deepEqual(changedFiles, [
    'environments/production/added.yaml',
    'environments/production/app.yaml',
    'environments/production/deleted.yaml',
  ])
  assert.deepEqual(edits, [
    {
      path: 'environments/production/app.yaml',
      mode: '100644',
      type: 'blob',
      sha: 'old-app',
    },
    {
      path: 'environments/production/added.yaml',
      mode: '100644',
      type: 'blob',
      sha: 'new-in-target',
    },
    {
      path: 'environments/production/deleted.yaml',
      mode: '100644',
      type: 'blob',
      sha: null,
    },
  ])
})

test('computeRollbackTreeEdits ger inga ändringar när innehållet redan är identiskt', () => {
  const tree = [
    entry('environments/prod/app.yaml', 'same'),
    entry('environments/prod/kustomization.yaml', 'same-k'),
  ]
  const { edits, changedFiles } = computeRollbackTreeEdits(
    tree,
    [...tree].reverse(),
    'environments/prod',
  )
  assert.deepEqual(edits, [])
  assert.deepEqual(changedFiles, [])
})

test('computeRollbackTreeEdits räknar modeändring som ändring', () => {
  const head = [entry('environments/prod/run.sh', 'same')]
  const target = [
    entry('environments/prod/run.sh', 'same', { mode: '100755' }),
  ]
  const { edits } = computeRollbackTreeEdits(head, target, 'environments/prod')
  assert.deepEqual(edits, [
    {
      path: 'environments/prod/run.sh',
      mode: '100755',
      type: 'blob',
      sha: 'same',
    },
  ])
})
