<script setup lang="ts">
import type {
  CatalogActionResult,
  CatalogComponentType,
  CatalogHistoryEntry,
  CatalogLifecycle,
  CatalogLinkKind,
  CatalogOverview,
  CatalogStatus,
} from '#shared/types/catalog'
import type { CatalogServiceDetail } from '#shared/types/catalogInsights'
import type { SloStatus } from '#shared/types/slo'
import type { UptimeKumaResponse } from '#shared/types/uptimeKuma'
import { isFullCommitSha } from '#shared/utils/catalogActions'
import {
  buildServiceDetail,
  catalogComponentPath,
} from '#shared/utils/catalogInsights'
import {
  formatBudgetRemaining,
  formatDowntime,
  sloForService,
  sloStatusLabel,
} from '#shared/utils/slo'
import {
  formatCertDays,
  formatUptime,
} from '#shared/utils/uptimeKuma'

const route = useRoute()
const toast = useToast()

const componentId = computed(() => {
  const param = route.params.id
  return Array.isArray(param) ? param.join('/') : String(param ?? '')
})

const { data, error, status, refresh } = await useFetch<CatalogOverview>('/api/catalog', {
  lazy: true,
})

const { data: uptime } = await useFetch<UptimeKumaResponse>('/api/uptime-kuma', {
  lazy: true,
})

const detail = computed<CatalogServiceDetail | null>(() =>
  data.value ? buildServiceDetail(data.value, componentId.value) : null,
)
const service = computed(() => detail.value?.service ?? null)

// Tillförlitlighet: Uptime Kuma-monitorn får tjänstens 30-dagarsupptid och
// tjänstens tier (eller slo-annotation) sätter målet.
const reliability = computed(() => {
  if (!service.value) return null
  const monitors = uptime.value?.ok ? uptime.value.monitors : []
  return sloForService(service.value, monitors)
})
const reliabilityCards = computed(() => {
  const current = reliability.value
  const monitor = current?.monitor
  const budget = current?.budget
  if (!current || !monitor || !budget) return null

  return {
    monitorName: monitor.name,
    status: budget.status,
    target: formatUptime(budget.target),
    uptime30d: formatUptime(monitor.uptime30d),
    uptime1d: monitor.uptime1d === null ? null : formatUptime(monitor.uptime1d),
    allowedDowntime: formatDowntime(budget.allowedDowntimeMinutes),
    downtime: formatDowntime(budget.downtimeMinutes),
    budgetRemaining: formatBudgetRemaining(budget),
    certDays: formatCertDays(monitor.certDaysRemaining),
    barWidth: budget.budgetUsedRatio === null
      ? null
      : Math.min(100, Math.max(0, budget.budgetUsedRatio * 100)),
  }
})

function sloColor(value: SloStatus): 'success' | 'warning' | 'error' | 'neutral' {
  if (value === 'ok') return 'success'
  if (value === 'at-risk') return 'warning'
  if (value === 'breached') return 'error'
  return 'neutral'
}

function sloBarColor(value: SloStatus) {
  if (value === 'ok') return 'bg-success'
  if (value === 'at-risk') return 'bg-warning'
  if (value === 'breached') return 'bg-error'
  return 'bg-elevated'
}
const repository = computed(() =>
  data.value?.repositories.find(
    item => item.id === componentId.value || item.name === componentId.value,
  ) ?? null,
)

const loading = computed(() => status.value === 'pending' && !data.value)
const missing = computed(() => data.value !== undefined && !service.value && !repository.value)

useHead({
  title: computed(() =>
    service.value
      ? `${service.value.name} | Katalog | Dashboard`
      : repository.value
        ? `${repository.value.name} | Katalog | Dashboard`
        : 'Katalog | Dashboard',
  ),
  meta: [
    {
      name: 'description',
      content:
        'Detaljvy för en tjänst eller komponent i tjänstekatalogen: metadata, beroenden, länkar och reconcile-historik.',
    },
  ],
})

const typeLabels: Record<CatalogComponentType, string> = {
  service: 'Tjänst',
  website: 'Webbplats',
  library: 'Bibliotek',
  tool: 'Verktyg',
  platform: 'Plattform',
  other: 'Övrigt',
}

const lifecycleLabels: Record<CatalogLifecycle, string> = {
  production: 'Produktion',
  experimental: 'Experiment',
  deprecated: 'Utfasad',
}

