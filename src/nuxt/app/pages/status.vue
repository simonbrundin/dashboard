<script setup lang="ts">
import type { FluxStatus } from '~/types'
import type { CatalogOverview } from '#shared/types/catalog'
import type {
  UptimeKumaMonitor,
  UptimeKumaResponse,
  UptimeKumaStatus,
} from '#shared/types/uptimeKuma'
import {
  formatCertDays,
  formatResponseTime,
  formatUptime,
  statusLabel,
} from '#shared/utils/uptimeKuma'
import { collectFluxIssues } from '#shared/utils/fluxIssues'
import { catalogComponentPath } from '#shared/utils/catalogInsights'

useHead({
  title: 'Status | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Driftstatus: Uptime Kuma-monitorer, Flux-synk och degraderade tjänster i katalogen.',
    },
  ],
})

const {
  data: kuma,
  status: kumaStatus,
  error: kumaError,
  refresh: refreshKuma,
} = await useFetch<UptimeKumaResponse>('/api/uptime-kuma', { lazy: true })

const {
  data: flux,
  status: fluxStatus,
  error: fluxError,
  refresh: refreshFlux,
} = await useFetch<FluxStatus>('/api/flux-status', { lazy: true })

const {
  data: catalog,
  status: catalogStatus,
  error: catalogError,
  refresh: refreshCatalog,
} = await useFetch<CatalogOverview>('/api/catalog', { lazy: true })

const refreshing = computed(() =>
  [kumaStatus.value, fluxStatus.value, catalogStatus.value].some(value => value === 'pending'),
)

async function refreshAll() {
  await Promise.all([refreshKuma(), refreshFlux(), refreshCatalog()])
}

/**
 * Samma princip som HomeUptimeKuma: ok=false svarar att inget mättes och får
 * aldrig se ut som en frisk status.
 */
const kumaFailure = computed(() => {
  if (kumaError.value) return 'Anropet till dashboardens API misslyckades.'
  const response = kuma.value
  return response && !response.ok ? response.error : null
})

const monitors = computed<UptimeKumaMonitor[]>(() =>
  kuma.value?.ok ? kuma.value.monitors : [],
)
const kumaSummary = computed(() => (kuma.value?.ok ? kuma.value.summary : null))

const fluxIssues = computed(() => collectFluxIssues(flux.value ?? null))
const fluxMock = computed(() => flux.value?.mock === true)
const fluxSummary = computed(() => flux.value?.summary)

const fluxReady = computed(() => {
  const summary = fluxSummary.value
  if (!summary) return 0
  return (
    summary.controllersReady
    + summary.sourcesReady
    + summary.kustomizationsReady
    + summary.helmReleasesReady
  )
})

const fluxTotal = computed(() => {
  const summary = fluxSummary.value
  if (!summary) return 0
  return (
    summary.controllersTotal
    + summary.sourcesTotal
    + summary.kustomizationsTotal
    + summary.helmReleasesTotal
  )
})

const degradedServices = computed(() =>
  (catalog.value?.services ?? []).filter(service => !service.healthy),
)
const healthyServices = computed(() =>
  (catalog.value?.services ?? []).filter(service => service.healthy),
)

const stats = computed(() => [
  {
    label: 'Monitorer uppe',
    value: kumaSummary.value
      ? `${kumaSummary.value.up}/${kumaSummary.value.total}`
      : '-',
    icon: 'i-lucide-activity',
    problem: Boolean(kumaSummary.value && kumaSummary.value.down > 0),
  },
  {
    label: 'Flux-resurser redo',
    value: fluxSummary.value ? `${fluxReady.value}/${fluxTotal.value}` : '-',
    icon: 'i-lucide-git-fork',
    problem: Boolean(fluxSummary.value && fluxReady.value < fluxTotal.value),
  },
  {
    label: 'Flux-avvikelser',
    value: fluxIssues.value.length,
    icon: 'i-lucide-triangle-alert',
    problem: fluxIssues.value.length > 0,
  },
  {
    label: 'Degraderade tjänster',
    value: degradedServices.value.length,
    icon: 'i-lucide-blocks',
    problem: degradedServices.value.length > 0,
  },
])

const CERT_WARNING_DAYS = 14

function dotClass(status: UptimeKumaStatus) {
  if (status === 1) return 'bg-success'
  if (status === 0) return 'bg-error'
  if (status === 2) return 'bg-muted'
  return 'bg-warning'
}

function badgeColor(status: UptimeKumaStatus) {
  if (status === 1) return 'success'
  if (status === 0) return 'error'
  if (status === 2) return 'neutral'
  return 'warning'
}

const fluxGroups = computed(() => {
  const summary = fluxSummary.value
  if (!summary) return []
  return [
    { label: 'Kontroller', ready: summary.controllersReady, total: summary.controllersTotal },
    { label: 'Källor', ready: summary.sourcesReady, total: summary.sourcesTotal },
    { label: 'Kustomizationer', ready: summary.kustomizationsReady, total: summary.kustomizationsTotal },
    { label: 'HelmReleases', ready: summary.helmReleasesReady, total: summary.helmReleasesTotal },
  ]
})
</script>

