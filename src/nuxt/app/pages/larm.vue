<script setup lang="ts">
import type {
  AlertItem,
  AlertSilence,
  AlertSilenceScope,
  AlertsResponse,
  AlertSeverity,
} from '#shared/types/alerts'
import type { PortalRole } from '#shared/types/portalAudit'
import type { UptimeKumaMonitor, UptimeKumaResponse } from '#shared/types/uptimeKuma'
import { formatAlertForCopy, silenceMatchersForScope, sortAlerts } from '#shared/utils/alerts'
import {
  formatCertDays,
  formatResponseTime,
  formatUptime,
  statusLabel,
} from '#shared/utils/uptimeKuma'

interface PortalMe {
  role: PortalRole
  actor: string
}

useHead({
  title: 'Larm | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Aktiva larm från Prometheus och Alertmanager med allvarlighetsgrad, ålder, tystnader och runbook-länkar.',
    },
  ],
})

const { data, error, status, refresh } = await useFetch<AlertsResponse>('/api/alerts', {
  lazy: true,
})

const {
  data: kuma,
  error: kumaError,
  refresh: refreshKuma,
} = await useFetch<UptimeKumaResponse>('/api/uptime-kuma', { lazy: true })

const { data: me } = await useFetch<PortalMe>('/api/portal/me', { lazy: true })
const isAdmin = computed(() => me.value?.role === 'admin')

async function refreshAll() {
  await Promise.all([refresh(), refreshKuma()])
}

const kumaFailure = computed(() => {
  if (kumaError.value) return 'Anropet till dashboardens API misslyckades.'
  const response = kuma.value
  return response && !response.ok ? response.error : null
})

const monitors = computed<UptimeKumaMonitor[]>(() =>
  kuma.value?.ok ? kuma.value.monitors : [],
)

const search = ref('')
const severityFilter = ref('all')
const stateFilter = ref('all')
const includeNone = ref(false)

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

const silenceOpen = ref(false)
const silenceAlert = ref<AlertItem | null>(null)
const silenceScope = ref<AlertSilenceScope>('instance')
const silenceDuration = ref(60)
const silenceComment = ref('')
const silenceSaving = ref(false)
const silenceError = ref<string | null>(null)
const expiringSilenceId = ref<string | null>(null)

onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer)
})

const alerts = computed(() => data.value?.alerts ?? [])
const summary = computed(() => data.value?.summary)

const severityOptions = [
  { label: 'Alla allvarlighetsgrader', value: 'all' },
  { label: 'Kritiska', value: 'critical' },
  { label: 'Varningar', value: 'warning' },
  { label: 'Info', value: 'info' },
  { label: 'Okänd', value: 'unknown' },
  { label: 'None', value: 'none' },
]

const stateOptions = [
  { label: 'Alla tillstånd', value: 'all' },
  { label: 'Firing', value: 'firing' },
  { label: 'Pending', value: 'pending' },
]

const hiddenNoneCount = computed(() =>
  alerts.value.filter(alert => alert.severity === 'none').length,
)

const filteredAlerts = computed(() => {
  const query = search.value.trim().toLowerCase()
  return sortAlerts(
    alerts.value.filter((alert) => {
      if (
        !includeNone.value
        && severityFilter.value === 'all'
        && alert.severity === 'none'
      ) {
        return false
      }
      if (severityFilter.value !== 'all' && alert.severity !== severityFilter.value) {
        return false
      }
      if (stateFilter.value !== 'all' && alert.state !== stateFilter.value) {
        return false
      }
      if (!query) return true
      return [
        alert.alertname,
        alert.summary ?? '',
        alert.description ?? '',
        ...Object.values(alert.labels),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query)
    }),
  )
})

