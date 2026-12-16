import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildCiOverview, ciStateFromRun, parseLatestWorkflowRun } from '../shared/utils/ci.ts'

const baseRun = {
  id: 1,
  name: 'CI',
  branch: 'main',
  sha: 'abc1234',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  createdAt: '2026-12-16T01:00:00Z',
  updatedAt: '2026-12-16T01:02:00Z',
  url: 'https://github.com/simonbrundin/dashboard/actions/runs/1',
}

test('tolkar nyaste workflow-körningen oavsett ordning', () => {
  const run = parseLatestWorkflowRun({
    workflow_runs: [
      { id: 1, name: 'old', status: 'completed', conclusion: 'failure', created_at: '2026-12-16T01:00:00Z' },
      {
        id: 2,
        name: 'CI',
        head_branch: 'main',
        head_sha: 'abcdef1',
        event: 'push',
        status: 'completed',
        conclusion: 'success',
        created_at: '2026-12-16T02:00:00Z',
        updated_at: '2026-12-16T02:01:00Z',
        html_url: 'https://github.com/simonbrundin/dashboard/actions/runs/2',
      },
    ],
  })

  assert.equal(run?.id, 2)
  assert.equal(run?.name, 'CI')
  assert.equal(run?.branch, 'main')
  assert.equal(run?.sha, 'abcdef1')
  assert.equal(run?.conclusion, 'success')
  assert.equal(run?.url, 'https://github.com/simonbrundin/dashboard/actions/runs/2')
  assert.equal(parseLatestWorkflowRun({ workflow_runs: [] }), null)
  assert.equal(parseLatestWorkflowRun(null), null)
})

test('härleder CI-status ur körning och fel', () => {
  assert.equal(ciStateFromRun(null), 'no_runs')
  assert.equal(ciStateFromRun(null, '403 Forbidden'), 'error')
  assert.equal(ciStateFromRun({ ...baseRun, status: 'in_progress', conclusion: null }), 'running')
  assert.equal(ciStateFromRun({ ...baseRun, status: 'queued', conclusion: null }), 'running')
  assert.equal(ciStateFromRun({ ...baseRun, conclusion: 'success' }), 'success')
  assert.equal(ciStateFromRun({ ...baseRun, conclusion: 'failure' }), 'failure')
  assert.equal(ciStateFromRun({ ...baseRun, conclusion: 'timed_out' }), 'failure')
  assert.equal(ciStateFromRun({ ...baseRun, conclusion: 'cancelled' }), 'cancelled')
  assert.equal(ciStateFromRun({ ...baseRun, conclusion: 'skipped' }), 'neutral')
})

test('sammanställer CI-översikt per repo', () => {
  const overview = buildCiOverview(
    [
      { fullName: 'simonbrundin/a', name: 'a', defaultBranch: 'main', run: baseRun },
      {
        fullName: 'simonbrundin/b',
        name: 'b',
        defaultBranch: 'main',
        run: { ...baseRun, conclusion: 'failure' },
      },
      { fullName: 'simonbrundin/c', name: 'c', defaultBranch: 'main', run: null },
      { fullName: 'simonbrundin/d', name: 'd', defaultBranch: 'main', run: null, error: '403' },
    ],
    '2026-12-16T03:00:00Z',
  )

  assert.equal(overview.generatedAt, '2026-12-16T03:00:00Z')
  assert.deepEqual(overview.summary, {
    repositories: 4,
    success: 1,
    failure: 1,
    running: 0,
    noRuns: 1,
    errors: 1,
  })
  assert.deepEqual(
    overview.repositories.map(repo => [repo.fullName, repo.state]),
    [
      ['simonbrundin/a', 'success'],
      ['simonbrundin/b', 'failure'],
      ['simonbrundin/c', 'no_runs'],
      ['simonbrundin/d', 'error'],
    ],
  )
  assert.deepEqual(overview.errors, [])
})
