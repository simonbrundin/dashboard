<script setup lang="ts">
import type { CatalogOverview } from '#shared/types/catalog'
import type { SloRow, SloStatus } from '#shared/types/slo'
import type { UptimeKumaResponse } from '#shared/types/uptimeKuma'
import {
  buildSloOverview,
  formatBudgetRemaining,
  sloStatusLabel,
} from '#shared/utils/slo'
import {
  CERT_WARNING_DAYS,
  formatCertDays,
  formatUptime,
} from '#shared/utils/uptimeKuma'

useHead({
  title: 'Tillförlitlighet (SLO) | Katalog | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Tillförlitlighet per tjänst: upptid och felbudget från Uptime Kuma, mål utifrån tier och certifikat som går ut snart.',
    },
  ],
})

const {
  data: catalog,
  error: catalogError,
  status: catalogStatus,
  refresh: refreshCatalog,
} = await useFetch<CatalogOverview>('/api/catalog', { lazy: true })

const {
  data: kuma,
  error: kumaError,
  status: kumaStatus,
  refresh: refreshKuma,
} = await useFetch<UptimeKumaResponse>('/api/uptime-kuma', { lazy: true })

const refreshing = computed(() =>
  [catalogStatus.value, kumaStatus.value].some(state => state === 'pending'),
)

async function refreshAll() {
  await Promise.all([refreshCatalog(), refreshKuma()])
}

const kumaFailure = computed(() => {
  if (kumaError.value) return 'Anropet till dashboardens API misslyckades.'
  const response = kuma.value
  return response && !response.ok ? response.error : null
})

const overview = computed(() => {
  if (!catalog.value || !kuma.value?.ok) return null
  return buildSloOverview(catalog.value.services, kuma.value.monitors)
})

const loadError = computed(() => {
  if (catalogError.value) return catalogError.value.message
  return kumaFailure.value
})

const search = ref('')
const onlyProblems = ref(false)

const rows = computed(() => overview.value?.rows ?? [])

const filteredRows = computed(() => {
  const query = search.value.trim().toLowerCase()
  return rows.value.filter((row) => {
    if (onlyProblems.value && row.budget.status === 'ok') return false
    if (!query) return true
    return [
      row.name,
      row.hostname,
      row.service?.name,
      row.service?.id,
    ]
      .join(' ')
      .toLowerCase()
      .includes(query)
  })
})

const stats = computed(() => {
  const summary = overview.value?.summary
  return [
    {
      label: 'Monitorer',
      value: summary?.monitors ?? 0,
      icon: 'i-lucide-activity',
      problem: false,
    },
    {
      label: 'Tjänster med monitor',
      value: summary?.servicesWithMonitor ?? 0,
      icon: 'i-lucide-blocks',
      problem: false,
    },
    {
      label: 'Tjänster utan monitor',
      value: summary?.servicesWithoutMonitor ?? 0,
      icon: 'i-lucide-search-x',
      problem: Boolean(summary && summary.servicesWithoutMonitor > 0),
    },
    {
      label: 'Över budget',
      value: summary?.breached ?? 0,
      icon: 'i-lucide-circle-x',
      problem: Boolean(summary && summary.breached > 0),
    },
    {
      label: 'I riskzonen',
      value: summary?.atRisk ?? 0,
      icon: 'i-lucide-triangle-alert',
      problem: Boolean(summary && summary.atRisk > 0),
    },
    {
      label: 'Certifikat < 14 d',
      value: summary?.certsExpiring ?? 0,
      icon: 'i-lucide-shield-alert',
      problem: Boolean(summary && summary.certsExpiring > 0),
    },
  ]
})

function statusColor(status: SloStatus): 'success' | 'warning' | 'error' | 'neutral' {
  if (status === 'ok') return 'success'
  if (status === 'at-risk') return 'warning'
  if (status === 'breached') return 'error'
  return 'neutral'
}

function barColor(status: SloStatus) {
  if (status === 'ok') return 'bg-success'
  if (status === 'at-risk') return 'bg-warning'
  if (status === 'breached') return 'bg-error'
  return 'bg-elevated'
}

function budgetBarWidth(row: SloRow) {
  const used = row.budget.budgetUsedRatio
  if (used === null) return 0
  return Math.min(100, Math.max(0, used * 100))
}

function certClass(daysRemaining: number | null) {
  if (daysRemaining === null) return 'text-muted'
  return daysRemaining < CERT_WARNING_DAYS ? 'text-warning' : 'text-muted'
}
</script>

