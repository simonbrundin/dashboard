import type { ModelData, PinchBenchResult } from '~/data/models'
import { getMeasuredTaskCost, getTaskCost, hasAnyCodingScore } from '~/utils/modelScoring'
import { toPinchBenchModels } from '~/utils/pinchBenchModels'

export function useModels() {
  // State
  const modelsData = ref<ModelData[]>([])
  const pinchBenchData = ref<PinchBenchResult[]>([])
  const metaData = ref<{ source: string; updatedAt: string; totalModels: number } | null>(null)
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  // Computed: models with known task cost. Zero is a valid free price.
  const modelsWithCost = computed(() =>
    modelsData.value.filter(model => getTaskCost(model) != null)
  )

  // Computed: models without task cost. Free models are not missing a price.
  const modelsWithoutCost = computed(() =>
    modelsData.value.filter(model => getTaskCost(model) == null)
  )

  const modelsWithMeasuredCost = computed(() =>
    modelsData.value.filter(model => getMeasuredTaskCost(model) != null)
  )

  const modelsWithCodingScore = computed(() =>
    modelsData.value.filter(hasAnyCodingScore)
  )

  // Proxy task costs (AA Intelligence Index cost) exist only for models with
  // an index - those are the only ones the price scraper can fill in.
  const hasProxyTaskCost = (model: ModelData): boolean =>
    model.aaIntelligenceCostPerTask != null || model.costPerTask != null

  const modelsWithProxyCost = computed(() =>
    modelsData.value.filter(hasProxyTaskCost)
  )

  const modelsWithoutProxyCost = computed(() =>
    modelsData.value.filter(model => model.intelligenceIndex != null && !hasProxyTaskCost(model))
  )

  const modelsWithEstimatedCost = computed(() =>
    modelsData.value.filter(model => model.estimatedCostPerTask != null)
  )

  const modelsWithoutPrices = computed(() =>
    modelsData.value.filter(model => model.inputPricePerM == null && model.outputPricePerM == null)
  )

  // Computed: total in database
  const totalInDb = computed(() => modelsData.value.length)

  // Fetch models from API
  async function fetchModels() {
    isLoading.value = true
    error.value = null
    try {
      const data = await $fetch<{
        source: string
        updatedAt: string
        totalModels: number
        models: ModelData[]
        pinchBench?: PinchBenchResult[]
      }>('/api/models')

      if (!Array.isArray(data.models)) {
        throw new Error('Invalid models response')
      }

      modelsData.value = data.models
      pinchBenchData.value = Array.isArray(data.pinchBench) ? data.pinchBench : []
      metaData.value = {
        source: data.source || 'artificialanalysis.ai',
        updatedAt: data.updatedAt,
        totalModels: data.totalModels
      }
    } catch (e: unknown) {
      error.value = e instanceof Error ? e.message : 'Failed to load models'
      console.error('Failed to fetch models:', e)
    } finally {
      isLoading.value = false
    }
  }

  // The PinchBench measurements as model rows. They are their own list: a
  // PinchBench run is not an Artificial Analysis model.
  const pinchBenchModels = computed<ModelData[]>(() =>
    toPinchBenchModels(pinchBenchData.value, modelsData.value)
  )

  // Get stats from API
  async function getStats() {
    return await $fetch<{
      aaTotal: number
      dbTotal: number
      withPrices: number
      withMeasuredCodingCost: number
      withProxyCost: number
      needsImport: boolean
    }>('/api/models/stats')
  }

  return {
    modelsData,
    pinchBenchData,
    pinchBenchModels,
    metaData,
    isLoading,
    error,
    modelsWithCost,
    modelsWithoutCost,
    modelsWithMeasuredCost,
    modelsWithCodingScore,
    modelsWithProxyCost,
    modelsWithoutProxyCost,
    modelsWithEstimatedCost,
    modelsWithoutPrices,
    totalInDb,
    fetchModels,
    getStats
  }
}
