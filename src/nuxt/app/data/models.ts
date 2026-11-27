import {
  getBenchmarkCostPerAttempt,
  getBenchmarkRankingMetric,
  getBenchmarkScore
} from '~/utils/modelScoring'

export interface ModelData {
  id: string
  slug?: string
  name: string
  provider: string
  providerLogo: string
  intelligenceIndex: number | null
  /** Legacy Artificial Analysis Coding Index, retained for source transparency. */
  codingIndex?: number | null
  /** Terminal-Bench 4.0 score, on a 0-100 scale. */
  terminalBenchScore?: number | null
  /** Terminal-Bench 4.1 score, on a 0-100 scale. */
  terminalBench41Score?: number | null
  /** Terminal-Bench 4.1 cost per attempt. */
  terminalBench41CostPerTask?: number | null
  /** Terminal-Bench 4.1 cost per successful task. */
  terminalBench41CostPerSuccessfulTask?: number | null
  /** DeepSWE v1.1 pass rate, on a 0-100 scale. */
  deepSweScore?: number | null
  /** Agent harness DeepSWE used for the run, e.g. mini-swe-agent. */
  deepSweHarness?: string | null
  /** Reasoning effort of the DeepSWE measurement. */
  deepSweReasoningEffort?: string | null
  /** Lower bound of DeepSWE's 95% run-to-run confidence interval, in percent. */
  deepSweCiLow?: number | null
  /** Upper bound of DeepSWE's 95% run-to-run confidence interval, in percent. */
  deepSweCiHigh?: number | null
  /** Number of repeated benchmark passes behind the interval. */
  deepSweRuns?: number | null
  /** pass@4: tasks solved by at least one of four attempts, in percent. */
  deepSwePassAt4?: number | null
  /** Tasks that were attempted in the DeepSWE run. */
  deepSweTasksAttempted?: number | null
  /** Attempts that passed. */
  deepSwePassedAttempts?: number | null
  /** Total scored attempts. */
  deepSweAttempts?: number | null
  /** Mean input tokens per attempt. */
  deepSweMeanInputTokens?: number | null
  /** Mean input tokens that were not served from the prompt cache. */
  deepSweMeanUncachedInputTokens?: number | null
  /** Mean input tokens served from the prompt cache. */
  deepSweMeanCacheReadTokens?: number | null
  /** Mean tokens written to the prompt cache. */
  deepSweMeanCacheWriteTokens?: number | null
  /** Mean output tokens per attempt. */
  deepSweMeanOutputTokens?: number | null
  /** Mean reasoning tokens per attempt. */
  deepSweMeanReasoningTokens?: number | null
  /** Median number of agent steps per task. */
  deepSweMedianAgentSteps?: number | null
  /** Mean wall-clock time per task, in seconds. */
  deepSweMeanDurationSeconds?: number | null
  /** BenchLM Coding score, matched by canonical model name. */
  benchLmCodingScore?: number | null
  /** BenchLM evidence label, e.g. supported or estimated. */
  benchLmEvidenceStatus?: string | null
  /** BenchLM row used for the score, when available. */
  benchLmModelName?: string | null
  /** exact configuration match or base-family fallback. */
  benchLmMatchType?: 'exact' | 'family' | null
  /** API-provided effective cost classification. */
  costSource?: 'measured-coding' | 'proxy' | 'unknown'
  /** Measured coding-agent benchmark cost (Terminal-Bench/DeepSWE average or single source). */
  codingAgentCostPerTask?: number | null
  /** Raw measured Terminal-Bench 4.0 cost per attempt/task. */
  terminalBenchCostPerTask?: number | null
  /** Raw measured DeepSWE v1.1 cost per attempt/task. */
  deepSweCostPerTask?: number | null
  /** Terminal-Bench cost per successful task. */
  terminalBenchCostPerSuccessfulTask?: number | null
  /** DeepSWE cost per successful task. */
  deepSweCostPerSuccessfulTask?: number | null
  /** Average available benchmark cost per successful task. */
  codingAgentCostPerSuccessfulTask?: number | null
  /** AA Coding Agent Index score (0-100). Primary source for coding value. */
  aaCodingAgentIndex?: number | null
  /** AA Coding Agent Index cost per task in USD. Primary cost source. */
  aaCodingAgentCostPerTask?: number | null
  /** Agent that produced the Coding Agent Index measurement. */
  aaCodingAgentName?: string | null
  /** Estimated cost per attempt from token prices and a reference token profile. */
  estimatedCostPerTask?: number | null
  /** Measured AA Intelligence Index task cost. */
  aaIntelligenceCostPerTask?: number | null
  /** Legacy/effective cost field retained for older seeded rows. */
  costPerTask: number | null
  inputPricePerM: number | null
  outputPricePerM: number | null
  /** Price per million cached (replayed) input tokens, when published. */
  cacheHitPricePerM?: number | null
  /** Price per million tokens written to the prompt cache, when published. */
  cacheWritePricePerM?: number | null
  category: 'frontier' | 'high' | 'mid' | 'budget' | null
  strengths: string[]
  contextWindow: string
  openWeights: boolean
  notes?: string
  speed?: number | null       // tokens per second
  latency?: number | null      // time to first token in seconds
  /** PinchBench 2.0.0 pass rate: tasks with full marks, in percent. */
  pinchBenchPassRate?: number | null
  /** PinchBench's own mean task score, in percent. */
  pinchBenchMeanScore?: number | null
  /** Lower bound of the 95% Wilson interval on the PinchBench pass rate. */
  pinchBenchCiLow?: number | null
  /** Upper bound of the 95% Wilson interval on the PinchBench pass rate. */
  pinchBenchCiHigh?: number | null
  /** PinchBench cost per attempt, in USD. */
  pinchBenchCostPerTask?: number | null
  /** PinchBench cost per solved task, in USD. */
  pinchBenchCostPerSuccessfulTask?: number | null
  /** Total cost of the PinchBench runs behind the measurement, in USD. */
  pinchBenchTotalCost?: number | null
  /** Tasks attempted in the PinchBench runs. */
  pinchBenchTasksAttempted?: number | null
  /** Tasks with full marks in the PinchBench runs. */
  pinchBenchTasksSolved?: number | null
  /** Official PinchBench runs behind the measurement. */
  pinchBenchRuns?: number | null
  /** Tasks that hit the time limit in the PinchBench runs. */
  pinchBenchTimeouts?: number | null
  /** The agent harness behind the PinchBench measurement. */
  pinchBenchHarness?: string | null
  /** The PinchBench benchmark version of the measurement. */
  pinchBenchVersion?: string | null
  /** The PinchBench model id, e.g. "anthropic/claude-opus-4.8". */
  pinchBenchModel?: string | null
  /** The OpenClaw versions the PinchBench runs used. */
  pinchBenchOpenclawVersions?: string[] | null
}

