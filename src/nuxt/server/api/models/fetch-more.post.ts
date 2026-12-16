import type { H3Event } from 'h3'
import { query } from '../../utils/db'
import { scrapeModelCostPerTask } from '../../utils/scraper'
import { pauseForRateLimit } from '../../utils/rateLimit'
import {
  requireApiKey,
  fetchModelsFromAA,
  fetchBenchLMModels,
  findBenchLMMatch
} from '../../utils/artificialAnalysis'
import type { AAModel } from '../../utils/artificialAnalysis'
import {
  buildModelRow,
  ensureModelsSchema,
  UPSERT_MODELS
} from '../../utils/modelRows'
import {
  fetchCodingBenchmarkCosts,
  type CodingBenchmarkCosts
} from '../../utils/benchmarkCosts'
import { fetchCodingAgentBenchmarks, type CodingAgentBenchmark } from '../../utils/fetchCodingAgents'
import { importPinchBench, relinkPinchBenchResults } from '../../utils/fetchPinchBench'
import { recordPortalActionResult, requirePortalPermission } from '../../utils/portalAuth'

interface ProgressPayload {
  phase: 'fetching' | 'adding_models' | 'scraping_prices' | 'pinch_bench' | 'done' | 'error'
  message: string
  progress: number
  total: number
  success?: boolean
  error?: string
  modelsAdded?: number
  pricesAdded?: number
}

interface ProgressStream {
  send: (payload: string) => void
}

function createProgressStream(event: H3Event): ProgressStream {
  setHeader(event, 'Content-Type', 'text/event-stream')
  setHeader(event, 'Cache-Control', 'no-cache')
  setHeader(event, 'Connection', 'keep-alive')
  return {
    send: (payload: string) => event.node.res.write(payload)
  }
}

function sendProgress(stream: ProgressStream, payload: ProgressPayload) {
  stream.send(`data: ${JSON.stringify(payload)}\n\n`)
}

async function syncModels(
  models: AAModel[],
  benchModels: Awaited<ReturnType<typeof fetchBenchLMModels>>,
  benchmarkCosts: CodingBenchmarkCosts,
  codingAgents: CodingAgentBenchmark[],
  stream: ProgressStream
): Promise<number> {
  sendProgress(stream, {
    phase: 'adding_models',
    message: 'Lägger till och uppdaterar modeller...',
    progress: 0,
    total: models.length
  })

  let added = 0
  for (const [index, model] of models.entries()) {
    const exists = await query<{ slug: string }>('SELECT slug FROM models WHERE slug = $1', [model.slug])
    await query(
      UPSERT_MODELS,
      buildModelRow(model, findBenchLMMatch(model, benchModels), { benchmarkCosts, codingAgents })
    )
    if (exists.length === 0) added++

    sendProgress(stream, {
      phase: 'adding_models',
      message: `Synkar: ${model.name.substring(0, 30)}...`,
      progress: index + 1,
      total: models.length,
      modelsAdded: added
    })
  }
  return added
}

async function scrapeMissingPrices(stream: ProgressStream): Promise<{ pricesAdded: number; total: number }> {
  // The scraped proxy price is an Intelligence Index task cost, so it can
  // only be used by models that have an index. Catalog models without a
  // score would be scraped in vain.
  const modelsWithoutCost = await query<{ slug: string }>(
    'SELECT slug FROM models WHERE intelligence_index IS NOT NULL AND COALESCE(coding_agent_cost_per_task, aa_intelligence_cost_per_task, cost_per_task) IS NULL'
  )
  const total = modelsWithoutCost.length

  sendProgress(stream, {
    phase: 'scraping_prices',
    message: `Hämtar priser för ${total} modeller...`,
    progress: 0,
    total
  })

  let pricesAdded = 0
  for (const [index, model] of modelsWithoutCost.entries()) {
    const cost = await scrapeModelCostPerTask(model.slug)
    if (cost !== null && cost > 0) {
      await query(
        'UPDATE models SET aa_intelligence_cost_per_task = $1, cost_per_task = $1 WHERE slug = $2',
        [cost, model.slug]
      )
      pricesAdded++
      console.log(`[${index + 1}/${total}] ${model.slug}: $${cost}/task ✓`)
    }

    const costMessage = cost === null ? 'ingen träff' : `$${cost.toFixed(2)}/task`
    sendProgress(stream, {
      phase: 'scraping_prices',
      message: `Pris för ${model.slug}: ${costMessage}`,
      progress: index + 1,
      total,
      pricesAdded
    })
    await pauseForRateLimit()
  }
  return { pricesAdded, total }
}

