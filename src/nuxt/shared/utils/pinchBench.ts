/**
 * PinchBench 2.0.0 (OpenClaw) - the dashboard's own reading of the data.
 *
 * PinchBench publishes a leaderboard where the score is the mean of the task
 * scores and the value score mixes a success rate with the cost of another
 * run. The dashboard does not copy either of those. Instead it reads the
 * per-task data of the official full runs and calculates:
 *
 * - pass rate: the share of tasks that scored full marks,
 * - cost per solved task: the cost of the same runs divided by the tasks
 *   that scored full marks,
 * - a 95% confidence interval derived from the task level data.
 *
 * Everything in this file is pure so it can be tested without a network.
 */

export const PINCH_BENCH_VERSION = '2.0.0'
export const PINCH_BENCH_HARNESS = 'OpenClaw'
/** The full suite. Other suites (e.g. task_sanity) are not comparable. */
export const PINCH_BENCH_SUITE = 'all'

export interface PinchBenchTask {
  task_id: string
  score: number
  max_score: number
  timed_out?: boolean
  grading_type?: string
}

export interface PinchBenchUsage {
  total_input_tokens?: number | null
  total_output_tokens?: number | null
  total_requests?: number | null
  total_cost_usd?: number | null
}

export interface PinchBenchSubmission {
  id: string
  model: string
  provider?: string | null
  weights?: string | null
  benchmark_version?: string | null
  official?: boolean | number | null
  verified?: boolean | number | null
  openclaw_version?: string | null
  timestamp?: string | null
  tasks?: PinchBenchTask[] | null
  usage_summary?: PinchBenchUsage | null
  metadata?: { suite?: string | null } | null
}

export interface PinchBenchRun {
  submissionId: string
  model: string
  provider: string | null
  openclawVersion: string | null
  timestamp: string | null
  tasks: PinchBenchTask[]
  /** The cost the run reported, null when the provider reported no cost. */
  totalCostUsd: number | null
  totalRequests: number
  totalTokens: number
}

export interface PinchBenchMeasurement {
  /** The PinchBench model id, e.g. "anthropic/claude-opus-4.8". */
  model: string
  /** A readable name without any reasoning effort claim. */
  label: string
  provider: string | null
  /** Number of official full runs behind the numbers. */
  runs: number
  /** Tasks attempted across all runs. */
  tasksAttempted: number
  /** Tasks that scored full marks. */
  tasksSolved: number
  /** Share of tasks with full marks, in percent. */
  passRate: number
  /** PinchBench's own mean task score, in percent. */
  meanScore: number
  /** Lower bound of the 95% Wilson interval on the pass rate. */
  ciLow: number
  /** Upper bound of the 95% Wilson interval on the pass rate. */
  ciHigh: number
  /** Total cost of all runs, null when no run reported a cost. */
  totalCostUsd: number | null
  /** Cost per attempt, null when no run reported a cost. */
  costPerAttempt: number | null
  /** Cost per solved task, null when no run reported a cost. */
  costPerSolvedTask: number | null
  /** Tasks that hit the time limit. */
  timeouts: number
  /** The OpenClaw versions the runs used. */
  openclawVersions: string[]
  /** Timestamp of the latest run. */
  latestSubmissionAt: string | null
}