const statusLabels: Record<CatalogStatus, string> = {
  Ready: 'Ready',
  Progressing: 'Progressing',
  NotReady: 'Not ready',
  Unknown: 'Okänd',
}

function lifecycleColor(value: CatalogLifecycle): 'success' | 'info' | 'neutral' {
  if (value === 'production') return 'success'
  if (value === 'experimental') return 'info'
  return 'neutral'
}

function statusColor(value: CatalogStatus): 'success' | 'info' | 'error' | 'neutral' {
  if (value === 'Ready') return 'success'
  if (value === 'Progressing') return 'info'
  if (value === 'NotReady') return 'error'
  return 'neutral'
}

function linkIcon(kind: CatalogLinkKind): string {
  switch (kind) {
    case 'repo':
      return 'i-simple-icons-github'
    case 'url':
      return 'i-lucide-external-link'
    case 'docs':
      return 'i-lucide-book-open'
    case 'runbook':
      return 'i-lucide-clipboard-list'
    case 'homepage':
      return 'i-lucide-globe'
    default:
      return 'i-lucide-external-link'
  }
}

// Tidsstämplar räknas först efter mount - annars hydrerar server och klient
// olika relativa tider.
const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})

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

const reconcilePending = ref(false)
const confirmRollback = ref<CatalogHistoryEntry | null>(null)
const rollbackPending = ref<string | null>(null)
const rollbackResult = ref<CatalogActionResult | null>(null)

function errorMessage(error: unknown): string {
  const err = error as {
    data?: { message?: string; statusMessage?: string }
    message?: string
  }
  return err.data?.message ?? err.data?.statusMessage ?? err.message ?? 'Okänt fel'
}

async function runReconcile() {
  const current = service.value
  if (!current || reconcilePending.value) return
  reconcilePending.value = true
  try {
    const result = await $fetch<CatalogActionResult>('/api/catalog/reconcile', {
      method: 'POST',
      body: { id: current.id },
    })
    toast.add({
      title: 'Reconcile begärd',
      description: result.message,
      color: 'success',
    })
    await refresh()
  } catch (error: unknown) {
    toast.add({
      title: 'Kunde inte begära reconcile',
      description: errorMessage(error),
      color: 'error',
    })
  } finally {
    reconcilePending.value = false
  }
}

function canRollback(entry: CatalogHistoryEntry): boolean {
  const current = service.value
  if (!current?.repo || !current.path) return false
  return isFullCommitSha(entry.commit) && entry.commit !== current.commit
}

function openRollback(entry: CatalogHistoryEntry) {
  if (rollbackPending.value !== null) return
  confirmRollback.value = entry
}

function closeRollbackModal(open: boolean) {
  if (!open && rollbackPending.value === null) confirmRollback.value = null
}

async function runRollback() {
  const current = service.value
  const target = confirmRollback.value
  if (!current || !target || rollbackPending.value !== null) return
  rollbackPending.value = target.commit
  try {
    const result = await $fetch<CatalogActionResult>('/api/catalog/rollback', {
      method: 'POST',
      body: { id: current.id, commit: target.commit },
    })
    rollbackResult.value = result
    confirmRollback.value = null
    toast.add({
      title: result.url ? 'Rollback-PR skapad' : 'Rollback',
      description: result.message,
      color: 'success',
    })
  } catch (error: unknown) {
    toast.add({
      title: 'Kunde inte skapa rollback-PR',
      description: errorMessage(error),
      color: 'error',
    })
  } finally {
    rollbackPending.value = null
  }
}
</script>

<template>
  <UDashboardPanel id="katalog-detalj">
    <template #header>
      <UDashboardNavbar :title="service?.name ?? repository?.name ?? 'Katalog'">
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
            :loading="status === 'pending'"
            @click="refresh()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="error" class="flex flex-col items-center justify-center py-12 gap-4">
        <UIcon name="i-lucide-circle-x" class="size-12 text-error" />
        <p class="text-muted">
          Kunde inte läsa katalogen
        </p>
        <p class="text-sm text-muted">
          {{ error.message }}
        </p>
      </div>

      <div v-else-if="loading" class="flex items-center justify-center py-12">
        <UIcon name="i-lucide-loader-circle" class="size-6 text-muted animate-spin" />
      </div>

      <div v-else-if="missing" class="flex flex-col items-center justify-center gap-4 py-12">
        <UIcon name="i-lucide-search-x" class="size-12 text-muted" />
        <p class="font-medium">
          Hittade ingen komponent med id:t
        </p>
        <code class="text-xs text-muted">{{ componentId }}</code>
        <UButton