const FETCH_MORE_META = {
  action: 'models.fetch-more' as const,
  targetType: 'models',
  summary: 'Hämtar och synkar modeller från Artificial Analysis'
}

export default defineEventHandler(async (event) => {
  const actor = await requirePortalPermission(event, FETCH_MORE_META)
  const stream = createProgressStream(event)
  let pinchSummary: string | null = null
  let failureMessage: string | null = null

  try {
    await ensureModelsSchema()

    // PinchBench is imported first and on its own: it needs no API key, so a
    // rate limited Artificial Analysis sync must not throw away its data.
    try {
      sendProgress(stream, {
        phase: 'pinch_bench',
        message: 'Hämtar PinchBench 2.0.0 (OpenClaw)...',
        progress: 0,
        total: 0
      })
      const summary = await importPinchBench()
      pinchSummary =
        `PinchBench: ${summary.models} modeller, ${summary.runs} körningar, ` +
        `${summary.matched} kopplade till katalogen`
    } catch (error: unknown) {
      console.error('Failed to import PinchBench:', error)
      pinchSummary = `PinchBench misslyckades: ${error instanceof Error ? error.message : 'okänt fel'}`
    }

    // The API key is only needed for Artificial Analysis, so it is checked
    // after PinchBench has been imported.
    const apiKey = requireApiKey()

    sendProgress(stream, { phase: 'fetching', message: 'Hämtar modeller från Artificial Analysis...', progress: 0, total: 0 })
    // A user-triggered sync always bypasses the AA cache: the catalog changes
    // upstream and a cached list would leave removed or renamed models behind.
    const models = await fetchModelsFromAA(apiKey, { forceRefresh: true })
    const [benchModels, benchmarkCosts, codingAgents] = await Promise.all([
      fetchBenchLMModels(),
      fetchCodingBenchmarkCosts(),
      fetchCodingAgentBenchmarks()
    ])

    const newModelsAdded = await syncModels(models, benchModels, benchmarkCosts, codingAgents, stream)

    // A full sync should not leave removed or renamed AA models in the local
    // ranking.
    const importedSlugs = models.map(model => model.slug)
    const removedRows = await query<{ slug: string }>(
      'DELETE FROM models WHERE NOT (slug = ANY($1::text[])) RETURNING slug',
      [importedSlugs]
    )

    const { pricesAdded, total } = await scrapeMissingPrices(stream)

    // The catalog may have changed during the sync, so the link between the
    // PinchBench measurements and the models is refreshed.
    try {
      await relinkPinchBenchResults()
    } catch (error: unknown) {
      console.error('Failed to relink PinchBench results:', error)
    }

    const removedCount = removedRows.length
    const summary =
      `Synkat klart: ${models.length} modeller, ${newModelsAdded} nya, ` +
      `${removedCount} borttagna, ${pricesAdded} priser hämtade` +
      (pinchSummary ? ` · ${pinchSummary}` : '')

    sendProgress(stream, {
      phase: 'done',
      message: summary,
      progress: total,
      total,
      success: true,
      modelsAdded: newModelsAdded,
      pricesAdded
    })
  } catch (error: unknown) {
    console.error('Failed to fetch more:', error)
    const errorMessage = error instanceof Error ? error.message : 'Misslyckades'
    failureMessage = errorMessage
    // A failed Artificial Analysis sync does not undo the PinchBench import,
    // so the summary is kept in the message.
    const message = pinchSummary ? `${errorMessage} · ${pinchSummary}` : errorMessage
    sendProgress(stream, {
      phase: 'error',
      message,
      progress: 0,
      total: 0,
      success: false,
      error: message
    })
  } finally {
    event.node.res.end()
    await recordPortalActionResult(
      event,
      FETCH_MORE_META,
      actor,
      failureMessage ? 'error' : 'success',
      failureMessage ? { message: failureMessage } : null
    )
  }
})