/**
 * One PinchBench measurement, as the API returns it.
 *
 * The measurements live in their own list: they are not Artificial Analysis
 * models, and merging them into the catalog would mix two sources.
 */
export interface PinchBenchResult {
  model: string
  label: string
  provider: string | null
  benchmarkVersion: string
  harness: string
  openclawVersions: string[]
  runs: number
  tasksAttempted: number
  tasksSolved: number
  timeouts: number
  passRate: number
  meanScore: number
  ciLow: number
  ciHigh: number
  totalCostUsd: number | null
  costPerAttempt: number | null
  costPerSolvedTask: number | null
  matchedSlug: string | null
  matchType: string | null
  latestSubmissionAt: string | null
}

// Data baserad på Artificial Analysis Intelligence Index och kostnadsjämförelser
// Uppdaterad December 2025 - Källa: artificialanalysis.ai
export const modelsData: ModelData[] = [
  // Frontier Models - Högsta intelligens
  {
    id: 'claude-fable-5.1-max',
    name: 'Claude Fable 5.1 (max with fallback)',
    provider: 'Anthropic',
    providerLogo: 'anthropic',
    intelligenceIndex: 53,
    costPerTask: 2.15,
    inputPricePerM: 15,
    outputPricePerM: 75,
    category: 'frontier',
    strengths: ['Reasoning', 'Code', 'Analysis', 'Long context'],
    contextWindow: '200K',
    openWeights: false,
    notes: 'Top intelligence score among evaluated models'
  },
  {
    id: 'claude-fable-5.1-xhigh',
    name: 'Claude Fable 5.1 (xhigh with fallback)',
    provider: 'Anthropic',
    providerLogo: 'anthropic',
    intelligenceIndex: 52,
    costPerTask: 1.85,
    inputPricePerM: 15,
    outputPricePerM: 75,
    category: 'frontier',
    strengths: ['Reasoning', 'Code', 'Analysis'],
    contextWindow: '200K',
    openWeights: false
  },
  {
    id: 'gpt-6-astra-max',
    name: 'GPT-6 Astra (max)',
    provider: 'OpenAI',
    providerLogo: 'openai',
    intelligenceIndex: 51,
    costPerTask: 1.95,
    inputPricePerM: 12,
    outputPricePerM: 60,
    category: 'frontier',
    strengths: ['General', 'Reasoning', 'Code'],
    contextWindow: '256K',
    openWeights: false
  },
  {
    id: 'gpt-6-astra-xhigh',
    name: 'GPT-6 Astra (xhigh)',
    provider: 'OpenAI',
    providerLogo: 'openai',
    intelligenceIndex: 50,
    costPerTask: 1.65,
    inputPricePerM: 12,
    outputPricePerM: 60,
    category: 'frontier',
    strengths: ['General', 'Reasoning', 'Code'],
    contextWindow: '256K',
    openWeights: false
  },
  {
    id: 'gemini-3-ultra',
    name: 'Gemini 3 Ultra',
    provider: 'Google',
    providerLogo: 'google',
    intelligenceIndex: 48,
    costPerTask: 1.45,
    inputPricePerM: 10.5,
    outputPricePerM: 52.5,
    category: 'frontier',
    strengths: ['Multimodal', 'Long context', 'Speed'],
    contextWindow: '1M',
    openWeights: false
  },

  // High-tier models - Bra balans
  {
    id: 'claude-sonnet-4',
    name: 'Claude Sonnet 4',
    provider: 'Anthropic',
    providerLogo: 'anthropic',
    intelligenceIndex: 57,
    costPerTask: 0.85,
    inputPricePerM: 3,
    outputPricePerM: 15,
    category: 'high',
    strengths: ['Coding', 'Agentic', 'Analysis'],
    contextWindow: '200K',
    openWeights: false
  },
  {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    provider: 'Google',
    providerLogo: 'google',
    intelligenceIndex: 60,
    costPerTask: 1.25,
    inputPricePerM: 5,
    outputPricePerM: 25,
    category: 'high',
    strengths: ['Multimodal', 'Long context', 'Code'],
    contextWindow: '1M',
    openWeights: false
  },
  {
    id: 'gpt-4.5-thinking',
    name: 'GPT-5 Thinking',
    provider: 'OpenAI',
    providerLogo: 'openai',
    intelligenceIndex: 67,
    costPerTask: 2.50,
    inputPricePerM: 15,
    outputPricePerM: 75,
    category: 'high',
    strengths: ['Deep reasoning', 'Code', 'Math'],
    contextWindow: '128K',
    openWeights: false,
    notes: 'Highest intelligence but premium cost'
  },
  {
    id: 'deepseek-v3',
    name: 'DeepSeek V3',
    provider: 'DeepSeek',
    providerLogo: 'deepseek',
    intelligenceIndex: 45,
    costPerTask: 0.15,
    inputPricePerM: 0.5,
    outputPricePerM: 1.1,
    category: 'high',
    strengths: ['Math', 'Coding', 'Cost efficiency'],
    contextWindow: '128K',
    openWeights: true
  },

  // Mid-tier - Bästa värde
  {
    id: 'qwen3-coder-480b',
    name: 'Qwen3 Coder (480B)',
    provider: 'Alibaba',
    providerLogo: 'qwen',
    intelligenceIndex: 42,
    costPerTask: 0.08,
    inputPricePerM: 0.3,
    outputPricePerM: 1.2,
    category: 'mid',
    strengths: ['Code generation', 'Cost efficiency'],
    contextWindow: '128K',
    openWeights: true,
    notes: 'Excellent value for coding tasks'
  },
  {
    id: 'glm-4.5',
    name: 'GLM-4.5',
    provider: 'Zhipu AI',
    providerLogo: 'zhipu',
    intelligenceIndex: 49,
    costPerTask: 0.25,
    inputPricePerM: 0.8,
    outputPricePerM: 1.6,
    category: 'mid',
    strengths: ['General', 'Chinese', 'Cost efficiency'],
    contextWindow: '1M',
    openWeights: true
  },
  {
    id: 'deepseek-r1',
    name: 'DeepSeek R1',
    provider: 'DeepSeek',
    providerLogo: 'deepseek',
    intelligenceIndex: 47,
    costPerTask: 0.18,
    inputPricePerM: 0.55,
    outputPricePerM: 2.19,
    category: 'mid',
    strengths: ['Reasoning', 'Math', 'Coding'],
    contextWindow: '128K',
    openWeights: true
  },
  {
    id: 'gpt-4o',
    name: 'GPT-4o',
    provider: 'OpenAI',
    providerLogo: 'openai',
    intelligenceIndex: 43,
    costPerTask: 0.45,
    inputPricePerM: 2.5,
    outputPricePerM: 10,
    category: 'mid',
    strengths: ['General', 'Multimodal'],
    contextWindow: '128K',
    openWeights: false
  },
  {
    id: 'claude-3.7-sonnet',
    name: 'Claude 3.7 Sonnet',
    provider: 'Anthropic',
    providerLogo: 'anthropic',
    intelligenceIndex: 44,
    costPerTask: 0.38,
    inputPricePerM: 3,
    outputPricePerM: 15,
    category: 'mid',
    strengths: ['Code', 'Analysis', 'Extended thinking'],
    contextWindow: '200K',
    openWeights: false
  },

  // Budget - Högsta värde per dollar
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    provider: 'Google',
    providerLogo: 'google',
    intelligenceIndex: 32,
    costPerTask: 0.02,
    inputPricePerM: 0.075,
    outputPricePerM: 0.3,
    category: 'budget',
    strengths: ['Speed', 'Cost efficiency', 'High volume'],
    contextWindow: '1M',
    openWeights: false,
    notes: 'Fastest response time at lowest cost'
  },
  {
    id: 'gemini-2.5-flash-lite',
    name: 'Gemini 2.5 Flash-Lite',
    provider: 'Google',
    providerLogo: 'google',
    intelligenceIndex: 30,
    costPerTask: 0.015,
    inputPricePerM: 0.0375,
    outputPricePerM: 0.15,
    category: 'budget',
    strengths: ['Speed', 'Cost efficiency'],
    contextWindow: '1M',
    openWeights: false,
    notes: 'Best cost per task'
  },
  {
    id: 'north-mini-code',
    name: 'North Mini Code',
    provider: 'Cohere',
    providerLogo: 'cohere',
    intelligenceIndex: 28,
    costPerTask: 0.01,
    inputPricePerM: 0.02,
    outputPricePerM: 0.08,
    category: 'budget',
    strengths: ['Code', 'Speed', 'Low latency'],
    contextWindow: '32K',
    openWeights: false,
    notes: 'Lowest latency among budget options'
  },
  {
    id: 'gemma-3-27b',
    name: 'Gemma 3 27B',
    provider: 'Google',
    providerLogo: 'google',
    intelligenceIndex: 35,
    costPerTask: 0.03,
    inputPricePerM: 0.1,
    outputPricePerM: 0.4,
    category: 'budget',
    strengths: ['Open weights', 'Cost efficiency'],
    contextWindow: '128K',
    openWeights: true
  },
  {
    id: 'devstral-2',
    name: 'Devstral 2',
    provider: 'Mistral',
    providerLogo: 'mistral',
    intelligenceIndex: 38,
    costPerTask: 0,
    inputPricePerM: 0,
    outputPricePerM: 0,
    category: 'budget',
    strengths: ['Code', 'Open weights', 'Free'],
    contextWindow: '128K',
    openWeights: true,
    notes: 'Open weights - no API cost'
  },
  {
    id: 'granite-4.2-3b',
    name: 'Granite 4.2 3B',
    provider: 'IBM',
    providerLogo: 'ibm',
    intelligenceIndex: 25,
    costPerTask: 0.008,
    inputPricePerM: 0.025,
    outputPricePerM: 0.1,
    category: 'budget',
    strengths: ['Speed', 'Low latency', 'Enterprise'],
    contextWindow: '128K',
    openWeights: true
  },
  {
    id: 'qwen-2.5-coder-32b',
    name: 'Qwen 2.5 Coder 32B',
    provider: 'Alibaba',
    providerLogo: 'qwen',
    intelligenceIndex: 36,
    costPerTask: 0.05,
    inputPricePerM: 0.2,
    outputPricePerM: 0.8,
    category: 'budget',
    strengths: ['Code', 'Open weights', 'Self-host'],
    contextWindow: '128K',
    openWeights: true
  },
  {
    id: 'llama-4-scout',
    name: 'Llama 4 Scout',
    provider: 'Meta',
    providerLogo: 'meta',
    intelligenceIndex: 40,
    costPerTask: 0.12,
    inputPricePerM: 0.5,
    outputPricePerM: 2,
    category: 'budget',
    strengths: ['Open weights', 'General'],
    contextWindow: '10M',
    openWeights: true
  },
  {
    id: 'mercury-2',
    name: 'Mercury 2',
    provider: 'Inception Labs',
    providerLogo: 'inception',
    intelligenceIndex: 35,
    costPerTask: 0.04,
    inputPricePerM: 0.15,
    outputPricePerM: 0.6,
    category: 'budget',
    strengths: ['Speed (610 t/s)', 'Cost efficiency'],
    contextWindow: '128K',
    openWeights: false,
    notes: 'Second fastest model overall'
  },
  {
    id: 'celeris-1',
    name: 'Celeris-1',
    provider: 'Celeris',
    providerLogo: 'celeris',
    intelligenceIndex: 22,
    costPerTask: 0.008,
    inputPricePerM: 0.03,
    outputPricePerM: 0.12,
    category: 'budget',
    strengths: ['Speed (1463 t/s)', 'Lowest cost'],
    contextWindow: '128K',
    openWeights: false,
    notes: 'Fastest model at lowest cost'
  }
]

