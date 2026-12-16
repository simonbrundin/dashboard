<script setup lang="ts">
import type { AlertItem, AlertsResponse, AlertSeverity } from '#shared/types/alerts'
import {
  formatAlertForCopy,
  isActionableAlert,
  sortAlerts,
  summarizeActionableAlerts
} from '#shared/utils/alerts'

const { data, status, error, refresh } = await useFetch<AlertsResponse>('/api/alerts')

const alerts = computed(() => data.value?.alerts ?? [])
const summary = computed(() => data.value?.summary)

/**
 * Bara larm som är värda att agera på (allt utom Watchdog/InfoInhibitor).
 * Den vanliga sammanfattningen räknar även Watchdog, vilket gjorde att en
 * frisk kluster visade "1 firing" fast inget behövde åtgärdas.
 */
const actionableAlerts = computed(() =>
  sortAlerts(alerts.value.filter(isActionableAlert)),
)
const actionableSummary = computed(() => summarizeActionableAlerts(alerts.value))
const topAlerts = computed(() => actionableAlerts.value.slice(0, 4))
const hiddenNoneCount = computed(() => alerts.value.length - actionableAlerts.value.length)

const isLoading = computed(() => status.value === 'pending' && !data.value)

const failureMessage = computed(() => {
  if (error.value && !data.value) return 'Anropet till dashboardens API misslyckades.'
  const response = data.value
  if (response?.errors.length && response.alerts.length === 0) {
    return response.errors.join(' · ')
  }
  return null
})

const partialErrors = computed(() => data.value?.errors ?? [])

const stats = computed(() => {
  const counts = actionableSummary.value
  return [
    {
      label: 'Firing',
      value: counts.firing,
      tone: counts.firing ? 'text-error' : 'text-muted',
    },
    {
      label: 'Kritiska',
      value: counts.critical,
      tone: counts.critical ? 'text-error' : 'text-muted',
    },
    {
      label: 'Varningar',
      value: counts.warning,
      tone: counts.warning ? 'text-warning' : 'text-muted',
    },
    {
      label: 'Pending',
      value: counts.pending,
      tone: counts.pending ? 'text-info' : 'text-muted',
    },
  ]
})

const CONTEXT_KEYS = ['namespace', 'persistentvolumeclaim', 'pod', 'job_name', 'node']

function contextLabel(alert: AlertItem): string {
  const parts = CONTEXT_KEYS
    .filter(key => Boolean(alert.labels[key]))
    .slice(0, 2)
    .map(key => alert.labels[key])
  return parts.join(' · ')
}

function dotClass(severity: AlertSeverity): string {
  if (severity === 'critical') return 'bg-error'
  if (severity === 'warning') return 'bg-warning'
  if (severity === 'info') return 'bg-info'
  return 'bg-muted'
}

const severityTitle: Record<AlertSeverity, string> = {
  critical: 'Kritisk',
  warning: 'Varning',
  info: 'Info',
  none: 'None',
  unknown: 'Okänd',
}

const toast = useToast()
const copiedId = ref<string | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

async function copyAlert(alert: AlertItem) {
  try {
    await navigator.clipboard.writeText(formatAlertForCopy(alert))
    copiedId.value = alert.id
    toast.add({
      title: 'Larm kopierat',
      description: alert.alertname,
      color: 'success',
    })
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      if (copiedId.value === alert.id) copiedId.value = null
    }, 1500)
  } catch (error) {
    console.error('Kunde inte kopiera larm:', error)
    toast.add({
      title: 'Kunde inte kopiera',
      description: 'Urklipp är inte tillgängligt i webbläsaren.',
      color: 'error',
    })
  }
}

onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer)
})

// Tidsstämplar räknas först efter mount så server och klient hydrerar lika.
const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})

function relativeTime(date?: string | null): string {
  if (!date) return '-'
  const parsed = new Date(date)
  if (Number.isNaN(parsed.getTime())) return '-'

  if (!mounted.value) {
    return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  }

  const minutes = Math.max(0, Math.floor((Date.now() - parsed.getTime()) / 60000))
  if (minutes < 1) return 'nyss'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return `${days}d`
}
</script>