<template>
  <UDashboardPanel id="status">
    <template #header>
      <UDashboardNavbar title="Status">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="ghost"
            :loading="refreshing"
            @click="refreshAll()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex flex-col gap-8">
        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            Driftstatusen samlar Uptime Kumas monitorer, Flux synk-status och
            tjänstekatalogens degraderade tjänster på ett ställe. Allt läses live.
          </p>
        </div>

        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div
            v-for="stat in stats"
            :key="stat.label"
            class="flex items-center gap-3 p-4 rounded-lg border border-default"
          >
            <UIcon
              :name="stat.icon"
              class="size-8 shrink-0"
              :class="stat.problem ? 'text-error' : 'text-muted'"
            />
            <div>
              <p
                class="text-2xl font-semibold leading-none"
                :class="stat.problem ? 'text-error' : ''"
              >
                {{ stat.value }}
              </p>
              <p class="text-sm text-muted mt-1">
                {{ stat.label }}
              </p>
            </div>
          </div>
        </div>

        <section>
          <h2 class="text-lg font-medium mb-1">
            Degraderade tjänster
          </h2>
          <p class="text-sm text-muted mb-3">
            Tjänster i katalogen som inte är friska enligt Flux eller deras workloads.
          </p>
          <div v-if="catalogError" class="flex items-start gap-3 p-4 rounded-lg border border-default">
            <UIcon name="i-lucide-circle-x" class="size-5 text-error shrink-0" />
            <div>
              <p class="text-sm font-medium">
                Kunde inte läsa katalogen
              </p>
              <p class="text-xs text-muted mt-1">
                {{ catalogError.message }}
              </p>
            </div>
          </div>
          <div v-else-if="catalogStatus === 'pending' && !catalog" class="flex items-center gap-2 py-4 text-sm text-muted">
            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
            Läser katalogen…
          </div>
          <div v-else-if="!degradedServices.length" class="p-4 rounded-lg border border-default flex items-center gap-2 text-sm">
            <UIcon name="i-lucide-circle-check" class="size-4 text-success" />
            Alla {{ healthyServices.length }} tjänster är friska.
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="service in degradedServices"
              :key="service.id"
              class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <NuxtLink
                :to="catalogComponentPath(service.id)"
                class="flex flex-1 flex-wrap items-center gap-2 min-w-0 hover:underline"
              >
                <UIcon name="i-lucide-circle-x" class="size-4 text-error shrink-0" />
                <span class="font-medium text-highlighted">
                  {{ service.name }}
                </span>
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{ service.owner }}
                </UBadge>
                <UBadge color="neutral" variant="subtle" size="xs">
                  Flux {{ service.status }}
                </UBadge>
                <UBadge