to="/katalog"
variant="outline"
color="neutral"
icon="i-lucide-arrow-left">
          Tillbaka till katalogen
        </UButton>
      </div>

      <!-- Tjänst -->
      <div v-else-if="detail && service" class="mx-auto w-full max-w-5xl p-4 sm:p-6 space-y-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="flex items-start gap-4 min-w-0">
            <span class="flex items-center justify-center size-12 rounded-lg bg-elevated ring ring-inset ring-default shrink-0">
              <UIcon :name="service.icon" class="size-6 text-primary" />
            </span>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="text-2xl font-semibold text-highlighted">
                  {{ service.name }}
                </h1>
                <UBadge :color="lifecycleColor(service.lifecycle)" size="xs" variant="subtle">
                  {{ lifecycleLabels[service.lifecycle] }}
                </UBadge>
                <UBadge color="neutral" size="xs" variant="subtle">
                  {{ typeLabels[service.type] }}
                </UBadge>
                <UBadge
v-if="service.tier !== null"
color="primary"
size="xs"
variant="subtle">
                  Tier {{ service.tier }}
                </UBadge>
              </div>
              <p class="text-muted mt-1">
                {{ service.description || 'Ingen beskrivning' }}
              </p>
              <div class="flex flex-wrap items-center gap-2 mt-2 text-xs">
                <UBadge color="neutral" variant="subtle" size="xs">
                  <UIcon name="i-lucide-user" class="size-3" />
                  {{ service.owner }}
                </UBadge>
                <UBadge color="neutral" variant="subtle" size="xs">
                  <UIcon name="i-lucide-layers" class="size-3" />
                  {{ service.system }}
                </UBadge>
                <UBadge color="neutral" variant="subtle" size="xs">
                  <UIcon name="i-lucide-box" class="size-3" />
                  {{ service.namespace }}
                </UBadge>
                <UBadge :color="statusColor(service.status)" variant="subtle" size="xs">
                  Flux {{ statusLabels[service.status] }}
                </UBadge>
              </div>
            </div>
          </div>
          <UBadge
            :color="service.healthy ? 'success' : 'error'"
            variant="subtle"
            size="sm"
          >
            <UIcon
              :name="service.healthy ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
              class="size-3.5"
            />
            {{ service.healthy ? 'Frisk' : 'Degraderad' }}
          </UBadge>
        </div>

        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div class="p-4 rounded-lg border border-default">
            <p class="text-xs text-muted">
              Deployment
            </p>
            <p class="font-mono text-sm mt-1 truncate">
              {{ service.branch || '-' }}@{{ shortSha(service.commit) }}
            </p>
          </div>
          <div class="p-4 rounded-lg border border-default">
            <p class="text-xs text-muted">
              Workloads
            </p>
            <p class="text-sm mt-1">
              <template v-if="service.workloads">
                {{ service.workloads.readyReplicas }}/{{ service.workloads.desiredReplicas }} redo
                · {{ service.workloads.deployments }} deployment
              </template>
              <template v-else>
                -
              </template>
            </p>
          </div>
          <div class="p-4 rounded-lg border border-default">
            <p class="text-xs text-muted">
              Senaste reconcile
            </p>
            <p class="text-sm mt-1">
              {{ timeLabel(service.lastReconciled) }}
            </p>
          </div>
          <div class="p-4 rounded-lg border border-default">
            <p class="text-xs text-muted">
              Preview-miljöer
            </p>
            <p class="text-sm mt-1">
              {{ service.previewEnvironments }}
            </p>
          </div>
        </div>

        <section v-if="service.links.length">
          <h2 class="text-lg font-medium mb-3">
            Länkar
          </h2>
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              v-for="link in service.links"
              :key="link.url"
              :to="link.url"
              target="_blank"
              size="sm"
              variant="subtle"
              color="neutral"
              :icon="linkIcon(link.kind)"
            >
              {{ link.label }}
            </UButton>
          </div>
        </section>

        <section v-if="reliability">
          <div class="flex items-center justify-between gap-3 mb-3">
            <h2 class="text-lg font-medium">
              Tillförlitlighet
            </h2>
            <UBadge
              v-if="reliabilityCards"
              :color="sloColor(reliabilityCards.status)"
              variant="subtle"
              size="xs"
            >
              {{ sloStatusLabel(reliabilityCards.status) }}
            </UBadge>
          </div>

          <div
            v-if="reliabilityCards"
            class="grid grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <div class="p-4 rounded-lg border border-default">
              <p class="text-xs text-muted">
                Upptid 30 d
              </p>
              <p class="font-mono text-sm mt-1">
                {{ reliabilityCards.uptime30d }}
              </p>
              <p v-if="reliabilityCards.uptime1d" class="text-xs text-muted">
                1 d: {{ reliabilityCards.uptime1d }}
              </p>
            </div>
            <div class="p-4 rounded-lg border border-default">
              <p class="text-xs text-muted">
                SLO-mål
              </p>
              <p class="font-mono text-sm mt-1">
                {{ reliabilityCards.target }}
              </p>
              <p class="text-xs text-muted">
                Tillåten nedtid {{ reliabilityCards.allowedDowntime }}/30 d
              </p>
            </div>
            <div class="p-4 rounded-lg border border-default">
              <p class="text-xs text-muted">
                Felbudget
              </p>
              <p class="text-sm mt-1">
                {{ reliabilityCards.budgetRemaining }}
              </p>
              <div
                v-if="reliabilityCards.barWidth !== null"
                class="h-1.5 rounded-full bg-elevated mt-2 overflow-hidden"
              >
                <div
                  class="h-full rounded-full"
                  :class="sloBarColor(reliabilityCards.status)"
                  :style="{ width: `${reliabilityCards.barWidth}%` }"
                />
              </div>
              <p class="text-xs text-muted mt-1">
                Nedtid {{ reliabilityCards.downtime }}
              </p>
            </div>
            <div class="p-4 rounded-lg border border-default">
              <p class="text-xs text-muted">
                Certifikat
              </p>
              <p class="font-mono text-sm mt-1">
                {{ reliabilityCards.certDays }}
              </p>
              <p class="text-xs text-muted">
                {{ reliabilityCards.monitorName }}
              </p>
            </div>
          </div>

          <div
            v-else
            class="rounded-lg border border-default p-4 text-sm text-muted"
          >
            Ingen Uptime Kuma-monitor bevakar
            <code class="text-xs">{{ reliability.url }}</code>.
            <NuxtLink to="/katalog/slo" class="text-primary hover:underline">
              Tillförlitlighet
            </NuxtLink>
            visar tjänster som saknar monitor.
          </div>
        </section>

        <CatalogSecuritySection :security="service.security" />

        <section>
          <h2 class="text-lg font-medium mb-3">
            Åtgärder
          </h2>
          <div class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default">
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium text-highlighted">
                Reconcile
              </p>
              <p class="text-xs text-muted">
                Sätter Flux-annoteringen reconcile.fluxcd.io/requestedAt på kustomizationen
                {{ service.kustomization }} så att den synkar om direkt i stället för att vänta på intervallet.
              </p>
            </div>
            <UButton
              icon="i-lucide-refresh-cw"
              size="sm"
              variant="subtle"
              color="neutral"
              :loading="reconcilePending"
              @click="runReconcile"
            >
              Reconcile nu
            </UButton>
          </div>

          <div
            v-if="rollbackResult"
            class="mt-3 flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-default"
          >
            <div class="flex items-center gap-2 min-w-0">
              <UIcon name="i-lucide-circle-check" class="size-4 text-success shrink-0" />
              <span class="text-sm truncate">{{ rollbackResult.message }}</span>
            </div>
            <UButton
              v-if="rollbackResult.url"
              :to="rollbackResult.url"
              target="_blank"
              size="sm"
              variant="subtle"
              color="neutral"
              icon="i-simple-icons-github"
            >
              Öppna PR{{ rollbackResult.prNumber ? ` #${rollbackResult.prNumber}` : '' }}
            </UButton>
          </div>

          <p v-if="service.repo && service.path" class="text-xs text-muted mt-3">
            Rollback öppnar en PR i tjänstens repo som återställer filerna under
            <code class="text-xs">{{ service.path }}/</code> till vald revision i historiken.
            Inget ändras i klustret förrän PR:en mergas.
          </p>
        </section>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section>
            <h2 class="text-lg font-medium mb-3">
              Beroenden
            </h2>
            <p v-if="!detail.dependencies.length" class="text-sm text-muted">
              Inga beroenden angivna.
            </p>
            <div v-else class="space-y-2">
              <div
                v-for="dependency in detail.dependencies"
                :key="`${dependency.kind}-${dependency.name}`"
                class="flex items-center justify-between gap-3 p-3 rounded-lg border border-default"
              >
                <div class="flex items-center gap-2 min-w-0">
                  <UIcon
                    :name="dependency.kind === 'database' ? 'i-lucide-database' : 'i-lucide-blocks'"
                    class="size-4 text-muted shrink-0"
                  />
                  <NuxtLink
                    v-if="dependency.targetId"
                    :to="catalogComponentPath(dependency.targetId)"
                    class="text-sm font-medium text-highlighted hover:underline truncate"
                  >
                    {{ dependency.name }}
                  </NuxtLink>
                  <span v-else class="text-sm truncate">{{ dependency.name }}</span>
                  <span v-if="dependency.detail" class="text-xs text-muted truncate">
                    · {{ dependency.detail }}
                  </span>
                </div>
                <UBadge
                  :color="dependency.kind === 'database' ? 'info' : 'neutral'"
                  variant="subtle"
                  size="xs"
                >
                  {{ dependency.kind === 'database' ? 'Databas' : 'Komponent' }}
                </UBadge>
              </div>
            </div>
          </section>

          <section>
            <h2 class="text-lg font-medium mb-3">
              Används av
            </h2>
            <p v-if="!detail.dependents.length" class="text-sm text-muted">
              Ingen annan tjänst anger den här som beroende.
            </p>
            <div v-else class="space-y-2">
              <NuxtLink
                v-for="dependent in detail.dependents"
                :key="dependent.id"
                :to="catalogComponentPath(dependent.id)"
                class="flex items-center justify-between gap-3 p-3 rounded-lg border border-default hover:bg-elevated/50 transition-colors"
              >
                <div class="flex items-center gap-2 min-w-0">
                  <UIcon name="i-lucide-blocks" class="size-4 text-muted shrink-0" />
                  <span class="text-sm font-medium text-highlighted truncate">
                    {{ dependent.name }}
                  </span>
                  <span class="text-xs text-muted">· {{ dependent.owner }}</span>
                </div>
                <UBadge :color="dependent.healthy ? 'success' : 'error'" variant="subtle" size="xs">
                  {{ dependent.healthy ? 'Frisk' : 'Degraderad' }}
                </UBadge>
              </NuxtLink>
            </div>
          </section>
        </div>

        <section>
          <h2 class="text-lg font-medium mb-3">
            Reconcile-historik
          </h2>
          <p v-if="!service.history.length" class="text-sm text-muted">
            Flux har ingen historik för den här kustomizationen ännu.
          </p>
          <div v-else class="space-y-2">
            <div
              v-for="(entry, index) in service.history.slice(0, 10)"
              :key="`${entry.commit}-${entry.reconciledAt}-${index}`"
              class="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-default"
            >
              <div class="flex items-center gap-2 min-w-0 text-sm">
                <UIcon
                  :name="entry.success ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
                  :class="entry.success ? 'text-success' : 'text-error'"
                  class="size-4 shrink-0"
                />
                <span class="font-mono text-xs">{{ shortSha(entry.commit) }}</span>
                <span class="text-muted">{{ entry.branch || '-' }}</span>
                <span v-if="entry.status" class="text-xs text-muted">
                  · {{ entry.status }}
                </span>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <span class="text-xs text-muted">
                  {{ timeLabel(entry.reconciledAt) }}
                </span>
                <UButton
                  v-if="canRollback(entry)"
                  size="xs"
                  variant="subtle"
                  color="neutral"
                  icon="i-lucide-rotate-ccw"
                  :loading="rollbackPending === entry.commit"
                  @click="openRollback(entry)"
                >
                  Rulla tillbaka
                </UButton>
              </div>
            </div>
          </div>
        </section>

        <section v-if="service.tags.length">
          <h2 class="text-lg font-medium mb-3">
            Taggar
          </h2>
          <div class="flex flex-wrap items-center gap-1.5">
            <UBadge
              v-for="tag in service.tags"
              :key="tag"
              color="neutral"
              variant="subtle"
              size="xs"
            >
              {{ tag }}
            </UBadge>
          </div>
        </section>
      </div>

      <!-- Komponent utanför driften (GitHub-repo) -->
      <div v-else-if="repository" class="mx-auto w-full max-w-5xl p-4 sm:p-6 space-y-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="flex items-start gap-4 min-w-0">
            <span class="flex items-center justify-center size-12 rounded-lg bg-elevated ring ring-inset ring-default shrink-0">
              <UIcon :name="repository.icon" class="size-6 text-primary" />
            </span>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="text-2xl font-semibold text-highlighted">
                  {{ repository.name }}
                </h1>
                <UBadge :color="lifecycleColor(repository.lifecycle)" size="xs" variant="subtle">
                  {{ lifecycleLabels[repository.lifecycle] }}
                </UBadge>
                <UBadge color="neutral" size="xs" variant="subtle">
                  {{ typeLabels[repository.type] }}
                </UBadge>
                <UBadge