// Legacy exports retained for callers of the static fallback data. These
// calculations use only the AA Coding Agent score/cost pair and never combine
// a score from one benchmark with a cost from another.
export const modelsWithValue = modelsData.map((model) => ({
  ...model,
  codingValue: getBenchmarkRankingMetric(model, 'aa-coding-agent')?.value ?? null
}))

export const bestCodingValueModels = modelsWithValue
  .filter(model => model.codingValue !== null)
  .sort((a, b) => (b.codingValue ?? -Infinity) - (a.codingValue ?? -Infinity))

export const bestValueModels = bestCodingValueModels

export const topCodingModels = [...modelsData]
  .filter(model => getBenchmarkScore(model, 'aa-coding-agent') !== null)
  .sort((a, b) =>
    (getBenchmarkScore(b, 'aa-coding-agent') ?? -Infinity) -
    (getBenchmarkScore(a, 'aa-coding-agent') ?? -Infinity)
  )

export const topIntelligenceModels = [...modelsData]
  .filter(model => (model.intelligenceIndex ?? 0) >= 40)
  .sort((a, b) => (b.intelligenceIndex ?? 0) - (a.intelligenceIndex ?? 0))

export const lowestCostModels = [...modelsData]
  .filter(model => getBenchmarkCostPerAttempt(model, 'aa-coding-agent') !== null)
  .sort((a, b) =>
    (getBenchmarkCostPerAttempt(a, 'aa-coding-agent') ?? Infinity) -
    (getBenchmarkCostPerAttempt(b, 'aa-coding-agent') ?? Infinity)
  )