v-if="service.workloads"
color="neutral"
variant="subtle"
size="xs">
                  {{ service.workloads.readyReplicas }}/{{ service.workloads.desiredReplicas }} redo
                </UBadge>
              </NuxtLink>
              <UButton
                size="xs"
                variant="subtle"
                color="neutral"
                icon="i-lucide-arrow-right"
                :to="catalogComponentPath(service.id)"
              >
                Öppna
              </UButton>
            </div>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-1">
            Flux
          </h2>
          <p class="text-sm text-muted mb-3">
            Kontroller, källor, kustomizationer och HelmReleases i cluster1.
          </p>
          <div v-if="fluxError" class="flex items-start gap-3 p-4 rounded-lg border border-default">
            <UIcon name="i-lucide-circle-x" class="size-5 text-error shrink-0" />
            <div>
              <p class="text-sm font-medium">
                Kunde inte läsa Flux-statusen
              </p>
              <p class="text-xs text-muted mt-1">
                {{ fluxError.message }}
              </p>
            </div>
          </div>
          <div v-else-if="fluxStatus === 'pending' && !flux" class="flex items-center gap-2 py-4 text-sm text-muted">
            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
            Läser Flux-statusen…
          </div>
          <div v-else>
            <div v-if="fluxMock" class="mb-3 p-4 rounded-lg border border-warning/30 bg-warning/10 flex items-start gap-3">
              <UIcon name="i-lucide-triangle-alert" class="size-5 text-warning shrink-0" />
              <div>
                <p class="text-sm font-medium">
                  Flux-statusen är demo-data
                </p>
                <p class="text-xs text-muted mt-1">
                  kubectl-anropet i API:t misslyckades, så listan nedan är inte verklig data.
                </p>
              </div>
            </div>

            <div v-if="fluxGroups.length" class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
              <div
                v-for="group in fluxGroups"
                :key="group.label"
                class="p-4 rounded-lg border border-default"
              >
                <p class="text-xs text-muted">
                  {{ group.label }}
                </p>
                <p class="text-xl font-semibold mt-1">
                  {{ group.ready }}<span class="text-sm text-muted">/{{ group.total }}</span>
                </p>
                <UBadge
                  :color="group.ready === group.total ? 'success' : 'error'"
                  variant="subtle"
                  size="xs"
                  class="mt-2"
                >
                  {{ group.ready === group.total ? 'Synkad' : 'Avvikelse' }}
                </UBadge>
              </div>
            </div>

            <p v-if="!fluxIssues.length" class="p-4 rounded-lg border border-default flex items-center gap-2 text-sm">
              <UIcon name="i-lucide-circle-check" class="size-4 text-success" />
              Alla Flux-resurser är redo.
            </p>
            <div v-else class="space-y-2">
              <div
                v-for="(issue, index) in fluxIssues"
                :key="`${issue.kind}-${issue.namespace}-${issue.name}-${index}`"
                class="flex items-start justify-between gap-4 p-4 rounded-lg border border-default"
                :class="issue.status === 'NotReady' ? 'bg-error/5' : 'bg-info/5'"
              >
                <div class="flex items-start gap-3 min-w-0">
                  <UIcon
                    :name="issue.status === 'NotReady' ? 'i-lucide-alert-triangle' : 'i-lucide-loader-circle'"
                    :class="issue.status === 'NotReady' ? 'text-error' : 'text-info animate-spin'"
                    class="size-5 mt-0.5 shrink-0"
                  />
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-mono font-medium truncate">{{ issue.name }}</span>
                      <UBadge color="neutral" variant="subtle" size="xs">
                        {{ issue.kind }}
                      </UBadge>
                      <span class="text-xs text-muted">{{ issue.namespace }}</span>
                    </div>
                    <p
                      v-if="issue.message"
                      class="text-sm mt-1 break-words"
                      :class="issue.status === 'NotReady' ? 'text-error' : 'text-info'"
                    >
                      {{ issue.message }}
                    </p>
                  </div>
                </div>
                <UBadge
                  :color="issue.status === 'NotReady' ? 'error' : 'info'"
                  variant="subtle"
                  size="sm"
                >
                  {{ issue.status }}
                </UBadge>
              </div>
            </div>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-1">
            Uptime Kuma
          </h2>
          <p class="text-sm text-muted mb-3">
            Alla monitorer, sorterade med problem först.
          </p>
          <div v-if="kumaFailure" class="flex items-start gap-3 p-4 rounded-lg border border-default">
            <UIcon name="i-lucide-plug-zap" class="size-5 text-error shrink-0" />
            <div>
              <p class="text-sm font-medium">
                Ingen kontakt med Uptime Kuma
              </p>
              <p class="text-xs text-muted mt-1 break-words">
                {{ kumaFailure }}
              </p>
            </div>
          </div>
          <div v-else-if="kumaStatus === 'pending' && !kuma" class="flex items-center gap-2 py-4 text-sm text-muted">
            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
            Läser monitorerna…
          </div>
          <div v-else-if="!monitors.length" class="p-4 rounded-lg border border-default text-sm text-muted">
            Inga monitorer i Uptime Kuma.
          </div>
          <div v-else class="rounded-lg border border-default divide-y divide-default">
            <div
              v-for="monitor in monitors"
              :key="monitor.id"
              class="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div class="flex items-center gap-2 min-w-0">
                <span class="size-2 rounded-full shrink-0" :class="dotClass(monitor.status)" />
                <a
                  v-if="monitor.url"
                  :href="monitor.url"
                  target="_blank"
                  rel="noopener"
                  class="text-sm font-medium text-highlighted hover:underline truncate"
                >
                  {{ monitor.name }}
                </a>
                <span v-else class="text-sm font-medium truncate">{{ monitor.name }}</span>
                <span v-if="monitor.url" class="text-xs text-muted truncate hidden md:inline">
                  {{ monitor.url }}
                </span>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <span
                  v-if="monitor.uptime1d !== null"
                  class="text-xs text-muted font-mono tabular-nums"
                  title="Upptid senaste dygnet"
                >
                  {{ formatUptime(monitor.uptime1d) }}
                </span>
                <span
                  v-if="monitor.responseTime !== null"
                  class="text-xs text-muted font-mono tabular-nums w-14 text-right"
                  title="Svarstid"
                >
                  {{ formatResponseTime(monitor.responseTime) }}
                </span>
                <UBadge
                  v-if="monitor.certDaysRemaining !== null && monitor.certDaysRemaining < CERT_WARNING_DAYS"
                  color="warning"
                  variant="subtle"
                  size="sm"
                  title="Dagar kvar på TLS-certifikatet"
                >
                  <UIcon name="i-lucide-lock" class="size-3 mr-1" />
                  {{ formatCertDays(monitor.certDaysRemaining) }}
                </UBadge>
                <UBadge :color="badgeColor(monitor.status)" variant="subtle" size="sm">
                  {{ statusLabel(monitor.status) }}
                </UBadge>
              </div>
            </div>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