v-if="repository.archived"
color="neutral"
size="xs"
variant="subtle">
                  Arkiverad
                </UBadge>
              </div>
              <p class="text-muted mt-1">
                {{ repository.description || 'Ingen beskrivning' }}
              </p>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div class="p-4 rounded-lg border border-default">
            <p class="text-xs text-muted">
              Ägare
            </p>
            <p class="text-sm mt-1">
              {{ repository.owner }}
            </p>
          </div>
          <div class="p-4 rounded-lg border border-default">
            <p class="text-xs text-muted">
              Språk
            </p>
            <p class="text-sm mt-1">
              {{ repository.language || '-' }}
            </p>
          </div>
          <div class="p-4 rounded-lg border border-default">
            <p class="text-xs text-muted">
              Synlighet
            </p>
            <p class="text-sm mt-1">
              {{ repository.private ? 'Private' : 'Publik' }}
            </p>
          </div>
          <div class="p-4 rounded-lg border border-default">
            <p class="text-xs text-muted">
              Senaste push
            </p>
            <p class="text-sm mt-1">
              {{ timeLabel(repository.pushedAt) }}
            </p>
          </div>
        </div>

        <section v-if="repository.links.length">
          <h2 class="text-lg font-medium mb-3">
            Länkar
          </h2>
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              v-for="link in repository.links"
              :key="link.url"
              :to="link.url"
              target="_blank"
              size="sm"
              variant="subtle"
              color="neutral"
              :icon="linkIcon(link.kind)"
            >
              {{ link.label }}
            </UButton>
          </div>
        </section>

        <section v-if="repository.tags.length">
          <h2 class="text-lg font-medium mb-3">
            Taggar
          </h2>
          <div class="flex flex-wrap items-center gap-1.5">
            <UBadge
              v-for="tag in repository.tags"
              :key="tag"
              color="neutral"
              variant="subtle"
              size="xs"
            >
              {{ tag }}
            </UBadge>
          </div>
        </section>
      </div>

      <UModal
        :open="confirmRollback !== null"
        :title="`Rulla tillbaka ${service?.name ?? ''}?`"
        :description="confirmRollback && service ? `Öppnar en PR i ${service.repo} som återställer ${service.path}/ till revision ${shortSha(confirmRollback.commit)}. Inget deployas förrän PR:en mergas.` : undefined"
        @update:open="closeRollbackModal"
      >
        <template #body>
          <div v-if="confirmRollback" class="space-y-2 text-sm">
            <p>
              Revisionen <code class="text-xs">{{ shortSha(confirmRollback.commit) }}</code>
              <span v-if="confirmRollback.reconciledAt"> · {{ timeLabel(confirmRollback.reconciledAt) }}</span>
              <span v-if="confirmRollback.status"> · {{ confirmRollback.status }}</span>
            </p>
            <p class="text-muted">
              Filerna under <code class="text-xs">{{ service?.path }}/</code> i
              <code class="text-xs">{{ service?.repo }}</code> återställs i en ny PR-gren.
              Dashboarden skriver inget till klustret - du granskar och mergar PR:en själv.
            </p>
          </div>
        </template>
        <template #footer>
          <div class="flex justify-end gap-2 w-full">
            <UButton
              color="neutral"
              variant="ghost"
              :disabled="rollbackPending !== null"
              @click="confirmRollback = null"
            >
              Avbryt
            </UButton>
            <UButton
              icon="i-lucide-rotate-ccw"
              :loading="rollbackPending !== null"
              @click="runRollback"
            >
              Öppna rollback-PR
            </UButton>
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