<template>
  <UCard :ui="{ header: 'px-4 py-2.5', body: 'p-0 sm:p-0', footer: 'px-4 py-2' }">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <UIcon name="i-lucide-bell-ring" class="size-5 text-primary shrink-0" />
          <span class="font-medium truncate">Larm</span>
          <span
            v-if="summary && actionableSummary.total"
            class="text-xs text-muted shrink-0"
          >
            {{ actionableSummary.total }} aktiva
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
              v-if="actionableSummary.critical > 0"
              color="error"
              variant="subtle"
            >
              <UIcon name="i-lucide-circle-alert" class="size-3 mr-1" />
              {{ actionableSummary.critical }} kritiska
            </UBadge>
            <UBadge
              v-else-if="actionableSummary.firing > 0"
              color="warning"
              variant="subtle"
            >
              <UIcon name="i-lucide-siren" class="size-3 mr-1" />
              {{ actionableSummary.firing }} firing
            </UBadge>
            <UBadge
              v-else-if="actionableSummary.pending > 0"
              color="info"
              variant="subtle"
            >
              <UIcon name="i-lucide-clock" class="size-3 mr-1" />
              {{ actionableSummary.pending }} pending
            </UBadge>
            <UBadge v-else color="success" variant="subtle">
              <UIcon name="i-lucide-check-circle" class="size-3 mr-1" />
              Inga aktiva
            </UBadge>
          </template>

          <UButton
            variant="ghost"
            size="sm"
            square
            :loading="status === 'pending'"
            aria-label="Uppdatera larm"
            @click="refresh()"
          >
            <UIcon name="i-lucide-refresh-cw" class="size-4" />
          </UButton>
        </div>
      </div>
    </template>

    <div v-if="failureMessage" class="flex items-start gap-3 px-4 py-3">
      <UIcon name="i-lucide-plug-zap" class="size-5 text-error shrink-0 mt-0.5" />
      <div class="min-w-0">
        <p class="text-sm font-medium">
          Kunde inte läsa larmen
        </p>
        <p class="text-xs text-muted break-words mt-0.5">
          {{ failureMessage }}
        </p>
      </div>
    </div>

    <div v-else-if="isLoading" class="flex items-center justify-center py-4">
      <UIcon name="i-lucide-loader-circle" class="size-5 text-muted animate-spin" />
    </div>

    <template v-else>
      <div
        v-if="partialErrors.length"
        class="flex items-start gap-2 px-4 py-2 border-b border-default text-xs text-warning"
        :title="partialErrors.join(' · ')"
      >
        <UIcon name="i-lucide-triangle-alert" class="size-3.5 shrink-0 mt-0.5" />
        <span class="truncate">Vissa larmkällor kunde inte läsas</span>
      </div>

      <template v-if="actionableSummary.total > 0">
        <div class="grid grid-cols-4 divide-x divide-default border-b border-default">
          <div v-for="stat in stats" :key="stat.label" class="px-2 py-1.5 text-center">
            <p class="text-base font-semibold leading-none tabular-nums" :class="stat.tone">
              {{ stat.value }}
            </p>
            <p class="text-[11px] text-muted mt-1">
              {{ stat.label }}
            </p>
          </div>
        </div>

        <div class="max-h-64 overflow-y-auto divide-y divide-default">
          <div
            v-for="alert in topAlerts"
            :key="alert.id"
            class="flex items-start gap-2.5 px-4 py-2"
          >
            <span
              class="mt-1.5 size-2 rounded-full shrink-0"
              :class="dotClass(alert.severity)"
              :title="severityTitle[alert.severity]"
            />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-sm font-medium text-highlighted truncate">
                  {{ alert.alertname }}
                </span>
                <UBadge
                  v-if="alert.state === 'pending'"
                  color="info"
                  variant="subtle"
                  size="xs"
                >
                  pending
                </UBadge>
                <UBadge
                  v-if="alert.silenced"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                >
                  tystad
                </UBadge>
                <UBadge
                  v-if="alert.inhibited"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                >
                  inhiberad
                </UBadge>
              </div>
              <p class="text-xs text-muted truncate mt-0.5">
                <template v-if="alert.summary">
                  {{ alert.summary }}
                </template>
                <template v-if="alert.summary && contextLabel(alert)">
                  ·
                </template>
                <span v-if="contextLabel(alert)" class="font-mono">
                  {{ contextLabel(alert) }}
                </span>
              </p>
            </div>
            <div class="flex items-center gap-1 shrink-0 mt-0.5">
              <span class="text-xs text-muted tabular-nums">
                {{ relativeTime(alert.activeAt) }}
              </span>
              <UButton
                size="xs"
                square
                variant="ghost"
                color="neutral"
                :icon="copiedId === alert.id ? 'i-lucide-check' : 'i-lucide-copy'"
                :aria-label="`Kopiera larminfo för ${alert.alertname}`"
                title="Kopiera larminfo"
                @click="copyAlert(alert)"
              />
            </div>
          </div>
        </div>
      </template>

      <div
        v-else
        class="flex items-center gap-2 px-4 py-2.5 text-sm text-muted"
      >
        <UIcon name="i-lucide-circle-check" class="size-4 text-success shrink-0" />
        <span>
          Inga åtgärdbara larm.
          <template v-if="hiddenNoneCount">
            <span class="text-xs">({{ hiddenNoneCount }} Watchdog/Info dolda)</span>
          </template>
        </span>
      </div>
    </template>

    <template #footer>
      <div class="flex items-center justify-between gap-2 text-xs text-muted">
        <span v-if="summary" class="truncate">
          {{ summary.silenced }} tystade · {{ summary.activeSilences }} tystnader
          <template v-if="hiddenNoneCount">
            · {{ hiddenNoneCount }} none dolda
          </template>
        </span>
        <UButton
          to="/larm"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-arrow-up-right"
          class="ml-auto shrink-0"
        >
          Öppna larm
        </UButton>
      </div>
    </template>
  </UCard>
</template>
