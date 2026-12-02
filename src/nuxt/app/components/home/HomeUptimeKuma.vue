<script setup lang="ts">
import type {
  UptimeKumaMonitor,
  UptimeKumaResponse,
  UptimeKumaStatus
} from '#shared/types/uptimeKuma'
import {
  formatCertDays,
  formatResponseTime,
  formatUptime,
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

/** Certifikat som går ut inom två veckor är värda en varning i listan. */
const CERT_WARNING_DAYS = 14

const problemCount = computed(() => {
  const counts = summary.value
  if (!counts) return 0
  return counts.down + counts.pending + counts.maintenance
})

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
  <UCard>
    <template #header>
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2 min-w-0">
          <UIcon name="i-lucide-activity" class="size-5 text-primary shrink-0" />
          <span class="font-medium">System Status</span>
          <span v-if="summary" class="text-sm text-muted">
            {{ summary.total }} monitorer
          </span>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <template v-if="isLoading">
            <UBadge color="neutral" variant="subtle">
              <UIcon name="i-lucide-loader" class="size-3 mr-1 animate-spin" />
              Hämtar
            </UBadge>
          </template>

          <template v-else-if="summary">
            <template v-if="problemCount === 0">
              <UBadge color="success" variant="subtle">
                <UIcon name="i-lucide-check-circle" class="size-3 mr-1" />
                {{ summary.up }} uppe
              </UBadge>
            </template>

            <template v-else>
              <UBadge v-if="summary.down > 0" color="error" variant="subtle">
                <UIcon name="i-lucide-x-circle" class="size-3 mr-1" />
                {{ summary.down }} nere
              </UBadge>
              <UBadge v-if="summary.pending > 0" color="neutral" variant="subtle">
                <UIcon name="i-lucide-clock" class="size-3 mr-1" />
                {{ summary.pending }} väntar
              </UBadge>
              <UBadge v-if="summary.maintenance > 0" color="warning" variant="subtle">
                <UIcon name="i-lucide-wrench" class="size-3 mr-1" />
                {{ summary.maintenance }} underhåll
              </UBadge>
            </template>
          </template>

          <UButton
            variant="ghost"
            size="sm"
            square
            :loading="status === 'pending'"
            @click="refresh()"
          >
            <UIcon name="i-lucide-refresh-cw" class="size-4" />
          </UButton>
        </div>
      </div>
    </template>

    <!-- Inget mättes: visa varför i stället för en falskt grön status. -->
    <div v-if="failureMessage" class="flex items-start gap-3 p-4">
      <UIcon name="i-lucide-plug-zap" class="size-5 text-error shrink-0 mt-0.5" />
      <div class="min-w-0">
        <p class="text-sm font-medium">
          Ingen kontakt med Uptime Kuma
        </p>
        <p class="text-xs text-muted break-words mt-1">
          {{ failureMessage }}
        </p>
      </div>
    </div>

    <div v-else-if="isLoading" class="flex items-center justify-center py-8">
      <UIcon name="i-lucide-loader" class="size-6 text-muted animate-spin" />
    </div>

    <!-- Listan kan bli lång med många monitorer - den scrollar i kortet. -->
    <div v-else-if="monitors.length" class="max-h-80 overflow-y-auto divide-y divide-default">
      <div
        v-for="monitor in monitors"
        :key="monitor.id"
        class="flex items-center justify-between gap-3 px-4 py-2"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="size-2 rounded-full shrink-0" :class="dotClass(monitor.status)" />
          <span class="text-sm truncate" :title="monitor.url || monitor.name">
            {{ monitor.name }}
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

    <div v-else class="p-6 text-center text-sm text-muted">
      Inga monitorer i Uptime Kuma.
    </div>
  </UCard>
</template>
