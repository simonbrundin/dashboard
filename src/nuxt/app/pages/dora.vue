<script setup lang="ts">
import type { DoraApplicationMetrics, DoraOverview, DoraPerformance } from '#shared/types/dora'

useHead({
  title: 'DORA | Dashboard',
  meta: [
    {
      name: 'description',
      content: 'DORA-mått för leveranskedjan: deploymentfrekvens, lead time, change failure rate och MTTR.',
    },
  ],
})

const { data, error, status, refresh } = await useFetch<DoraOverview>('/api/dora', {
  lazy: true,
  // Vyn visar bara de fem senaste per app - resten behövs bara för måtten
  // som API:t redan räknat fram. Håller nere SSR-payloaden.
  transform: overview => ({
    ...overview,
    applications: overview.applications.map(application => ({
      ...application,
      deployments: application.deployments.slice(0, 5),
    })),
  }),
})

const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})

const benchmarks = [
  {
    key: 'deploymentFrequency',
    label: 'Deploymentfrekvens',
    icon: 'i-lucide-rocket',
    levels: ['Elit ≥ 2/dag', 'Hög ≥ 1/vecka', 'Medel ≥ 1/månad', 'Låg < 1/månad'],
  },
  {
    key: 'leadTime',
    label: 'Lead time',
    icon: 'i-lucide-timer',
    levels: ['Elit < 1 timme', 'Hög < 1 vecka', 'Medel < 1 månad', 'Låg > 1 månad'],
  },
  {
    key: 'changeFailureRate',
    label: 'Change failure rate',
    icon: 'i-lucide-alert-triangle',
    levels: ['Elit 0–5 %', 'Hög 5–10 %', 'Medel 10–15 %', 'Låg > 15 %'],
  },
  {
    key: 'mttr',
    label: 'MTTR',
    icon: 'i-lucide-wrench',
    levels: ['Elit < 1 timme', 'Hög < 1 dag', 'Medel 1 dag – 1 vecka', 'Låg > 1 vecka'],
  },
]

const summary = computed(() => data.value?.summary)

function performanceColor(performance: DoraPerformance | null | undefined) {
  if (performance === 'Elite') return 'success'
  if (performance === 'High') return 'info'
  if (performance === 'Medium') return 'warning'
  if (performance === 'Low') return 'error'
  return 'neutral'
}

const performanceLabels: Record<DoraPerformance, string> = {
  Elite: 'Elit',
  High: 'Hög',
  Medium: 'Medel',
  Low: 'Låg',
}

function performanceLabel(performance: DoraPerformance | null | undefined) {
  return performance ? performanceLabels[performance] : 'Ingen data'
}

function statusColor(value: string) {
  if (value === 'Ready') return 'success'
  if (value === 'Progressing') return 'info'
  if (value === 'NotReady') return 'error'
  return 'neutral'
}

function formatDecimal(value: number) {
  return value.toFixed(1).replace('.', ',')
}

function formatFrequency(metric: DoraApplicationMetrics['deploymentFrequency']) {
  if (!metric.deployments) return '–'
  if (metric.perDay >= 1) return `${formatDecimal(metric.perDay)}/dag`
  const perWeek = metric.perDay * 7
  if (perWeek >= 1) return `${formatDecimal(perWeek)}/vecka`
  return `${formatDecimal(metric.perDay * 30)}/månad`
}

function formatDuration(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '–'
  if (seconds < 60) return `${Math.round(seconds)} s`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`
  if (seconds < 86400) {
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.round((seconds % 3600) / 60)
    return minutes ? `${hours} tim ${minutes} min` : `${hours} tim`
  }
  return `${formatDecimal(seconds / 86400)} dygn`
}

function formatPercent(rate: number | null | undefined) {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return '–'
  return `${rate.toFixed(1).replace('.', ',')} %`
}

function shortSha(sha?: string | null) {
  if (!sha) return '-'
  return sha.slice(0, 7)
}

function timeLabel(date?: string | null) {
  if (!date) return '-'
  const parsed = new Date(date)
  if (Number.isNaN(parsed.getTime())) return '-'

  if (!mounted.value) {
    return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  }

  const minutes = Math.floor((Date.now() - parsed.getTime()) / 60000)
  if (minutes < 60) return `${Math.max(0, minutes)} min sedan`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} tim sedan`
  const days = Math.floor(hours / 24)
  return `${days} ${days === 1 ? 'dag' : 'dagar'} sedan`
}

