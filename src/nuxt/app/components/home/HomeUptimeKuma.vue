<script setup lang="ts">
import type {
  UptimeKumaMonitor,
  UptimeKumaResponse,
  UptimeKumaStatus
} from '#shared/types/uptimeKuma'
import {
  attentionMonitors,
  CERT_WARNING_DAYS,
  formatCertDays,
  formatResponseTime,
  formatUptime,
  monitorExtremes,
  statusLabel
} from '#shared/utils/uptimeKuma'

const { data, status, error, refresh } = await useFetch<UptimeKumaResponse>('/api/uptime-kuma')

const monitors = computed<UptimeKumaMonitor[]>(() => (data.value?.ok ? data.value.monitors : []))
const summary = computed(() => (data.value?.ok ? data.value.summary : null))

/**
 * Routen svarar `ok: false` när inget kunde mätas. Det får aldrig se ut som
 * en frisk widget - då är det bättre att säga att statusen är okänd.
 */
const failureMessage = computed(() => {
  if (error.value) return 'Anropet till dashboardens API misslyckades.'
  const response = data.value
  return response && !response.ok ? response.error : null
})

/**
 * Bara monitorer som behöver uppmärksamhet visas i listan. På en frisk
 * dashboard är det ingen, och kortet blir då en enda kompakt rad med
 * nyckeltal i stället för 32 gröna rader ovanför vikningen.
 */
const problems = computed(() => attentionMonitors(monitors.value))
const extremes = computed(() => monitorExtremes(monitors.value))

const hasStatusProblems = computed(() => {
  const counts = summary.value
  if (!counts) return false
  return counts.down + counts.pending + counts.maintenance > 0
})

const allHealthy = computed(() => Boolean(summary.value) && problems.value.length === 0)

const problemColor = computed(() => (hasStatusProblems.value ? 'error' : 'warning'))

const isLoading = computed(() => status.value === 'pending' && !data.value)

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
</script>

<template>
  <UCard :ui="{ header: 'px-4 py-2.5', body: 'p-0 sm:p-0', footer: 'px-4 py-2' }">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <UIcon name="i-lucide-activity" class="size-5 text-primary shrink-0" />
          <span class="font-medium truncate">System Status</span>
          <span v-if="summary" class="text-xs text-muted shrink-0">
            {{ summary.total }} monitorer
          </span>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <template v-if="isLoading">
            <UBadge color="neutral" variant="subtle">
              <UIcon name="i-lucide-loader" class="size-3 mr-1 animate-spin" />
              Hämtar
            </UBadge>
          </template>

          <template v-else-if="summary">
            <UBadge
              v-if="allHealthy"
              color="success"
              variant="subtle"
            >
              <UIcon name="i-lucide-check-circle" class="size-3 mr-1" />
              {{ summary.up }}/{{ summary.total }} uppe
            </UBadge>
            <UBadge
              v-else
              :color="problemColor"
              variant="subtle"
            >
              <UIcon name="i-lucide-alert-triangle" class="size-3 mr-1" />
              {{ problems.length }} att titta på
            </UBadge>
          </template>

          <UButton
            variant="ghost"
            size="sm"
            square
            :loading="status === 'pending'"
            aria-label="Uppdatera systemstatus"
            @click="refresh()"
          >
            <UIcon name="i-lucide-refresh-cw" class="size-4" />
          </UButton>
        </div>
      </div>
    </template>

    <!-- Inget mättes: visa varför i stället för en falskt grön status. -->
    <div v-if="failureMessage" class="flex items-start gap-3 px-4 py-3">
      <UIcon name="i-lucide-plug-zap" class="size-5 text-error shrink-0 mt-0.5" />
      <div class="min-w-0">
        <p class="text-sm font-medium">
          Ingen kontakt med Uptime Kuma
        </p>
        <p class="text-xs text-muted break-words mt-0.5">
          {{ failureMessage }}
        </p>
      </div>
    </div>

    <div v-else-if="isLoading" class="flex items-center justify-center py-4">
      <UIcon name="i-lucide-loader" class="size-5 text-muted animate-spin" />
    </div>

    <!-- Problem först: bara det som avviker behöver plats ovanför vikningen. -->
    <div
      v-else-if="problems.length"
      class="max-h-60 overflow-y-auto divide-y divide-default"
    >
      <div
        v-for="monitor in problems"
        :key="monitor.id"
        class="flex items-center justify-between gap-2 px-4 py-1.5"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="size-2 rounded-full shrink-0" :class="dotClass(monitor.status)" />
          <span class="text-sm truncate" :title="monitor.url || monitor.name">
            {{ monitor.name }}
          </span>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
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

    <!-- Allt friskt: håll kortet litet men visa ändå sämsta upptid, långsammaste svar och cert. -->
    <div
      v-else-if="monitors.length"
      class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-xs"
    >
      <span class="inline-flex items-center gap-1.5 text-success">
        <UIcon name="i-lucide-check-circle" class="size-4 shrink-0" />
        Alla {{ monitors.length }} monitorer uppe
      </span>
      <span
        v-if="extremes.lowestUptime"
        class="text-muted whitespace-nowrap"
        :title="`Sämst upptid senaste dygnet: ${extremes.lowestUptime.name}`"
      >
        Sämst upptid
        <span class="font-mono text-default">{{ formatUptime(extremes.lowestUptime.value) }}</span>
        {{ extremes.lowestUptime.name }}
      </span>
      <span
        v-if="extremes.slowest"
        class="text-muted whitespace-nowrap"
        :title="`Långsammaste svaret: ${extremes.slowest.name}`"
      >
        Långsammast
        <span class="font-mono text-default">{{ formatResponseTime(extremes.slowest.value) }}</span>
        {{ extremes.slowest.name }}
      </span>
      <span
        v-if="extremes.soonestCert"
        class="text-muted whitespace-nowrap"
        :title="`Certifikatet som går ut först: ${extremes.soonestCert.name}`"
      >
        Cert
        <span class="font-mono text-default">{{ formatCertDays(extremes.soonestCert.value) }}</span>
        {{ extremes.soonestCert.name }}
      </span>
    </div>

    <div v-else class="px-4 py-4 text-center text-sm text-muted">
      Inga monitorer i Uptime Kuma.
    </div>

    <template #footer>
      <div class="flex items-center justify-end">
        <UButton
          to="/larm"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-arrow-up-right"
        >
          Öppna monitorer
        </UButton>
      </div>
    </template>
  </UCard>
</template>
