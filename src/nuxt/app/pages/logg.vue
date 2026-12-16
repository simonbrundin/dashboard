<script setup lang="ts">
import type {
  PortalAuditEntry,
  PortalAuditPage,
  PortalAuditStatus,
  PortalRole,
} from '#shared/types/portalAudit'
import { portalActionLabel } from '#shared/utils/portalAuth'

interface PortalMe {
  authenticated: boolean
  role: PortalRole
  actor: string
  source: string
  displayName: string | null
}

useHead({
  title: 'Aktivitetslogg | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Aktivitetslogg för portalens skrivande åtgärder: vem som gjorde vad, när och med vilket utfall.',
    },
  ],
})

const LIMIT = 200

const { data, error, status, refresh } = await useFetch<PortalAuditPage>('/api/audit', {
  query: { limit: LIMIT },
  lazy: true,
})

const { data: me } = await useFetch<PortalMe>('/api/portal/me', { lazy: true })

const search = ref('')
const statusFilter = ref<'all' | PortalAuditStatus>('all')
const actionFilter = ref('all')

const events = computed(() => data.value?.events ?? [])

const statusOptions = [
  { label: 'Alla utfall', value: 'all' },
  { label: 'Lyckades', value: 'success' },
  { label: 'Fel', value: 'error' },
  { label: 'Nekad', value: 'denied' },
]

const actionOptions = computed(() => {
  const unique = [...new Set(events.value.map(event => event.action))]
  return [
    { label: 'Alla åtgärder', value: 'all' },
    ...unique.map(action => ({ label: portalActionLabel(action), value: action })),
  ]
})

const filteredEvents = computed(() => {
  const query = search.value.trim().toLowerCase()
  return events.value.filter((event) => {
    if (statusFilter.value !== 'all' && event.status !== statusFilter.value) {
      return false
    }
    if (actionFilter.value !== 'all' && event.action !== actionFilter.value) {
      return false
    }
    if (!query) return true
    return [
      event.actor,
      event.action,
      portalActionLabel(event.action),
      event.targetType ?? '',
      event.targetId ?? '',
      event.summary ?? '',
    ]
      .join(' ')
      .toLowerCase()
      .includes(query)
  })
})

const stats = computed(() => {
  const list = events.value
  return [
    {
      label: 'Händelser',
      value: data.value?.total ?? 0,
      icon: 'i-lucide-scroll-text',
      tone: 'text-muted',
    },
    {
      label: 'Visade',
      value: filteredEvents.value.length,
      icon: 'i-lucide-filter',
      tone: 'text-muted',
    },
    {
      label: 'Nekade',
      value: list.filter(event => event.status === 'denied').length,
      icon: 'i-lucide-shield-off',
      tone: list.some(event => event.status === 'denied') ? 'text-warning' : 'text-muted',
    },
    {
      label: 'Fel',
      value: list.filter(event => event.status === 'error').length,
      icon: 'i-lucide-circle-x',
      tone: list.some(event => event.status === 'error') ? 'text-error' : 'text-muted',
    },
  ]
})

const statusLabels: Record<PortalAuditStatus, string> = {
  success: 'Lyckades',
  error: 'Fel',
  denied: 'Nekad',
}

const roleLabels: Record<PortalRole, string> = {
  admin: 'admin',
  viewer: 'viewer',
  anonymous: 'anonym',
}

function statusColor(value: PortalAuditStatus) {
  if (value === 'success') return 'success'
  if (value === 'error') return 'error'
  return 'warning'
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

function exactTime(date?: string | null) {
  if (!date) return ''
  const parsed = new Date(date)
  if (Number.isNaN(parsed.getTime())) return ''
  return parsed.toLocaleString('sv-SE')
}

function detailMessage(event: PortalAuditEntry): string | null {
  const message = event.detail?.message ?? event.detail?.reason
  return typeof message === 'string' && message ? message : null
}
</script>

<template>
  <UDashboardPanel id="logg">
    <template #header>
      <UDashboardNavbar title="Aktivitetslogg">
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
      <div v-if="error && !data" class="flex flex-col items-center justify-center py-12 gap-4">
        <UIcon name="i-lucide-circle-x" class="size-12 text-error" />
        <p class="font-medium">
          Kunde inte läsa aktivitetsloggen
        </p>
        <p class="text-sm text-muted">
          {{ error.message }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-8">
        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            Varje skrivande åtgärd i portalen loggas här - vem som gjorde den,
            vad som gjordes och om det lyckades. Även nekade försök loggas.
            Loggen skrivs till <code class="text-xs">portal_audit_log</code> och
            läses via <code class="text-xs">/api/audit</code>.
          </p>
          <p v-if="me" class="text-muted mt-2">
            Din identitet:
            <span class="text-highlighted font-medium">{{ me.actor }}</span>
            ({{ roleLabels[me.role] }}<template v-if="me.source === 'dev'">, lokalt dev-konto</template>).
            Skrivande åtgärder kräver admin-rollen.
          </p>
          <p v-else-if="me === null" class="text-warning mt-2">
            Kunde inte läsa din identitet från gatewayns ID-token.
          </p>
        </div>

        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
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
                Händelser
              </h2>
              <p class="text-sm text-muted">
                {{ filteredEvents.length }} av {{ events.length }} senaste händelser visas
                (totalt {{ data?.total ?? 0 }}).
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <UInput
                v-model="search"
                placeholder="Sök aktör, tjänst, nod..."
                icon="i-lucide-search"
                class="w-60"
              />
              <USelect v-model="statusFilter" :items="statusOptions" class="w-40" />
              <USelect v-model="actionFilter" :items="actionOptions" class="w-56" />
            </div>
          </div>

          <div v-if="status === 'pending' && !data" class="flex items-center gap-2 py-4 text-sm text-muted">
            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
            Läser aktivitetsloggen…
          </div>
          <p v-else-if="!filteredEvents.length" class="p-4 rounded-lg border border-default flex items-center gap-2 text-sm">
            <UIcon name="i-lucide-circle-check" class="size-4 text-muted" />
            Inga händelser matchar filtren.
          </p>
          <div v-else class="space-y-2">
            <article
              v-for="event in filteredEvents"
              :key="event.id"
              class="rounded-lg border border-default p-4 flex flex-col gap-2"
            >
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex flex-wrap items-center gap-2 min-w-0">
                  <UBadge :color="statusColor(event.status)" variant="subtle" size="xs">
                    {{ statusLabels[event.status] }}
                  </UBadge>
                  <span class="font-medium text-highlighted break-words">
                    {{ portalActionLabel(event.action) }}
                  </span>
                  <UBadge
                    color="neutral"
                    variant="subtle"
                    size="xs"
                    class="font-mono"
                  >
                    {{ event.actor }}
                  </UBadge>
                  <UBadge color="neutral" variant="subtle" size="xs">
                    {{ roleLabels[event.actorRole] }}
                  </UBadge>
                </div>
                <span
                  class="text-xs text-muted shrink-0"
                  :title="exactTime(event.createdAt)"
                >
                  {{ relativeTime(event.createdAt) }}
                </span>
              </div>

              <p v-if="event.summary" class="text-sm text-highlighted">
                {{ event.summary }}
              </p>

              <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
                <span v-if="event.targetId" class="font-mono">
                  {{ event.targetType || 'mål' }}: {{ event.targetId }}
                </span>
                <span v-if="event.sourceIp" class="font-mono">
                  från {{ event.sourceIp }}
                </span>
                <span v-if="detailMessage(event)" class="text-error break-words">
                  {{ detailMessage(event) }}
                </span>
              </div>
            </article>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
