<script setup lang="ts">
import type { FluxStatus } from '~/types'
import { collectFluxIssues } from '#shared/utils/fluxIssues'

const { data, pending, refresh } = await useAsyncData<FluxStatus>('flux-status', () => $fetch('/api/flux-status'), {
  server: false,
  default: () => ({
    controllers: [],
    sources: [],
    kustomizations: [],
    helmReleases: [],
    summary: {
      controllersReady: 0,
      controllersTotal: 0,
      sourcesReady: 0,
      sourcesTotal: 0,
      kustomizationsReady: 0,
      kustomizationsTotal: 0,
      helmReleasesReady: 0,
      helmReleasesTotal: 0
    }
  })
})

// Refresh every 30 seconds on client
const refreshInterval = ref<ReturnType<typeof setInterval> | null>(null)
const lastFetched = ref<Date>(new Date())
const isRefreshing = ref(false)

async function refreshStatus() {
  isRefreshing.value = true

  try {
    await refresh()
    lastFetched.value = new Date()
  } catch (error) {
    console.error('Failed to refresh Flux status:', error)
  } finally {
    isRefreshing.value = false
  }
}

onMounted(() => {
  refreshInterval.value = setInterval(refreshStatus, 30000)
})

onUnmounted(() => {
  if (refreshInterval.value) {
    clearInterval(refreshInterval.value)
  }
})

const summary = computed(() => data.value?.summary)
const issues = computed(() => collectFluxIssues(data.value ?? null))

const hasIssues = computed(() => issues.value.length > 0)
const hasErrors = computed(() => issues.value.some(issue => issue.status === 'NotReady'))

const allHealthy = computed(() => {
  if (pending.value || !data.value || !summary.value) return false
  return (
    summary.value.controllersReady === summary.value.controllersTotal
    && summary.value.sourcesReady === summary.value.sourcesTotal
    && summary.value.kustomizationsReady === summary.value.kustomizationsTotal
    && summary.value.helmReleasesReady === summary.value.helmReleasesTotal
  )
})

const isLoading = pending
// API:t flaggar själv när svaret är mockdata (kubectl-anropet föll). Tidigare
// gissade vyn genom att jämföra kontrollernamn mot mockens - vilket slog fel när
// kontrollerna fick sina riktiga namn.
const isMockData = computed(() => data.value?.mock === true)

const groups = computed(() => {
  const counts = summary.value
  if (!counts) return []
  return [
    { label: 'Kontroller', ready: counts.controllersReady, total: counts.controllersTotal },
    { label: 'Källor', ready: counts.sourcesReady, total: counts.sourcesTotal },
    { label: 'Kustomizationer', ready: counts.kustomizationsReady, total: counts.kustomizationsTotal },
    { label: 'HelmReleases', ready: counts.helmReleasesReady, total: counts.helmReleasesTotal }
  ]
})