function isTruthyFlag(value: boolean | number | null | undefined): boolean {
  return value === true || value === 1
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * True when the submission is an official run of the full suite in the given
 * benchmark version.
 *
 * A run that is not official, is not the full suite or belongs to another
 * benchmark version describes a different workload and is never compared.
 */
export function isOfficialFullRun(
  submission: PinchBenchSubmission,
  version: string = PINCH_BENCH_VERSION
): boolean {
  if (!isTruthyFlag(submission.official)) return false
  if ((submission.metadata?.suite ?? null) !== PINCH_BENCH_SUITE) return false
  if ((submission.benchmark_version ?? null) !== version) return false
  return Array.isArray(submission.tasks) && submission.tasks.length > 0
}

/**
 * True when the run did any work at all.
 *
 * A run that consumed no tokens never called the model. It is a broken run,
 * not a measurement - and it is not free either.
 */
export function didRunConsumeTokens(submission: PinchBenchSubmission): boolean {
  const usage = submission.usage_summary ?? null
  const input = numberOrNull(usage?.total_input_tokens) ?? 0
  const output = numberOrNull(usage?.total_output_tokens) ?? 0
  return input + output > 0
}

/** Converts a submission into a run, or null when the run is not usable. */
export function toRun(
  submission: PinchBenchSubmission,
  version: string = PINCH_BENCH_VERSION
): PinchBenchRun | null {
  if (!isOfficialFullRun(submission, version)) return null
  if (!didRunConsumeTokens(submission)) return null

  const usage = submission.usage_summary ?? null
  const input = numberOrNull(usage?.total_input_tokens) ?? 0
  const output = numberOrNull(usage?.total_output_tokens) ?? 0
  const reportedCost = numberOrNull(usage?.total_cost_usd)

  return {
    submissionId: submission.id,
    model: submission.model,
    provider: submission.provider ?? null,
    openclawVersion: submission.openclaw_version ?? null,
    timestamp: submission.timestamp ?? null,
    tasks: submission.tasks ?? [],
    totalCostUsd: reportedCost,
    totalRequests: numberOrNull(usage?.total_requests) ?? 0,
    totalTokens: input + output
  }
}

/**
 * The 95% Wilson score interval for a proportion.
 *
 * It is used instead of the normal approximation because the pass rates are
 * small and the number of tasks is limited.
 */
export function wilsonInterval(
  successes: number,
  total: number,
  z: number = 1.96
): { low: number; high: number } {
  if (total <= 0) return { low: 0, high: 0 }
  const p = successes / total
  const denominator = 1 + (z * z) / total
  const center = p + (z * z) / (2 * total)
  const margin = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))
  return {
    low: ((center - margin) / denominator) * 100,
    high: ((center + margin) / denominator) * 100
  }
}

/** True when the task scored full marks. */
export function isFullySolved(task: PinchBenchTask): boolean {
  return (
    typeof task.score === 'number'
    && typeof task.max_score === 'number'
    && task.max_score > 0
    && task.score >= task.max_score
  )
}

/**
 * Pools the official full runs of one model into one measurement.
 *
 * Every task of every run counts as one attempt, so the cost per solved task
 * and the pass rate describe the same runs.
 */
export function measureRuns(runs: PinchBenchRun[]): PinchBenchMeasurement | null {
  const [firstRun] = runs
  if (!firstRun) return null

  const model = firstRun.model
  let tasksAttempted = 0
  let tasksSolved = 0
  let scoreSum = 0
  let scoredTasks = 0
  let timeouts = 0
  let totalCost = 0
  let costReported = false

  for (const run of runs) {
    for (const task of run.tasks) {
      tasksAttempted++
      if (isFullySolved(task)) tasksSolved++
      if (task.timed_out) timeouts++
      if (typeof task.max_score === 'number' && task.max_score > 0) {
        scoreSum += (task.score ?? 0) / task.max_score
        scoredTasks++
      }
    }
    if (run.totalCostUsd != null && run.totalCostUsd > 0) costReported = true
    totalCost += run.totalCostUsd ?? 0
  }

  if (tasksAttempted === 0) return null

  const passRate = (tasksSolved / tasksAttempted) * 100
  const interval = wilsonInterval(tasksSolved, tasksAttempted)
  const versions = [...new Set(runs.map(run => run.openclawVersion).filter(Boolean))] as string[]
  const timestamps = runs.map(run => run.timestamp).filter(Boolean) as string[]

  return {
    model,
    label: pinchModelLabel(model),
    provider: firstRun.provider ?? null,
    runs: runs.length,
    tasksAttempted,
    tasksSolved,
    passRate,
    meanScore: scoredTasks > 0 ? (scoreSum / scoredTasks) * 100 : 0,
    ciLow: interval.low,
    ciHigh: interval.high,
    totalCostUsd: costReported ? totalCost : null,
    costPerAttempt: costReported ? totalCost / tasksAttempted : null,
    costPerSolvedTask: costReported && tasksSolved > 0 ? totalCost / tasksSolved : null,
    timeouts,
    openclawVersions: versions.sort(),
    latestSubmissionAt: timestamps.sort().at(-1) ?? null
  }
}

const WORD_LABELS: Record<string, string> = {
  deepseek: 'DeepSeek',
  minimax: 'MiniMax',
  mimo: 'MiMo',
  gpt: 'GPT',
  glm: 'GLM',
  qwen: 'Qwen',
  llama: 'Llama',
  nemotron: 'Nemotron',
  gemma: 'Gemma',
  kimi: 'Kimi',
  grok: 'Grok',
  claude: 'Claude',
  gemini: 'Gemini',
  oss: 'OSS'
}

/** Packaging details that are not part of the model's name. */
const LABEL_NOISE = new Set(['it', 'instruct', 'bf16', 'fp16', 'fp8', 'chat', 'hf'])

