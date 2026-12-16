<script setup lang="ts">
import type {
  SecurityAlertFinding,
  SecurityAlertService,
  SecurityAlertsOverview,
} from '#shared/types/securityAlerts'
import { catalogComponentPath } from '#shared/utils/catalogInsights'
import {
  formatSecurityAlertsForCopy,
  formatSecurityFindingForCopy,
  formatSecurityServiceForCopy,
  securitySeverityLabel,
} from '#shared/utils/securityAlerts'

const { data, pending, error, refresh } = await useAsyncData<SecurityAlertsOverview>(
  'home-security-alerts',
  () => $fetch('/api/security'),
  { server: false },
)

const isRefreshing = ref(false)

async function refreshStatus() {
  isRefreshing.value = true
  try {
    await refresh()
  } catch (err) {
    console.error('Failed to refresh security alerts:', err)
  } finally {
    isRefreshing.value = false
  }
}

const services = computed(() => data.value?.services ?? [])
const summary = computed(() => data.value?.summary ?? null)
const isLoading = computed(() => pending.value && !data.value)

const failureMessage = computed(() => {
  if (error.value && !data.value) return 'Anropet till dashboardens API misslyckades.'
  return null
})

const toast = useToast()
const copiedKey = ref<string | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

async function copyText(
  text: string,
  key: string,
  title: string,
  description: string,
) {
  try {
    await navigator.clipboard.writeText(text)
    copiedKey.value = key
    toast.add({
      title,
      description,
      color: 'success',
    })
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null
    }, 1500)
  } catch (err) {
    console.error('Kunde inte kopiera säkerhetsinformation:', err)
    toast.add({
      title: 'Kunde inte kopiera',
      description: 'Urklipp är inte tillgängligt i webbläsaren.',
      color: 'error',
    })
  }
}

function copyFinding(service: SecurityAlertService, finding: SecurityAlertFinding) {
  return copyText(
    formatSecurityFindingForCopy(service, finding),
    `finding:${service.id}:${finding.key}`,
    'Sårbarhetsinfo kopierad',
    `${finding.vulnerabilityId} · ${finding.packageName}`,
  )
}

function copyService(service: SecurityAlertService) {
  return copyText(
    formatSecurityServiceForCopy(service),
    `service:${service.id}`,
    'Tjänstens säkerhetsvarningar kopierade',
    `${service.name}: ${service.summary.critical} kritiska · ${service.summary.high} höga`,
  )
}

function copyAll() {
  const overview = data.value
  if (!overview) return
  return copyText(
    formatSecurityAlertsForCopy(overview),
    'all',
    'Alla säkerhetsvarningar kopierade',
    `${overview.summary.critical} kritiska · ${overview.summary.high} höga i ${overview.summary.services} tjänster`,
  )
}

onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer)
})

function severityDotClass(severity: SecurityAlertFinding['severity']): string {
  return severity === 'CRITICAL' ? 'bg-error' : 'bg-warning'
}

function severityLabel(finding: SecurityAlertFinding): string {
  return securitySeverityLabel(finding.severity)
}
</script>