// Format time since last fetch
const timeSinceLastFetch = computed(() => {
  const seconds = Math.floor((Date.now() - lastFetched.value.getTime()) / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m`
})

// Update the display every second
const updateInterval = ref<ReturnType<typeof setInterval> | null>(null)

onMounted(() => {
  updateInterval.value = setInterval(() => {
    // Force reactivity update for the time display
    lastFetched.value = new Date(lastFetched.value.getTime())
  }, 1000)
})

onUnmounted(() => {
  if (updateInterval.value) {
    clearInterval(updateInterval.value)
  }
})
</script>

<template>
  <UCard
    class="flux-status-card"
    :ui="{ root: 'flex h-full min-h-0 flex-col', header: 'px-3 py-1.5', body: 'min-h-0 flex-1 overflow-y-auto p-0 sm:p-0' }"
  >
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 min-w-0">
          <UIcon name="i-lucide-git-fork" class="size-4 text-primary shrink-0" />
          <span class="text-sm font-medium truncate">Flux GitOps</span>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <template v-if="isLoading">
            <UBadge color="neutral" variant="subtle" size="xs">
              <UIcon name="i-lucide-loader" class="size-3 mr-1 animate-spin" />
              Loading...
            </UBadge>
          </template>

          <template v-else-if="isMockData">
            <UBadge color="warning" variant="subtle" size="xs">
              <UIcon name="i-lucide-database" class="size-3 mr-1" />
              Demo data
            </UBadge>
          </template>

          <template v-else-if="allHealthy">
            <UBadge color="success" variant="subtle" size="xs">
              <UIcon name="i-lucide-check-circle" class="size-3 mr-1" />
              All synced
            </UBadge>
          </template>

          <template v-else-if="hasErrors">
            <UBadge color="error" variant="subtle" size="xs">
              <UIcon name="i-lucide-alert-circle" class="size-3 mr-1" />
              {{ issues.length }} issue{{ issues.length === 1 ? '' : 's' }}
            </UBadge>
          </template>

          <template v-else-if="hasIssues">
            <UBadge color="info" variant="subtle" size="xs">
              <UIcon name="i-lucide-loader" class="size-3 mr-1 animate-spin" />
              {{ issues.length }} progressing
            </UBadge>
          </template>

          <UBadge color="neutral" variant="subtle" size="xs">
            <UIcon name="i-lucide-clock" class="size-3 mr-1" />
            {{ timeSinceLastFetch }}
          </UBadge>

          <UButton
            variant="ghost"
            size="xs"
            square
            :loading="isRefreshing"
            aria-label="Uppdatera Flux-status"
            @click="refreshStatus"
          >
            <UIcon name="i-lucide-refresh-cw" class="size-3.5" />
          </UButton>
        </div>
      </div>
    </template>

    <!-- Demo-läge: kubectl-anropet i API:t misslyckades. -->
    <div v-if="isMockData" class="flex items-start gap-1.5 px-3 py-2 text-xs text-warning">
      <UIcon name="i-lucide-triangle-alert" class="size-3.5 shrink-0 mt-0.5" />
      <span>Flux-statusen är demo-data - kubectl-anropet i API:t misslyckades.</span>
    </div>

    <!-- Issues List -->
    <div v-else-if="hasIssues" class="divide-y divide-default">
      <div
        v-for="(issue, index) in issues"
        :key="`${issue.kind}-${issue.name}-${issue.namespace}-${index}`"
        :class="issue.status === 'NotReady' ? 'bg-error/5' : 'bg-info/5'"
      >
        <div class="flex items-start justify-between gap-2 px-3 py-1.5">
          <div class="flex items-start gap-1.5 min-w-0">
            <UIcon
              :name="issue.status === 'NotReady' ? 'i-lucide-alert-triangle' : 'i-lucide-loader-circle'"
              :class="issue.status === 'NotReady' ? 'text-error' : 'text-info animate-spin'"
              class="size-3.5 mt-0.5 shrink-0"
            />
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1">
                <span class="font-mono text-xs font-medium truncate">{{ issue.name }}</span>
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{ issue.kind }}
                </UBadge>
                <span class="text-[11px] text-muted">{{ issue.namespace }}</span>
              </div>
              <p
                v-if="issue.message"
                class="text-[11px] mt-0.5 break-words leading-tight"
                :class="issue.status === 'NotReady' ? 'text-error' : 'text-info'"
              >
                {{ issue.message }}
              </p>
            </div>
          </div>
          <UBadge
            :color="issue.status === 'NotReady' ? 'error' : 'info'"
            variant="subtle"
            size="xs"
            class="shrink-0"
          >
            {{ issue.status }}
          </UBadge>
        </div>
      </div>
    </div>

    <!-- Allt friskt: visa bara räknarna, inte en stor tom yta. -->
    <div
      v-else-if="!isLoading && groups.length"
      class="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5 text-[11px] leading-tight"
    >
      <span class="inline-flex items-center gap-1 text-success">
        <UIcon name="i-lucide-check-circle" class="size-3.5 shrink-0" />
        Alla resurser redo
      </span>
      <span
        v-for="group in groups"
        :key="group.label"
        class="text-muted whitespace-nowrap"
      >
        {{ group.label }}
        <span class="font-mono text-default">{{ group.ready }}/{{ group.total }}</span>
      </span>
    </div>

  </UCard>
</template>
