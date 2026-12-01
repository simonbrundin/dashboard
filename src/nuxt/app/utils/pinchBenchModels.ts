import type { ModelData, PinchBenchResult } from '~/data/models'

/**
 * Turns the PinchBench measurements into model rows.
 *
 * The rows keep the PinchBench release as their name. PinchBench does not
 * publish the reasoning effort of a run, so the name must not claim one
 * either - the effort stays unknown instead of being copied from another
 * source.
 *
 * A measurement that matches a catalog model keeps that model's slug, so
 * subscriptions and usage limits can be looked up. Everything else - price,
 * score, intelligence index - stays empty, because those belong to another
 * source and another workload.
 */

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  'x-ai': 'xAI',
  deepseek: 'DeepSeek',
  qwen: 'Alibaba',
  'z-ai': 'Z.ai',
  moonshotai: 'Moonshot',
  xiaomi: 'Xiaomi',
  nvidia: 'NVIDIA',
  mistralai: 'Mistral',
  'bytedance-seed': 'ByteDance',
  stepfun: 'StepFun',
  'arcee-ai': 'Arcee AI',
  'meta-llama': 'Meta',
  inception: 'Inception',
  minimax: 'MiniMax',
  amazon: 'Amazon',
  sakana: 'Sakana AI',
  inclusionai: 'InclusionAI',
  'aion-labs': 'Aion Labs'
}

/** The provider of a PinchBench model id, when it can be read from the id. */
export function providerFromPinchModel(modelId: string): string | null {
  const prefix = modelId.split('/')[0]
  if (!prefix || prefix === modelId) return null
  return PROVIDER_NAMES[prefix] ?? prefix
}

/**
 * Builds the model rows for the PinchBench view.
 *
 * The catalog is only used to look up the provider and the slug of a matched
 * model. No measurement is taken from it.
 */
export function toPinchBenchModels(
  results: PinchBenchResult[],
  catalog: ModelData[] = []
): ModelData[] {
  const catalogBySlug = new Map(catalog.map(model => [model.slug ?? '', model]))
  const usedSlugs = new Set<string>()

  return results.map(result => {
    const matched = result.matchedSlug ? catalogBySlug.get(result.matchedSlug) : undefined
    // Two PinchBench ids can point at the same catalog row. Only the first
    // one keeps the slug, so every row stays unique.
    const slug = matched && !usedSlugs.has(matched.slug ?? '')
      ? matched.slug ?? ''
      : `pinchbench/${result.model}`
    if (matched) usedSlugs.add(matched.slug ?? '')

    return {
      id: `pinchbench:${result.model}`,
      slug,
      name: result.label,
      provider: matched?.provider ?? providerFromPinchModel(result.model) ?? 'Okänd',
      providerLogo: matched?.providerLogo ?? '',
      intelligenceIndex: null,
      costPerTask: null,
      inputPricePerM: null,
      outputPricePerM: null,
      category: null,
      strengths: [],
      contextWindow: 'N/A',
      openWeights: false,
      pinchBenchPassRate: result.passRate,
      pinchBenchMeanScore: result.meanScore,
      pinchBenchCiLow: result.ciLow,
      pinchBenchCiHigh: result.ciHigh,
      pinchBenchCostPerTask: result.costPerAttempt,
      pinchBenchCostPerSuccessfulTask: result.costPerSolvedTask,
      pinchBenchTotalCost: result.totalCostUsd,
      pinchBenchTasksAttempted: result.tasksAttempted,
      pinchBenchTasksSolved: result.tasksSolved,
      pinchBenchRuns: result.runs,
      pinchBenchTimeouts: result.timeouts,
      pinchBenchHarness: result.harness,
      pinchBenchVersion: result.benchmarkVersion,
      pinchBenchModel: result.model,
      pinchBenchOpenclawVersions: result.openclawVersions
    } satisfies ModelData
  })
}
