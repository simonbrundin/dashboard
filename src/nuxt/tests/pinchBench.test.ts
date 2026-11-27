import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  PINCH_BENCH_VERSION,
  isOfficialFullRun,
  measureRuns,
  matchPinchModel,
  pinchModelLabel,
  toRun,
  wilsonInterval,
  type PinchBenchRun,
  type PinchBenchSubmission
} from '../shared/utils/pinchBench.ts'

function submission(overrides: Partial<PinchBenchSubmission> = {}): PinchBenchSubmission {
  return {
    id: 'sub-1',
    model: 'anthropic/claude-opus-4.8',
    provider: 'openrouter',
    benchmark_version: PINCH_BENCH_VERSION,
    official: true,
    openclaw_version: 'OpenClaw 2026.5.4 (325df3e)',
    timestamp: '2026-05-28T10:00:00Z',
    tasks: [
      { task_id: 'a', score: 1, max_score: 1 },
      { task_id: 'b', score: 1, max_score: 1 },
      { task_id: 'c', score: 0.5, max_score: 1 },
      { task_id: 'd', score: 0, max_score: 1 }
    ],
    usage_summary: {
      total_input_tokens: 1000,
      total_output_tokens: 100,
      total_requests: 10,
      total_cost_usd: 4
    },
    metadata: { suite: 'all' },
    ...overrides
  }
}

function run(overrides: Partial<PinchBenchRun> = {}): PinchBenchRun {
  return {
    submissionId: 'sub-1',
    model: 'anthropic/claude-opus-4.8',
    provider: 'openrouter',
    openclawVersion: 'OpenClaw 2026.5.4 (325df3e)',
    timestamp: '2026-05-28T10:00:00Z',
    tasks: [
      { task_id: 'a', score: 1, max_score: 1 },
      { task_id: 'b', score: 1, max_score: 1 },
      { task_id: 'c', score: 0.5, max_score: 1 },
      { task_id: 'd', score: 0, max_score: 1 }
    ],
    totalCostUsd: 4,
    totalRequests: 10,
    totalTokens: 1100,
    ...overrides
  }
}

test('only official full runs of the same benchmark version count', () => {
  assert.equal(isOfficialFullRun(submission()), true)
  assert.equal(isOfficialFullRun(submission({ official: false })), false)
  assert.equal(isOfficialFullRun(submission({ official: 0 })), false)
  assert.equal(isOfficialFullRun(submission({ metadata: { suite: 'task_sanity' } })), false)
  assert.equal(isOfficialFullRun(submission({ benchmark_version: '1.0.0' })), false)
  assert.equal(isOfficialFullRun(submission({ tasks: [] })), false)
})

test('a run that never called the model is not a measurement', () => {
  const broken = submission({
    usage_summary: {
      total_input_tokens: 0,
      total_output_tokens: 0,
      total_requests: 614,
      total_cost_usd: 0
    }
  })
  assert.equal(toRun(broken), null)
  assert.equal(toRun(submission())?.totalTokens, 1100)
})

test('the pass rate counts only tasks with full marks', () => {
  const measurement = measureRuns([run()])
  assert.ok(measurement)
  assert.equal(measurement.tasksAttempted, 4)
  assert.equal(measurement.tasksSolved, 2)
  assert.equal(measurement.passRate, 50)
  // PinchBench's own mean score counts partial credit.
  assert.equal(Math.round(measurement.meanScore), 63)
})

test('the confidence interval comes from the task level data', () => {
  const measurement = measureRuns([run()])
  assert.ok(measurement)
  assert.ok(measurement.ciLow < measurement.passRate)
  assert.ok(measurement.ciHigh > measurement.passRate)
  assert.ok(measurement.ciLow > 0)
})

test('the cost per solved task comes from the same runs', () => {
  const measurement = measureRuns([run()])
  assert.ok(measurement)
  assert.equal(measurement.costPerAttempt, 1)
  assert.equal(measurement.costPerSolvedTask, 2)
  assert.equal(measurement.totalCostUsd, 4)
})