const stats = computed(() => {
  const counts = summary.value
  return [
    {
      label: 'Firing',
      value: counts?.firing ?? 0,
      icon: 'i-lucide-siren',
      tone: counts?.firing ? 'text-error' : 'text-muted',
    },
    {
      label: 'Kritiska',
      value: counts?.critical ?? 0,
      icon: 'i-lucide-circle-alert',
      tone: counts?.critical ? 'text-error' : 'text-muted',
    },
    {
      label: 'Varningar',
      value: counts?.warning ?? 0,
      icon: 'i-lucide-triangle-alert',
      tone: counts?.warning ? 'text-warning' : 'text-muted',
    },
    {
      label: 'Pending',
      value: counts?.pending ?? 0,
      icon: 'i-lucide-clock',
      tone: counts?.pending ? 'text-info' : 'text-muted',
    },
    {
      label: 'Tystade larm',
      value: counts?.silenced ?? 0,
      icon: 'i-lucide-bell-off',
      tone: 'text-muted',
    },
    {
      label: 'Aktiva tystnader',
      value: counts?.activeSilences ?? 0,
      icon: 'i-lucide-volume-x',
      tone: counts?.activeSilences ? 'text-info' : 'text-muted',
    },
  ]
})

const severityLabels: Record<AlertSeverity, string> = {
  critical: 'Kritisk',
  warning: 'Varning',
  info: 'Info',
  none: 'None',
  unknown: 'Okänd',
}

const CERT_WARNING_DAYS = 14

function dotClass(monitorStatus: UptimeKumaMonitor['status']) {
  if (monitorStatus === 1) return 'bg-success'
  if (monitorStatus === 0) return 'bg-error'
  if (monitorStatus === 2) return 'bg-muted'
  return 'bg-warning'
}

function badgeColor(monitorStatus: UptimeKumaMonitor['status']) {
  if (monitorStatus === 1) return 'success'
  if (monitorStatus === 0) return 'error'
  if (monitorStatus === 2) return 'neutral'
  return 'warning'
}

function severityColor(severity: AlertSeverity) {
  if (severity === 'critical') return 'error'
  if (severity === 'warning') return 'warning'
  if (severity === 'info') return 'info'
  return 'neutral'
}

function stateColor(state: AlertItem['state']) {
  return state === 'firing' ? 'error' : 'warning'
}

const CONTEXT_LABEL_KEYS = [
  'namespace',
  'node',
  'pod',
  'container',
  'persistentvolumeclaim',
  'job_name',
  'device',
  'mountpoint',
]

function contextLabels(alert: AlertItem): string[] {
  return CONTEXT_LABEL_KEYS
    .filter(key => Boolean(alert.labels[key]))
    .slice(0, 5)
    .map(key => `${key}=${alert.labels[key]}`)
}

function matcherLabel(matcher: { name: string; value: string; isRegex: boolean; isEqual: boolean }) {
  const operator = matcher.isEqual ? (matcher.isRegex ? '=~' : '=') : '!='
  return `${matcher.name}${operator}${matcher.value}`
}

// Tidsstämplar räknas först efter mount - server och klient ska hydrera samma sträng.
const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})

function relativeTime(date?: string | null) {
  if (!date) return '-'
  const parsed = new Date(date)
  if (Number.isNaN(parsed.getTime())) return '-'

  if (!mounted.value) {
    return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  }

  const diffMs = Date.now() - parsed.getTime()
  const minutes = Math.floor(Math.abs(diffMs) / 60000)
  const prefix = diffMs < 0 ? 'om ' : ''
  if (minutes < 1) return diffMs < 0 ? 'om en stund' : 'nyss'
  if (minutes < 60) return `${prefix}${Math.max(1, minutes)} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${prefix}${hours} tim`
  const days = Math.floor(hours / 24)
  return `${prefix}${days} ${days === 1 ? 'dag' : 'dagar'}`
}

const silenceDurationOptions = [
  { label: '15 minuter', value: 15 },
  { label: '1 timme', value: 60 },
  { label: '4 timmar', value: 240 },
  { label: '24 timmar', value: 1440 },
  { label: '7 dagar', value: 10080 },
]

const silenceScopeOptions = computed(() => {
  const options: { label: string; value: AlertSilenceScope }[] = [
    { label: 'Endast detta larm (alla labels)', value: 'instance' },
    { label: 'Alla larm med samma namn', value: 'alertname' },
  ]
  if (silenceAlert.value?.labels.namespace) {
    options.push({ label: 'Samma larm i samma namespace', value: 'namespace' })
  }
  return options
})