/**
 * A readable name for a PinchBench model id.
 *
 * The name is built from the release only. PinchBench does not publish the
 * reasoning effort of a run, so the name must not claim one either.
 */
export function pinchModelLabel(modelId: string): string {
  const name = modelId.split('/').pop() ?? modelId
  return name
    .split('-')
    .filter(part => part.length > 0 && !LABEL_NOISE.has(part.toLowerCase()))
    .map(part => {
      const lower = part.toLowerCase()
      const known = WORD_LABELS[lower]
      if (known) return known
      // Sizes and versions are written in capitals: 26B, A4B, V4, 24GB.
      if (/^\d+[a-z]{0,2}$/.test(lower) || /^[a-z]\d+[a-z]{0,2}$/.test(lower)) {
        return part.toUpperCase()
      }
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join(' ')
}

/** Tokens that only describe the packaging of a model, not the model. */
const QUALIFIER_TOKENS = new Set([
  'it', 'instruct', 'bf16', 'fp16', 'fp8', 'chat', 'hf', 'preview'
])

/** Provider names that some model ids repeat in front of the model name. */
const PROVIDER_TOKENS = new Set([
  'nvidia', 'meta', 'google', 'anthropic', 'openai', 'xai', 'mistralai',
  'deepseek', 'qwen', 'zai', 'moonshotai', 'xiaomi', 'bytedance', 'stepfun',
  'arceeai', 'inception', 'minimax', 'amazon', 'sakana', 'inclusionai'
])

function tokenize(input: string): string[] {
  const name = input.toLowerCase().split('/').pop() ?? ''
  const spaced = name
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2')
  return spaced.split(/[^a-z0-9]+/).filter(Boolean)
}

/**
 * The comparison key of a model id.
 *
 * The key drops the provider prefix and the packaging qualifiers, so that
 * "google/gemma-4-31b-it" and "gemma-4-31b" describe the same model.
 */
export function normalizeModelKey(input: string, keepQualifiers: boolean = false): string {
  let tokens = tokenize(input)
  const [firstToken] = tokens
  if (firstToken !== undefined && PROVIDER_TOKENS.has(firstToken)) tokens = tokens.slice(1)
  if (!keepQualifiers) tokens = tokens.filter(token => !QUALIFIER_TOKENS.has(token))
  return tokens.join('')
}

/**
 * Model ids that the catalog names differently.
 *
 * Every entry was checked against the catalog by hand. The key is the
 * PinchBench model id and the value the catalog slug.
 */
export const PINCH_BENCH_ALIASES: Record<string, string> = {
  'amazon/nova-2-lite-v1': 'nova-2-0-lite',
  'anthropic/claude-haiku-4.5': 'claude-4-5-haiku',
  'nvidia/nemotron-3.5-bolt-74b-a9b-24gb': 'nemotron-3-5-bolt-74b-a9b',
  'nvidia/nemotron-3.5-lightning-30b-a3b': 'nemotron-3-5-lightning',
  'qwen/qwen3.6-flash': 'qwen3-6-flash',
  'x-ai/grok-build-0.1': 'grok-build-0-1-06-16',
  'xiaomi/mimo-v2.5': 'mimo-v2-5-0424'
}

export interface PinchBenchMatch {
  slug: string
  /** How the catalog row was found. */
  matchType: 'alias' | 'normalized'
}

/**
 * Finds the catalog row that belongs to a PinchBench model id.
 *
 * The match is only made when it is unambiguous: a model id that could
 * describe several catalog rows stays unmatched instead of guessing.
 */
export function matchPinchModel(
  modelId: string,
  candidates: { slug: string }[]
): PinchBenchMatch | null {
  const slugs = new Set(candidates.map(candidate => candidate.slug))

  const alias = PINCH_BENCH_ALIASES[modelId]
  if (alias && slugs.has(alias)) return { slug: alias, matchType: 'alias' }

  const exact = candidates.filter(
    candidate => normalizeModelKey(candidate.slug, true) === normalizeModelKey(modelId, true)
  )
  if (exact.length === 1) {
    const [only] = exact
    if (only) return { slug: only.slug, matchType: 'normalized' }
  }

  const normalized = candidates.filter(
    candidate => normalizeModelKey(candidate.slug) === normalizeModelKey(modelId)
  )
  if (normalized.length === 1) {
    const [only] = normalized
    if (only) return { slug: only.slug, matchType: 'normalized' }
  }

  return null
}
