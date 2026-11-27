/**
 * Imports PinchBench 2.0.0 (OpenClaw) into the dashboard.
 *
 * Only official runs of the full suite in the given benchmark version are
 * used. The numbers are calculated from the per-task data of those runs, so
 * the pass rate, the cost per solved task and the confidence interval always
 * describe the same runs.
 *
 * The import is independent of Artificial Analysis: it needs no API key and
 * no rate limit quota from another provider.
 */

import { query } from './db'
import {
  PINCH_BENCH_HARNESS,
  PINCH_BENCH_VERSION,
  measureRuns,
  matchPinchModel,
  toRun,
  type PinchBenchMeasurement,
  type PinchBenchRun,
  type PinchBenchSubmission
} from '../../shared/utils/pinchBench'

const API_BASE = 'https://api.pinchbench.com/api'
const USER_AGENT = 'dashboard-model-comparison/1.0 (+https://github.com/simonbrundin/dashboard)'
/** The API refuses requests without a user agent. */
const REQUEST_TIMEOUT_MS = 60_000
const FETCH_CONCURRENCY = 8

export interface PinchBenchSummary {
  version: string
  submissions: number
  runs: number
  models: number
  matched: number
  unmatched: number
  skippedWithoutCost: number
}

interface SubmissionListEntry {
  id: string
  model: string
  benchmark_version?: string | null
  official?: boolean | number | null
  max_score?: number | null
}

async function fetchJson<T>(url: string, attempt: number = 0): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: controller.signal
    })
    if (!response.ok) {
      throw new Error(`PinchBench svarade ${response.status}`)
    }
    return (await response.json()) as T
  } catch (error: unknown) {
    if (attempt < 2) {
      await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)))
      return fetchJson<T>(url, attempt + 1)
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/** Fetches every official submission of the benchmark. */
async function fetchSubmissionList(version: string): Promise<SubmissionListEntry[]> {
  const entries: SubmissionListEntry[] = []
  const limit = 100
  let offset = 0

  for (;;) {
    const url = `${API_BASE}/submissions?official=true&limit=${limit}&offset=${offset}`
    const page = await fetchJson<{
      submissions: SubmissionListEntry[]
      has_more?: boolean
    }>(url)

    const submissions = page.submissions ?? []
    entries.push(...submissions)
    if (!page.has_more || submissions.length === 0) break
    offset += submissions.length
    if (offset > 5000) break
  }

  return entries.filter(entry =>
    (entry.benchmark_version ?? null) === version
    && (entry.official === true || entry.official === 1)
  )
}

/** Fetches the details of the given submissions, a few at a time. */
async function fetchSubmissions(ids: string[]): Promise<PinchBenchSubmission[]> {
  const results: PinchBenchSubmission[] = []
  let index = 0

  const worker = async (): Promise<void> => {
    for (;;) {
      const current = index++
      if (current >= ids.length) return
      const id = ids[current]
      try {
        const detail = await fetchJson<{ submission: PinchBenchSubmission }>(
          `${API_BASE}/submissions/${id}`
        )
        if (detail?.submission) results.push(detail.submission)
      } catch (error: unknown) {
        console.warn(`[pinch-bench] Kunde inte hämta submission ${id}:`, error)
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(FETCH_CONCURRENCY, ids.length) }, () => worker())
  )
  return results
}

/**
 * The number of tasks in the current suite.
 *
 * Older runs of an older suite have fewer tasks and are not comparable with
 * the current one, so only runs with the full task set are used.
 */
function currentTaskCount(submissions: PinchBenchSubmission[]): number {
  let max = 0
  for (const submission of submissions) {
    const count = submission.tasks?.length ?? 0
    if (count > max) max = count
  }
  return max
}

/**
 * Turns the submissions into one measurement per model.
 *
 * A run that consumed no tokens never called the model and is dropped - it is
 * a broken run, not a free measurement.
 */
export function buildMeasurements(
  submissions: PinchBenchSubmission[],
  version: string = PINCH_BENCH_VERSION
): PinchBenchMeasurement[] {
  const taskCount = currentTaskCount(submissions)
  const runsByModel = new Map<string, PinchBenchRun[]>()

  for (const submission of submissions) {
    if ((submission.tasks?.length ?? 0) !== taskCount) continue
    const run = toRun(submission, version)
    if (!run) continue
    const runs = runsByModel.get(run.model) ?? []
    runs.push(run)
    runsByModel.set(run.model, runs)
  }

  const measurements: PinchBenchMeasurement[] = []
  for (const runs of runsByModel.values()) {
    const measurement = measureRuns(runs)
    if (measurement) measurements.push(measurement)
  }
  return measurements.sort((a, b) => b.passRate - a.passRate)
}

interface CatalogRow {
  slug: string
}