const silenceMatcherPreview = computed(() =>
  silenceAlert.value
    ? silenceMatchersForScope(silenceAlert.value.labels, silenceScope.value)
    : [],
)

function openSilence(alert: AlertItem) {
  silenceAlert.value = alert
  silenceScope.value = 'instance'
  silenceDuration.value = 60
  silenceComment.value = ''
  silenceError.value = null
  silenceOpen.value = true
}

function requestErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const candidate = error as {
      data?: { statusMessage?: string; message?: string }
      statusMessage?: string
      message?: string
    }
    return candidate.data?.statusMessage
      ?? candidate.data?.message
      ?? candidate.statusMessage
      ?? candidate.message
      ?? fallback
  }
  return fallback
}

async function submitSilence() {
  const alert = silenceAlert.value
  if (!alert || silenceSaving.value) return
  silenceSaving.value = true
  silenceError.value = null
  try {
    await $fetch('/api/alerts/silences', {
      method: 'POST',
      body: {
        labels: alert.labels,
        scope: silenceScope.value,
        durationMinutes: silenceDuration.value,
        comment: silenceComment.value,
      },
    })
    toast.add({
      title: 'Larmet tystat',
      description: `${alert.alertname} i ${silenceDuration.value} min`,
      color: 'success',
    })
    silenceOpen.value = false
    await refresh()
  } catch (error) {
    silenceError.value = requestErrorMessage(error, 'Kunde inte skapa tystnaden.')
  } finally {
    silenceSaving.value = false
  }
}

async function expireSilence(silence: AlertSilence) {
  if (expiringSilenceId.value) return
  expiringSilenceId.value = silence.id
  try {
    await $fetch(`/api/alerts/silences/${encodeURIComponent(silence.id)}`, {
      method: 'DELETE',
    })
    toast.add({
      title: 'Tystnaden avslutad',
      description: silence.comment || silence.id,
      color: 'success',
    })
    await refresh()
  } catch (error) {
    toast.add({
      title: 'Kunde inte avsluta tystnaden',
      description: requestErrorMessage(error, 'Försök igen.'),
      color: 'error',
    })
  } finally {
    expiringSilenceId.value = null
  }
}
</script>