const summaryCards = computed(() => {
  const metrics = summary.value
  if (!metrics) return []
  return [
    {
      key: 'deploymentFrequency',
      label: 'Deploymentfrekvens',
      icon: 'i-lucide-rocket',
      value: formatFrequency(metrics.deploymentFrequency),
      detail: `${metrics.deploymentFrequency.deployments} deployments · senaste ${data.value?.windowDays ?? 30} dagarna`,
      performance: metrics.deploymentFrequency.performance,
    },
    {
      key: 'leadTime',
      label: 'Lead time',
      icon: 'i-lucide-timer',
      value: formatDuration(metrics.leadTime.medianSeconds),
      detail: `Median · ${metrics.leadTime.samples} mätpunkter`,
      performance: metrics.leadTime.performance,
    },
    {
      key: 'changeFailureRate',
      label: 'Change failure rate',
      icon: 'i-lucide-alert-triangle',
      value: formatPercent(metrics.changeFailureRate.ratePercent),
      detail: `${metrics.changeFailureRate.failed} av ${metrics.changeFailureRate.total} deployments`,
      performance: metrics.changeFailureRate.performance,
    },
    {
      key: 'mttr',
      label: 'MTTR',
      icon: 'i-lucide-wrench',
      value: formatDuration(metrics.mttr.medianSeconds),
      detail: `Median · ${metrics.mttr.resolved} återställda${metrics.mttr.ongoing ? ` · ${metrics.mttr.ongoing} pågående` : ''}`,
      performance: metrics.mttr.performance,
    },
  ]
})
</script>