/** Stores the measurements, matched to the catalog where possible. */
export async function savePinchBenchResults(
  measurements: PinchBenchMeasurement[]
): Promise<{ matched: number; unmatched: number }> {
  const catalog = await query<CatalogRow>('SELECT slug FROM models')
  const candidates = catalog.map(row => ({ slug: row.slug }))
  const usedSlugs = new Set<string>()

  await query('DELETE FROM pinch_bench_results')

  let matched = 0
  let unmatched = 0

  for (const measurement of measurements) {
    const match = matchPinchModel(measurement.model, candidates)
    // Two PinchBench ids can point at the same catalog row (different
    // quantisations of the same model). Only the first one keeps the link.
    const slug = match && !usedSlugs.has(match.slug) ? match.slug : null
    if (slug) {
      usedSlugs.add(slug)
      matched++
    } else {
      unmatched++
    }

    await query(
      `INSERT INTO pinch_bench_results (
        model, label, provider, benchmark_version, harness, openclaw_versions,
        runs, tasks_attempted, tasks_solved, timeouts, pass_rate, mean_score,
        ci_low, ci_high, total_cost_usd, cost_per_attempt, cost_per_solved_task,
        matched_slug, match_type, latest_submission_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
        $16, $17, $18, $19, $20, CURRENT_TIMESTAMP)`,
      [
        measurement.model,
        measurement.label,
        measurement.provider,
        PINCH_BENCH_VERSION,
        PINCH_BENCH_HARNESS,
        measurement.openclawVersions.join(', '),
        measurement.runs,
        measurement.tasksAttempted,
        measurement.tasksSolved,
        measurement.timeouts,
        measurement.passRate,
        measurement.meanScore,
        measurement.ciLow,
        measurement.ciHigh,
        measurement.totalCostUsd,
        measurement.costPerAttempt,
        measurement.costPerSolvedTask,
        slug,
        match?.matchType ?? null,
        measurement.latestSubmissionAt
      ]
    )
  }

  return { matched, unmatched }
}

/**
 * Recomputes the link between the measurements and the catalog.
 *
 * The catalog changes when Artificial Analysis is synced, so the link has to
 * be refreshed without downloading the benchmark again.
 */
export async function relinkPinchBenchResults(): Promise<{ matched: number; unmatched: number }> {
  const catalog = await query<CatalogRow>('SELECT slug FROM models')
  const candidates = catalog.map(row => ({ slug: row.slug }))
  const rows = await query<{ model: string }>('SELECT model FROM pinch_bench_results')
  const usedSlugs = new Set<string>()
  let matched = 0

  for (const row of rows) {
    const match = matchPinchModel(row.model, candidates)
    const slug = match && !usedSlugs.has(match.slug) ? match.slug : null
    if (slug) {
      usedSlugs.add(slug)
      matched++
    }
    await query(
      'UPDATE pinch_bench_results SET matched_slug = $1, match_type = $2 WHERE model = $3',
      [slug, match?.matchType ?? null, row.model]
    )
  }

  return { matched, unmatched: rows.length - matched }
}

/** Creates the table that holds the PinchBench measurements. */
export async function ensurePinchBenchSchema(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS pinch_bench_results (
      model VARCHAR(120) PRIMARY KEY,
      label VARCHAR(120) NOT NULL,
      provider VARCHAR(100),
      benchmark_version VARCHAR(20) NOT NULL,
      harness VARCHAR(50) NOT NULL,
      openclaw_versions TEXT,
      runs INTEGER NOT NULL,
      tasks_attempted INTEGER NOT NULL,
      tasks_solved INTEGER NOT NULL,
      timeouts INTEGER NOT NULL,
      pass_rate DECIMAL(6, 2) NOT NULL,
      mean_score DECIMAL(6, 2) NOT NULL,
      ci_low DECIMAL(6, 2) NOT NULL,
      ci_high DECIMAL(6, 2) NOT NULL,
      total_cost_usd DECIMAL(12, 4),
      cost_per_attempt DECIMAL(12, 4),
      cost_per_solved_task DECIMAL(12, 4),
      matched_slug VARCHAR(255),
      match_type VARCHAR(20),
      latest_submission_at TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `)
}

export interface PinchBenchImportProgress {
  /** How many submissions have been checked so far. */
  done: number
  /** How many submissions there are in total. */
  total: number
  message: string
}

/**
 * Fetches, calculates and stores the PinchBench measurements.
 */
export async function importPinchBench(
  version: string = PINCH_BENCH_VERSION,
  onProgress?: (progress: PinchBenchImportProgress) => void
): Promise<PinchBenchSummary> {
  await ensurePinchBenchSchema()

  onProgress?.({ done: 0, total: 0, message: 'Hämtar PinchBench-submissions...' })
  const list = await fetchSubmissionList(version)

  // The list tells how many tasks each run had, so only the runs with the
  // full task set need their details fetched.
  const taskCounts = list
    .map(entry => entry.max_score ?? 0)
    .filter(count => count > 0)
  const taskCount = taskCounts.length > 0 ? Math.max(...taskCounts) : 0
  const ids = list
    .filter(entry => (entry.max_score ?? 0) === taskCount)
    .map(entry => entry.id)

  onProgress?.({
    done: 0,
    total: ids.length,
    message: `Hämtar ${ids.length} fullkörningar från PinchBench...`
  })

  const submissions = await fetchSubmissions(ids)
  const measurements = buildMeasurements(submissions, version)
  const { matched, unmatched } = await savePinchBenchResults(measurements)

  const skippedWithoutCost = measurements.filter(
    measurement => measurement.totalCostUsd == null
  ).length

  return {
    version,
    submissions: list.length,
    runs: measurements.reduce((sum, measurement) => sum + measurement.runs, 0),
    models: measurements.length,
    matched,
    unmatched,
    skippedWithoutCost
  }
}