<template>
  <UDashboardPanel id="larm">
    <template #header>
      <UDashboardNavbar title="Larm">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="ghost"
            :loading="status === 'pending'"
            @click="refreshAll()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="error && !data" class="flex flex-col items-center justify-center py-12 gap-4">
        <UIcon name="i-lucide-circle-x" class="size-12 text-error" />
        <p class="font-medium">
          Kunde inte läsa larmen
        </p>
        <p class="text-sm text-muted">
          {{ error.message }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-8">
        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            Larmen läses live från Prometheus (<code class="text-xs">/api/v1/alerts</code>)
            och Alertmanager (<code class="text-xs">/api/v2/alerts</code> och
            <code class="text-xs">/api/v2/silences</code>). Prometheus ser även
            <code class="text-xs">pending</code>-larm innan de når Alertmanager.
            <code class="text-xs">severity=none</code> (Watchdog/InfoInhibitor) döljs
            som standard. Tysta och avsluta tystnader kräver admin-rollen och loggas.
          </p>
        </div>

        <UAlert
          v-if="data?.errors.length"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="Vissa larmkällor kunde inte läsas"
          :description="data.errors.join(' · ')"
        />

        <div class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
          <div
            v-for="stat in stats"
            :key="stat.label"
            class="flex items-center gap-3 p-4 rounded-lg border border-default"
          >
            <UIcon :name="stat.icon" class="size-8 shrink-0" :class="stat.tone" />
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

        <section>
          <div class="flex flex-wrap items-end justify-between gap-3 mb-3">
            <div>
              <h2 class="text-lg font-medium">
                Aktiva larm
              </h2>
              <p class="text-sm text-muted">
                {{ filteredAlerts.length }} av {{ alerts.length }} larm visas.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <UInput
                v-model="search"
                placeholder="Sök larm, namespace, pod..."
                icon="i-lucide-search"
                class="w-64"
              />
              <USelect v-model="severityFilter" :items="severityOptions" class="w-48" />
              <USelect v-model="stateFilter" :items="stateOptions" class="w-40" />
              <UButton
                v-if="hiddenNoneCount"
                :variant="includeNone ? 'solid' : 'outline'"
                :color="includeNone ? 'primary' : 'neutral'"
                size="sm"
                icon="i-lucide-eye"
                @click="includeNone = !includeNone"
              >
                {{ includeNone ? 'Dölj' : 'Visa' }} severity=none ({{ hiddenNoneCount }})
              </UButton>
            </div>
          </div>

          <div v-if="status === 'pending' && !data" class="flex items-center gap-2 py-4 text-sm text-muted">
            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
            Läser larm…
          </div>
          <p v-else-if="!filteredAlerts.length" class="p-4 rounded-lg border border-default flex items-center gap-2 text-sm">
            <UIcon name="i-lucide-circle-check" class="size-4 text-success" />
            Inga larm matchar filtren.
          </p>
          <div v-else class="space-y-3">
            <article
              v-for="alert in filteredAlerts"
              :key="alert.id"
              class="rounded-lg border border-default p-4 flex flex-col gap-2"
              :class="alert.severity === 'critical' && alert.state === 'firing' ? 'border-error/40 bg-error/5' : ''"
            >
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex flex-wrap items-center gap-2 min-w-0">
                  <UBadge :color="severityColor(alert.severity)" variant="subtle" size="xs">
                    {{ severityLabels[alert.severity] }}
                  </UBadge>
                  <UBadge :color="stateColor(alert.state)" variant="subtle" size="xs">
                    {{ alert.state }}
                  </UBadge>
                  <span class="font-medium text-highlighted break-words">
                    {{ alert.alertname }}
                  </span>
                  <UBadge
                    v-if="alert.silenced"
                    color="neutral"
                    variant="subtle"
                    size="xs"
                  >
                    <UIcon name="i-lucide-bell-off" class="size-3" />
                    Tystad
                  </UBadge>
                  <UBadge
                    v-if="alert.inhibited"
                    color="neutral"
                    variant="subtle"
                    size="xs"
                  >
                    <UIcon name="i-lucide-shield" class="size-3" />
                    Inhibierad
                  </UBadge>
                </div>
                <span class="text-xs text-muted shrink-0">
                  {{ relativeTime(alert.activeAt) }}
                </span>
              </div>

              <p v-if="alert.summary" class="text-sm text-highlighted">
                {{ alert.summary }}
              </p>
              <p
                v-if="alert.description && alert.description !== alert.summary"
                class="text-sm text-muted break-words"
              >
                {{ alert.description }}
              </p>

              <div
                v-if="contextLabels(alert).length"
                class="flex flex-wrap items-center gap-1.5"
              >
                <UBadge
                  v-for="label in contextLabels(alert)"
                  :key="label"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                  class="font-mono"
                >
                  {{ label }}
                </UBadge>
              </div>

              <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-default">
                <span v-if="alert.activeAt" class="text-xs text-muted">
                  Aktiv sedan {{ relativeTime(alert.activeAt) }}
                </span>
                <span v-if="alert.value" class="text-xs text-muted font-mono">
                  värde {{ alert.value }}
                </span>
                <div class="ml-auto flex flex-wrap items-center gap-2">
                  <UButton
                    v-if="isAdmin"
                    size="xs"
                    variant="subtle"
                    color="warning"
                    icon="i-lucide-bell-off"
                    @click="openSilence(alert)"
                  >
                    Tysta
                  </UButton>
                  <UButton
                    size="xs"
                    variant="subtle"
                    color="neutral"
                    :icon="copiedId === alert.id ? 'i-lucide-check' : 'i-lucide-copy'"
                    @click="copyAlert(alert)"
                  >
                    {{ copiedId === alert.id ? 'Kopierat' : 'Kopiera larminfo' }}
                  </UButton>
                  <UButton
                    v-if="alert.runbookUrl"
                    :to="alert.runbookUrl"
                    target="_blank"
                    size="xs"
                    variant="subtle"
                    color="neutral"
                    icon="i-lucide-book-open"
                  >
                    Runbook
                  </UButton>
                </div>
              </div>
            </article>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-1">
            Tystnader
          </h2>
          <p class="text-sm text-muted mb-3">
            Aktiva tystnader i Alertmanager. Tystnader kan skapas och avslutas av admin.
          </p>
          <p
            v-if="!data?.silences.length"
            class="p-4 rounded-lg border border-default flex items-center gap-2 text-sm"
          >
            <UIcon name="i-lucide-volume-2" class="size-4 text-muted" />
            Inga aktiva tystnader.
          </p>
          <div v-else class="space-y-2">
            <div
              v-for="silence in data?.silences ?? []"
              :key="silence.id"
              class="rounded-lg border border-default p-4 flex flex-col gap-2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <UBadge color="info" variant="subtle" size="xs">
                    {{ silence.state }}
                  </UBadge>
                  <span class="text-sm font-medium text-highlighted">
                    {{ silence.comment || 'Tystnad utan kommentar' }}
                  </span>
                </div>
                <div class="flex items-center gap-2">
                  <span class="text-xs text-muted">
                    {{ silence.createdBy }}
                  </span>
                  <UButton
                    v-if="isAdmin"
                    size="xs"
                    variant="subtle"
                    color="error"
                    icon="i-lucide-x"
                    :loading="expiringSilenceId === silence.id"
                    @click="expireSilence(silence)"
                  >
                    Avsluta
                  </UButton>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <UBadge
                  v-for="(matcher, index) in silence.matchers"
                  :key="`${silence.id}-${matcher.name}-${index}`"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                  class="font-mono"
                >
                  {{ matcherLabel(matcher) }}
                </UBadge>
              </div>
              <p v-if="silence.endsAt" class="text-xs text-muted">
                Går ut {{ relativeTime(silence.endsAt) }}
              </p>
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

        <UModal
          v-model:open="silenceOpen"
          :title="silenceAlert ? 'Tysta ' + silenceAlert.alertname : 'Tysta larm'"
          description="Skapar en tystnad i Alertmanager. Den kan avslutas när som helst."
        >
          <template #body>
            <div class="space-y-4">
              <UAlert
                v-if="silenceError"
                color="error"
                variant="subtle"
                icon="i-lucide-triangle-alert"
                :description="silenceError"
              />
              <UFormField label="Omfång" help="Välj vilka larm som ska tystas.">
                <USelect
                  v-model="silenceScope"
                  :items="silenceScopeOptions"
                  class="w-full"
                />
              </UFormField>
              <div>
                <p class="text-sm font-medium mb-1.5">
                  Matchers
                </p>
                <div class="flex flex-wrap items-center gap-1.5">
                  <UBadge
                    v-for="matcher in silenceMatcherPreview"
                    :key="`${matcher.name}-${matcher.value}`"
                    color="neutral"
                    variant="subtle"
                    size="xs"
                    class="font-mono"
                  >
                    {{ matcher.name }}={{ matcher.value }}
                  </UBadge>
                </div>
                <p class="text-xs text-muted mt-1.5">
                  Alertmanager matchar larmens labels exakt.
                </p>
              </div>
              <UFormField label="Varaktighet">
                <USelect
                  v-model="silenceDuration"
                  :items="silenceDurationOptions"
                  class="w-full"
                />
              </UFormField>
              <UFormField
                label="Kommentar"
                help="Tomt = standardkommentaren. Skriv gärna varför tystnaden skapas."
              >
                <UInput
                  v-model="silenceComment"
                  placeholder="T.ex. planerat underhåll"
                  maxlength="300"
                  class="w-full"
                />
              </UFormField>
            </div>
          </template>
          <template #footer>
            <div class="flex justify-end gap-2 w-full">
              <UButton
                color="neutral"
                variant="ghost"
                :disabled="silenceSaving"
                @click="silenceOpen = false"
              >
                Avbryt
              </UButton>
              <UButton
                icon="i-lucide-bell-off"
                color="warning"
                :loading="silenceSaving"
                @click="submitSilence"
              >
                Tysta larm
              </UButton>
            </div>
          </template>
        </UModal>
    </template>
  </UDashboardPanel>
</template>
