import type { H3Event } from 'h3'
import { importPinchBench } from '../../utils/fetchPinchBench'
import { PINCH_BENCH_VERSION } from '../../../shared/utils/pinchBench'
import { recordPortalActionResult, requirePortalPermission } from '../../utils/portalAuth'

interface ProgressPayload {
  phase: 'fetching' | 'done' | 'error'
  message: string
  progress: number
  total: number
  success?: boolean
  error?: string
  models?: number
  matched?: number
  unmatched?: number
}

/**
 * Imports the PinchBench measurements.
 *
 * The import needs no Artificial Analysis key, so it can run even when the
 * catalog sync is rate limited.
 */
const PINCH_BENCH_META = {
  action: 'models.pinch-bench' as const,
  targetType: 'models',
  summary: 'Importerar PinchBench-mätningar'
}

export default defineEventHandler(async (event: H3Event) => {
  const actor = await requirePortalPermission(event, PINCH_BENCH_META)
  setHeader(event, 'Content-Type', 'text/event-stream')
  setHeader(event, 'Cache-Control', 'no-cache')
  setHeader(event, 'Connection', 'keep-alive')

  const send = (payload: ProgressPayload) => {
    event.node.res.write(`data: ${JSON.stringify(payload)}\n\n`)
  }

  let failureMessage: string | null = null

  try {
    const summary = await importPinchBench(PINCH_BENCH_VERSION, progress => {
      send({
        phase: 'fetching',
        message: progress.message,
        progress: progress.done,
        total: progress.total
      })
    })

    send({
      phase: 'done',
      message:
        `PinchBench ${summary.version}: ${summary.models} modeller, ` +
        `${summary.runs} körningar, ${summary.matched} kopplade till katalogen`,
      progress: summary.models,
      total: summary.models,
      success: true,
      models: summary.models,
      matched: summary.matched,
      unmatched: summary.unmatched
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Misslyckades'
    failureMessage = message
    console.error('Failed to import PinchBench:', error)
    send({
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
      PINCH_BENCH_META,
      actor,
      failureMessage ? 'error' : 'success',
      failureMessage ? { message: failureMessage } : null
    )
  }
})