<template>
  <UDashboardPanel id="dora">
    <template #header>
      <UDashboardNavbar title="DORA">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="ghost"
            :loading="status === 'pending'"
            @click="refresh()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="error" class="flex flex-col items-center justify-center py-12 gap-4">
        <UIcon name="i-lucide-alert-circle" class="size-12 text-error" />
        <p class="text-muted">
          Kunde inte hämta DORA-måtten
        </p>
        <p class="text-sm text-muted">
          {{ error.message }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-8">
        <p class="text-sm text-muted">
          De fyra DORA-måtten för varje applikation som deployas av Flux, baserat på de senaste
          {{ data?.windowDays ?? 30 }} dagarna av produktionsändringar. Deployments är commits som ändrar
          kustomizationens produktionskatalog och kopplas till sin GitHub-PR och källcommit. Misslyckade deployments
          och återställningar kommer från Flux health-check/reconciliation-fel och revert-commits.
        </p>

        <div
          v-if="data?.errors?.length"
          class="p-4 rounded-lg border border-warning/40 bg-warning/5 text-sm"
        >
          <p class="font-medium mb-1">
            Vissa källor kunde inte läsas
          </p>
          <ul class="list-disc pl-5 text-muted">
            <li v-for="message in data.errors" :key="message">
              {{ message }}
            </li>
          </ul>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          <div
            v-for="card in summaryCards"
            :key="card.key"
            class="flex flex-col gap-3 p-4 rounded-lg border border-default"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="flex items-center gap-2 min-w-0">
                <UIcon :name="card.icon" class="size-5 text-muted shrink-0" />
                <p class="text-sm text-muted truncate">
                  {{ card.label }}
                </p>
              </div>
              <UBadge
                :label="performanceLabel(card.performance)"
                size="xs"
                :color="performanceColor(card.performance)"
                variant="subtle"
              />
            </div>
            <p class="text-2xl font-semibold leading-none">
              {{ card.value }}
            </p>
            <p class="text-xs text-muted">
              {{ card.detail }}
            </p>
          </div>
        </div>

        <section>
          <h2 class="text-lg font-medium mb-1">
            Applikationer
          </h2>
          <p class="text-sm text-muted mb-3">
            Ett kort per applikation med dess fyra DORA-mått och produktionsdeployments.
          </p>

          <div class="space-y-3">
            <div
              v-for="application in data?.applications ?? []"
              :key="application.name"
              class="p-4 rounded-lg border border-default"
            >
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="font-medium truncate">
                      {{ application.name }}
                    </span>
                    <UBadge
                      :label="application.status"
                      size="xs"
                      :color="statusColor(application.status)"
                      variant="subtle"
                    />
                  </div>
                  <p class="text-sm text-muted mt-1">
                    {{ application.repo ?? '-' }}
                    <template v-if="application.path">
                      · {{ application.path }}
                    </template>
                    · <span class="font-mono">{{ shortSha(application.commit) }}</span>
                  </p>
                </div>
              </div>

              <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
                <div class="p-3 rounded-md border border-default/70">
                  <p class="text-xs uppercase text-muted">
                    Deploymentfrekvens
                  </p>
                  <div class="flex items-center gap-2 mt-1">
                    <span class="text-lg font-semibold">
                      {{ formatFrequency(application.metrics.deploymentFrequency) }}
                    </span>
                    <UBadge
                      :label="performanceLabel(application.metrics.deploymentFrequency.performance)"
                      size="xs"
                      :color="performanceColor(application.metrics.deploymentFrequency.performance)"
                      variant="subtle"
                    />
                  </div>
                  <p class="text-xs text-muted mt-1">
                    {{ application.metrics.deploymentFrequency.deployments }} deployments
                  </p>
                </div>

                <div class="p-3 rounded-md border border-default/70">
                  <p class="text-xs uppercase text-muted">
                    Lead time
                  </p>
                  <div class="flex items-center gap-2 mt-1">
                    <span class="text-lg font-semibold">
                      {{ formatDuration(application.metrics.leadTime.medianSeconds) }}
                    </span>
                    <UBadge
                      :label="performanceLabel(application.metrics.leadTime.performance)"
                      size="xs"
                      :color="performanceColor(application.metrics.leadTime.performance)"
                      variant="subtle"
                    />
                  </div>
                  <p class="text-xs text-muted mt-1">
                    Median · {{ application.metrics.leadTime.samples }} mätpunkter
                  </p>
                </div>

                <div class="p-3 rounded-md border border-default/70">
                  <p class="text-xs uppercase text-muted">
                    Change failure rate
                  </p>
                  <div class="flex items-center gap-2 mt-1">
                    <span class="text-lg font-semibold">
                      {{ formatPercent(application.metrics.changeFailureRate.ratePercent) }}
                    </span>
                    <UBadge
                      :label="performanceLabel(application.metrics.changeFailureRate.performance)"
                      size="xs"
                      :color="performanceColor(application.metrics.changeFailureRate.performance)"
                      variant="subtle"
                    />
                  </div>
                  <p class="text-xs text-muted mt-1">
                    {{ application.metrics.changeFailureRate.failed }} av {{ application.metrics.changeFailureRate.total }} deployments
                  </p>
                </div>

                <div class="p-3 rounded-md border border-default/70">
                  <p class="text-xs uppercase text-muted">
                    MTTR
                  </p>
                  <div class="flex items-center gap-2 mt-1">
                    <span class="text-lg font-semibold">
                      {{ formatDuration(application.metrics.mttr.medianSeconds) }}
                    </span>
                    <UBadge
                      :label="performanceLabel(application.metrics.mttr.performance)"
                      size="xs"
                      :color="performanceColor(application.metrics.mttr.performance)"
                      variant="subtle"
                    />
                  </div>
                  <p class="text-xs text-muted mt-1">
                    {{ application.metrics.mttr.resolved }} återställda
                    <template v-if="application.metrics.mttr.ongoing">
                      · {{ application.metrics.mttr.ongoing }} pågående
                    </template>
                  </p>
                </div>
              </div>

              <div
                v-if="application.incidents.length"
                class="mt-4 p-3 rounded-md border border-error/30 bg-error/5"
              >
                <p class="text-xs uppercase text-muted mb-1">
                  Incidenter
                </p>
                <ul class="space-y-1">
                  <li
                    v-for="incident in application.incidents"
                    :key="`${incident.commit}-${incident.startedAt}`"
                    class="text-sm flex flex-wrap items-center gap-2"
                  >
                    <UBadge
                      :label="incident.ongoing ? 'Pågående' : incident.durationSeconds !== null ? 'Återställd' : 'Återhämtad'"
                      size="xs"
                      :color="incident.ongoing ? 'error' : 'warning'"
                      variant="subtle"
                    />
                    <span class="font-mono">{{ shortSha(incident.commit) }}</span>
                    <span class="text-muted truncate">{{ incident.message }}</span>
                    <span class="text-muted">
                      · {{ timeLabel(incident.startedAt) }}
                    </span>
                    <span v-if="!incident.ongoing && incident.durationSeconds !== null" class="text-muted">
                      · återställd efter {{ formatDuration(incident.durationSeconds) }}
                    </span>
                  </li>
                </ul>
              </div>

              <div class="mt-4">
                <p class="text-xs uppercase text-muted mb-1">
                  Senaste deployments
                </p>
                <p
                  v-if="!application.deployments.length"
                  class="text-sm text-muted"
                >
                  Inga produktionsdeployments i perioden.
                </p>
                <ul v-else class="space-y-1">
                  <li
                    v-for="deployment in application.deployments.slice(0, 5)"
                    :key="`${deployment.commit}-${deployment.deployedAt}`"
                    class="text-sm flex flex-wrap items-center gap-2"
                  >
                    <UBadge
                      :label="deployment.failed ? 'Misslyckad' : 'Lyckad'"
                      size="xs"
                      :color="deployment.failed ? 'error' : 'success'"
                      variant="subtle"
                    />
                    <a
                      v-if="deployment.htmlUrl"
                      :href="deployment.htmlUrl"
                      target="_blank"
                      class="font-mono text-highlighted hover:underline"
                    >
                      {{ shortSha(deployment.sourceCommit ?? deployment.commit) }}
                    </a>
                    <span v-else class="font-mono">{{ shortSha(deployment.sourceCommit ?? deployment.commit) }}</span>
                    <span class="text-muted truncate">{{ deployment.message }}</span>
                    <template v-if="deployment.prNumber">
                      <a
                        v-if="deployment.prUrl"
                        :href="deployment.prUrl"
                        target="_blank"
                        class="text-muted hover:underline"
                      >
                        PR #{{ deployment.prNumber }}
                      </a>
                      <span v-else class="text-muted">PR #{{ deployment.prNumber }}</span>
                    </template>
                    <span class="text-muted">
                      · {{ timeLabel(deployment.deployedAt) }}
                    </span>
                    <span class="text-muted">
                      · ledtid {{ formatDuration(deployment.leadTimeSeconds) }}
                    </span>
                  </li>
                </ul>
              </div>
            </div>

            <p
              v-if="data && !data.applications.length"
              class="text-sm text-muted"
            >
              Inga applikationer hittades i Flux.
            </p>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-1">
            Riktvärden
          </h2>
          <p class="text-sm text-muted mb-3">
            DORA:s prestandanivåer som betygen ovan utgår från.
          </p>
          <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            <div
              v-for="benchmark in benchmarks"
              :key="benchmark.key"
              class="p-4 rounded-lg border border-default"
            >
              <div class="flex items-center gap-2 mb-2">
                <UIcon :name="benchmark.icon" class="size-4 text-muted" />
                <p class="font-medium">
                  {{ benchmark.label }}
                </p>
              </div>
              <ul class="space-y-1 text-sm text-muted">
                <li v-for="level in benchmark.levels" :key="level">
                  {{ level }}
                </li>
              </ul>
            </div>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