test('several runs are pooled into one measurement', () => {
  const measurement = measureRuns([
    run(),
    run({
      submissionId: 'sub-2',
      tasks: [
        { task_id: 'a', score: 1, max_score: 1 },
        { task_id: 'b', score: 1, max_score: 1 },
        { task_id: 'c', score: 1, max_score: 1 },
        { task_id: 'd', score: 1, max_score: 1 }
      ],
      totalCostUsd: 6
    })
  ])
  assert.ok(measurement)
  assert.equal(measurement.runs, 2)
  assert.equal(measurement.tasksAttempted, 8)
  assert.equal(measurement.tasksSolved, 6)
  assert.equal(measurement.passRate, 75)
  assert.equal(measurement.totalCostUsd, 10)
  assert.equal(measurement.costPerSolvedTask, 10 / 6)
})

test('a run without a reported cost has no price', () => {
  const measurement = measureRuns([run({ totalCostUsd: 0 })])
  assert.ok(measurement)
  assert.equal(measurement.totalCostUsd, null)
  assert.equal(measurement.costPerAttempt, null)
  assert.equal(measurement.costPerSolvedTask, null)
  // The quality is still measured.
  assert.equal(measurement.passRate, 50)
})

test('a model without any solved task has no cost per solved task', () => {
  const measurement = measureRuns([
    run({
      tasks: [
        { task_id: 'a', score: 0.5, max_score: 1 },
        { task_id: 'b', score: 0, max_score: 1 }
      ]
    })
  ])
  assert.ok(measurement)
  assert.equal(measurement.tasksSolved, 0)
  assert.equal(measurement.costPerSolvedTask, null)
  assert.equal(measurement.costPerAttempt, 2)
})

test('the Wilson interval is bounded by the share it describes', () => {
  const interval = wilsonInterval(50, 100)
  assert.ok(interval.low < 50 && interval.high > 50)
  assert.ok(interval.low > 39 && interval.high < 61)
  assert.deepEqual(wilsonInterval(0, 0), { low: 0, high: 0 })
})

test('the label never claims a reasoning effort', () => {
  assert.equal(pinchModelLabel('anthropic/claude-opus-4.8'), 'Claude Opus 4.8')
  assert.equal(pinchModelLabel('openai/gpt-5.6-luna'), 'GPT 5.6 Luna')
  assert.equal(pinchModelLabel('z-ai/glm-5.2'), 'GLM 5.2')
})

test('a model id is matched to the catalog only when it is unambiguous', () => {
  const catalog = [
    { slug: 'claude-opus-4-8' },
    { slug: 'claude-opus-4-7' },
    { slug: 'claude-opus-4-7-non-reasoning' },
    { slug: 'gemma-4-31b' },
    { slug: 'gemma-4-31b-non-reasoning' },
    { slug: 'nemotron-3-5-bolt-74b-a9b' }
  ]

  assert.deepEqual(matchPinchModel('anthropic/claude-opus-4.8', catalog), {
    slug: 'claude-opus-4-8',
    matchType: 'normalized'
  })
  // The packaging suffix does not make it a different model.
  assert.equal(matchPinchModel('google/gemma-4-31b-it', catalog)?.slug, 'gemma-4-31b')
  // An alias that is checked by hand.
  assert.deepEqual(
    matchPinchModel('nvidia/nemotron-3.5-bolt-74b-a9b-24gb', catalog),
    { slug: 'nemotron-3-5-bolt-74b-a9b', matchType: 'alias' }
  )
  // A model that is not in the catalog stays unmatched.
  assert.equal(matchPinchModel('anthropic/claude-opus-4.8-fast', catalog), null)
})

test('an alias that is not in the catalog does not match', () => {
  assert.equal(matchPinchModel('x-ai/grok-build-0.1', [{ slug: 'grok-4-5' }]), null)
})