<template>
  <UCard :ui="{ root: 'flex h-full min-h-0 flex-col', header: 'px-3 py-1.5', body: 'min-h-0 flex-1 overflow-y-auto p-0 sm:p-0' }">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 min-w-0">
          <UIcon name="i-lucide-shield-alert" class="size-4 text-primary shrink-0" />
          <span class="text-sm font-medium truncate">Säkerhet</span>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <template v-if="isLoading">
            <UBadge color="neutral" variant="subtle" size="xs">
              <UIcon name="i-lucide-loader" class="size-3 mr-1 animate-spin" />
              Hämtar
            </UBadge>
          </template>
          <template v-else-if="summary">
            <UBadge
              v-if="summary.critical > 0"
              color="error"
              variant="subtle"
              size="xs"
            >
              {{ summary.critical }} krit
            </UBadge>
            <UBadge
              v-if="summary.high > 0"
              color="warning"
              variant="subtle"
              size="xs"
            >
              {{ summary.high }} höga
            </UBadge>
            <UBadge
              v-if="summary.findings === 0"
              color="success"
              variant="subtle"
              size="xs"
            >
              <UIcon name="i-lucide-check-circle" class="size-3 mr-1" />
              Inga kritiska/höga
            </UBadge>
          </template>

          <UButton
            v-if="summary && summary.findings > 0"
            size="xs"
            square
            variant="ghost"
            color="neutral"
            :icon="copiedKey === 'all' ? 'i-lucide-check' : 'i-lucide-copy'"
            aria-label="Kopiera alla kritiska och höga varningar"
            title="Kopiera alla kritiska och höga varningar för en agent"
            @click="copyAll"
          />

          <UButton
            to="/katalog/scorecard"
            variant="ghost"
            size="xs"
            square
            color="neutral"
            icon="i-lucide-arrow-up-right"
            aria-label="Öppna scorecard"
            title="Öppna scorecard"
          />

          <UButton
            variant="ghost"
            size="xs"
            square
            :loading="isRefreshing"
            aria-label="Uppdatera säkerhetsvarningar"
            @click="refreshStatus"
          >
            <UIcon name="i-lucide-refresh-cw" class="size-3.5" />
          </UButton>
        </div>
      </div>
    </template>

    <div v-if="failureMessage" class="flex items-start gap-2 px-3 py-2 text-xs">
      <UIcon name="i-lucide-circle-x" class="size-4 text-error shrink-0 mt-0.5" />
      <div class="min-w-0">
        <p class="font-medium">
          Kunde inte läsa säkerhetsvarningar
        </p>
        <p class="text-muted break-words mt-0.5 leading-tight">
          {{ failureMessage }}
        </p>
      </div>
    </div>

    <div v-else-if="isLoading" class="flex items-center justify-center py-3">
      <UIcon name="i-lucide-loader" class="size-4 text-muted animate-spin" />
    </div>

    <div
      v-else-if="services.length === 0"
      class="flex items-center gap-1.5 px-3 py-2 text-xs text-muted"
    >
      <UIcon name="i-lucide-circle-check" class="size-3.5 text-success shrink-0" />
      Inga kritiska eller höga sårbarheter just nu.
    </div>

    <div v-else class="divide-y divide-default">
      <div
        v-for="service in services"
        :key="service.id"
      >
        <div class="flex items-center justify-between gap-2 px-3 py-1 bg-elevated/40">
          <NuxtLink
            :to="catalogComponentPath(service.id)"
            class="flex items-center gap-1.5 min-w-0 hover:underline"
            :title="`Öppna ${service.name} i katalogen`"
          >
            <UIcon name="i-lucide-box" class="size-3.5 text-muted shrink-0" />
            <span class="text-xs font-medium text-highlighted truncate">
              {{ service.name }}
            </span>
            <span class="text-[11px] text-muted truncate">
              {{ service.namespace }}
            </span>
          </NuxtLink>
          <div class="flex items-center gap-1 shrink-0">
            <UBadge
              v-if="service.summary.critical > 0"
              color="error"
              variant="subtle"
              size="xs"
            >
              {{ service.summary.critical }} krit
            </UBadge>
            <UBadge
              v-if="service.summary.high > 0"
              color="warning"
              variant="subtle"
              size="xs"
            >
              {{ service.summary.high }} höga
            </UBadge>
            <UButton
              size="xs"
              square
              variant="ghost"
              color="neutral"
              :icon="copiedKey === `service:${service.id}` ? 'i-lucide-check' : 'i-lucide-copy'"
              :aria-label="`Kopiera alla varningar för ${service.name}`"
              :title="`Kopiera alla varningar för ${service.name} till en agent`"
              @click="copyService(service)"
            />
          </div>
        </div>

        <div class="divide-y divide-default">
          <div
            v-for="finding in service.findings"
            :key="finding.key"
            class="flex items-start gap-2 px-3 py-1.5 pl-6"
          >
            <span
              class="mt-1 size-2 rounded-full shrink-0"
              :class="severityDotClass(finding.severity)"
              :title="severityLabel(finding)"
            />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1">
                <a
                  v-if="finding.primaryLink"
                  :href="finding.primaryLink"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="font-mono text-xs text-primary hover:underline"
                >
                  {{ finding.vulnerabilityId }}
                </a>
                <span v-else class="font-mono text-xs">
                  {{ finding.vulnerabilityId }}
                </span>
                <span class="text-[11px] text-muted">
                  {{ finding.packageName }} {{ finding.installedVersion }}
                  <template v-if="finding.fixedVersion">
                    → {{ finding.fixedVersion }}
                  </template>
                </span>
                <UBadge
                  v-if="finding.images.length > 1"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                >
                  {{ finding.images.length }} images
                </UBadge>
              </div>
              <p
                v-if="finding.title"
                class="text-[11px] text-muted truncate leading-tight"
                :title="finding.title"
              >
                {{ finding.title }}
              </p>
            </div>
            <UButton
              size="xs"
              square
              variant="ghost"
              color="neutral"
              :icon="copiedKey === `finding:${service.id}:${finding.key}` ? 'i-lucide-check' : 'i-lucide-copy'"
              :aria-label="`Kopiera information om ${finding.vulnerabilityId}`"
              :title="`Kopiera information om ${finding.vulnerabilityId} till en agent`"
              @click="copyFinding(service, finding)"
            />
          </div>
        </div>
      </div>
    </div>
  </UCard>
</template>