export const paretoOptimalModels = modelsData.filter((model) => {
  const modelCost = getBenchmarkCostPerAttempt(model, 'aa-coding-agent')
  const modelCodingScore = getBenchmarkScore(model, 'aa-coding-agent')
  if (modelCost === null || modelCodingScore === null) return false

  return !modelsData.some((other) => {
    const otherCost = getBenchmarkCostPerAttempt(other, 'aa-coding-agent')
    const otherCodingScore = getBenchmarkScore(other, 'aa-coding-agent')
    if (otherCost === null || otherCodingScore === null) return false

    return otherCost <= modelCost &&
      otherCodingScore >= modelCodingScore &&
      (otherCost < modelCost || otherCodingScore > modelCodingScore)
  })
}).sort((a, b) =>
  (getBenchmarkScore(b, 'aa-coding-agent') ?? -Infinity) -
  (getBenchmarkScore(a, 'aa-coding-agent') ?? -Infinity)
)

export const providerLogos: Record<string, string> = {
  anthropic: 'i-logos-anthropic',
  openai: 'i-logos-openai',
  google: 'i-logos-google',
  deepseek: 'i-simple-icons-deepseek',
  qwen: 'i-simple-icons-alibaba',
  zhipu: 'i-simple-icons-zhipuai',
  cohere: 'i-logos-cohere',
  meta: 'i-logos-meta',
  mistral: 'i-logos-mistral',
  ibm: 'i-logos-ibm',
  inception: 'i-simple-icons-inception-labs',
  celeris: 'i-simple-icons-celeris'
}