<template>
  <UDashboardPanel id="katalog-slo">
    <template #header>
      <UDashboardNavbar title="Tillförlitlighet (SLO)">
        <template #leading>
          <UButton
            variant="ghost"
            size="sm"
            icon="i-lucide-arrow-left"
            to="/katalog"
            aria-label="Tillbaka till katalogen"
          />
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
      <div v-if="loadError" class="flex flex-col items-center justify-center py-12 gap-4">
        <UIcon name="i-lucide-circle-x" class="size-12 text-error" />
        <p class="font-medium">
          Kunde inte läsa tillförlitlighetsdatan
        </p>
        <p class="text-sm text-muted max-w-xl text-center">
          {{ loadError }}
        </p>
        <p v-if="kumaFailure" class="text-xs text-muted max-w-xl text-center">
          Uptime Kuma läses från <code class="text-xs">/api/uptime-kuma</code>; vyn
          kräver att <code class="text-xs">NUXT_UPTIME_KUMA_URL</code> och
          <code class="text-xs">NUXT_UPTIME_KUMA_API_KEY</code> är satta.
        </p>
      </div>

      <div v-else class="flex flex-col gap-8">
        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            Tillförlitlighetsvyn räknar felbudget per tjänst från Uptime Kumas
            30-dagarsupptid. Målet kommer från tjänstens tier (1 = 99 %,
            2 = 98,5 %, 3+ = 98 %) eller annotationen
            <code class="text-xs">idp.simonbrundin.com/slo</code>. I procent av
            30 dagar ger 99 % 432 minuter tillåten nedtid, 98,5 % 648 minuter
            och 98 % 864 minuter. Minst 75 % förbrukad budget är i riskzonen;
            över 100 % är över budget. Allt läses live – inget sparas.
          </p>
        </div>

        <div class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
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
              <p class="text-2xl font-semibold leading-none">
                {{ stat.value }}
              </p>
              <p class="text-sm text-muted mt-1">
                {{ stat.label }}
              </p>
            </div>
          </div>
        </div>

        <section v-if="overview?.unmonitoredServices.length">
          <h2 class="text-lg font-medium mb-3">
            Tjänster utan monitor
          </h2>
          <p class="text-sm text-muted mb-3">
            Katalogtjänster med en URL som ingen Uptime Kuma-monitor bevakar.
            Lägg till en monitor så får tjänsten upptid och felbudget här.
          </p>
          <div class="space-y-2">
            <div
              v-for="service in overview.unmonitoredServices"
              :key="service.id"
              class="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-default"
            >
              <div class="flex items-center gap-2 min-w-0">
                <UIcon name="i-lucide-search-x" class="size-4 text-warning shrink-0" />
                <NuxtLink
                  :to="`/katalog/${service.id}`"
                  class="text-sm font-medium text-highlighted hover:underline truncate"
                >
                  {{ service.name }}
                </NuxtLink>
                <span class="text-xs text-muted truncate">{{ service.url }}</span>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <UBadge
                  v-if="service.tier !== null"
                  color="primary"
                  variant="subtle"
                  size="xs"
                >
                  Tier {{ service.tier }} · mål {{ formatUptime(service.target) }}
                </UBadge>
                <span class="text-xs text-muted">{{ service.owner }}</span>
              </div>
            </div>
          </div>
        </section>

        <section>
          <div class="flex flex-wrap items-end justify-between gap-3 mb-3">
            <div>
              <h2 class="text-lg font-medium">
                Monitorer
              </h2>
              <p class="text-sm text-muted">
                Problem först. Klicka på en tjänst för detaljvyn.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <UInput
                v-model="search"
                placeholder="Sök tjänst, monitor, värdnamn..."
                icon="i-lucide-search"
                class="w-64"
              />
              <UButton
                :variant="onlyProblems ? 'solid' : 'outline'"
                :color="onlyProblems ? 'primary' : 'neutral'"
                size="sm"
                icon="i-lucide-triangle-alert"
                @click="onlyProblems = !onlyProblems"
              >
                Endast problem
              </UButton>
            </div>
          </div>

          <p v-if="!filteredRows.length" class="text-sm text-muted">
            Inga monitorer matchar filtren.
          </p>

          <div v-else class="overflow-x-auto rounded-lg border border-default">
            <table class="w-full text-sm">
              <thead class="bg-elevated/50 text-xs uppercase text-muted">
                <tr>
                  <th class="text-left font-medium px-4 py-3">
                    Monitor
                  </th>
                  <th class="text-left font-medium px-4 py-3">
                    Status
                  </th>
                  <th class="text-right font-medium px-4 py-3">
                    Mål
                  </th>
                  <th class="text-right font-medium px-4 py-3">
                    Upptid 30 d
                  </th>
                  <th class="text-left font-medium px-4 py-3">
                    Felbudget
                  </th>
                  <th class="text-right font-medium px-4 py-3">
                    Cert
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="row in filteredRows"
                  :key="row.monitorId"
                  class="hover:bg-elevated/30"
                >
                  <td class="px-4 py-3">
                    <NuxtLink
                      v-if="row.service"
                      :to="`/katalog/${row.service.id}`"
                      class="font-medium text-highlighted hover:underline"
                    >
                      {{ row.name }}
                    </NuxtLink>
                    <span v-else class="font-medium text-highlighted">
                      {{ row.name }}
                    </span>
                    <p class="text-xs text-muted">
                      <template v-if="row.service">
                        {{ row.service.name }}
                        <template v-if="row.service.tier !== null">
                          · Tier {{ row.service.tier }}
                        </template>
                        ·
                      </template>
                      {{ row.hostname || row.url || '-' }}
                    </p>
                  </td>
                  <td class="px-4 py-3">
                    <UBadge :color="statusColor(row.budget.status)" variant="subtle" size="xs">
                      {{ sloStatusLabel(row.budget.status) }}
                    </UBadge>
                  </td>
                  <td class="px-4 py-3 text-right font-mono text-xs">
                    {{ formatUptime(row.budget.target) }}
                  </td>
                  <td class="px-4 py-3 text-right">
                    <span class="font-mono text-xs">{{ formatUptime(row.uptime30d) }}</span>
                    <p v-if="row.uptime1d !== null" class="text-xs text-muted">
                      1 d: {{ formatUptime(row.uptime1d) }}
                    </p>
                  </td>
                  <td class="px-4 py-3 min-w-44">
                    <p class="text-xs text-muted">
                      {{ formatBudgetRemaining(row.budget) }}
                    </p>
                    <div class="h-1.5 rounded-full bg-elevated mt-1 overflow-hidden">
                      <div
                        class="h-full rounded-full"
                        :class="barColor(row.budget.status)"
                        :style="{ width: `${budgetBarWidth(row)}%` }"
                      />
                    </div>
                  </td>
                  <td class="px-4 py-3 text-right font-mono text-xs" :class="certClass(row.certDaysRemaining)">
                    {{ formatCertDays(row.certDaysRemaining) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
