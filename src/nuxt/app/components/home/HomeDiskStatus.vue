<script setup lang="ts">
import type { DisksResponse } from '#shared/types/disks'
import { summarizeDiskHealth } from '#shared/utils/diskHealth'
import { formatBytes } from '~/utils/disks'

const { data, pending, error, refresh } = await useAsyncData<DisksResponse>(
  'home-disk-status',
  () => $fetch('/api/disks'),
  { server: false },
)

const isRefreshing = ref(false)
const refreshInterval = ref<ReturnType<typeof setInterval> | null>(null)

async function refreshStatus() {
  isRefreshing.value = true
  try {
    await refresh()
  } catch (err) {
    console.error('Failed to refresh disk status:', err)
  } finally {
    isRefreshing.value = false
  }
}

onMounted(() => {
  refreshInterval.value = setInterval(refreshStatus, 60000)
})

onUnmounted(() => {
  if (refreshInterval.value) clearInterval(refreshInterval.value)
})

const health = computed(() => (data.value ? summarizeDiskHealth(data.value) : null))
const issues = computed(() => health.value?.issues ?? [])
const hasErrors = computed(() => issues.value.some((issue) => issue.tone === 'error'))
const badgeColor = computed(() => (hasErrors.value ? 'error' : 'warning'))
const isLoading = computed(() => pending.value && !data.value)

const failureMessage = computed(() => {
  if (error.value && !data.value) return 'Anropet till dashboardens API misslyckades.'
  return null
})

const usageColor = computed(() => {
  const used = health.value?.usedPercent ?? 0
  if (used > 85) return 'error'
  if (used > 70) return 'warning'
  return 'primary'
})
</script>

<template>
  <UCard :ui="{ header: 'px-4 py-2.5', body: 'p-0 sm:p-0', footer: 'px-4 py-2' }">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <UIcon name="i-lucide-hard-drive" class="size-5 text-primary shrink-0" />
          <span class="font-medium truncate">Diskar</span>
          <span v-if="health" class="text-xs text-muted shrink-0">
            {{ health.longhornDisks }} Longhorn-diskar
          </span>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <template v-if="isLoading">
            <UBadge color="neutral" variant="subtle">
              <UIcon name="i-lucide-loader" class="size-3 mr-1 animate-spin" />
              Hämtar
            </UBadge>
          </template>
          <template v-else-if="health">
            <UBadge
              v-if="issues.length"
              :color="badgeColor"
              variant="subtle"
            >
              <UIcon name="i-lucide-alert-triangle" class="size-3 mr-1" />
              {{ issues.length }} att åtgärda
            </UBadge>
            <UBadge v-else color="success" variant="subtle">
              <UIcon name="i-lucide-check-circle" class="size-3 mr-1" />
              OK
            </UBadge>
          </template>

          <UButton
            variant="ghost"
            size="sm"
            square
            :loading="isRefreshing"
            aria-label="Uppdatera diskstatus"
            @click="refreshStatus"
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
          Kunde inte läsa diskstatusen
        </p>
        <p class="text-xs text-muted break-words mt-0.5">
          {{ failureMessage }}
        </p>
      </div>
    </div>

    <div v-else-if="isLoading" class="flex items-center justify-center py-4">
      <UIcon name="i-lucide-loader" class="size-5 text-muted animate-spin" />
    </div>

    <template v-else-if="health">
      <!-- Problem först: varningar, diskar utan sökväg och nästan fulla diskar. -->
      <div
        v-if="issues.length"
        class="max-h-56 overflow-y-auto divide-y divide-default"
      >
        <div
          v-for="(issue, index) in issues"
          :key="`${issue.title}-${index}`"
          class="flex items-start gap-2 px-4 py-1.5"
        >
          <UIcon
            name="i-lucide-alert-triangle"
            :class="issue.tone === 'error' ? 'text-error' : 'text-warning'"
            class="size-4 shrink-0 mt-0.5"
          />
          <div class="min-w-0">
            <p class="text-sm leading-tight">{{ issue.title }}</p>
            <p v-if="issue.detail" class="text-xs text-muted truncate" :title="issue.detail">
              {{ issue.detail }}
            </p>
          </div>
        </div>
      </div>

      <!-- Allt friskt: kapacitet och räknare i två kompakta rader. -->
      <div v-else class="px-4 py-2.5 space-y-1.5 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span class="text-muted">
            <span class="font-mono text-default">{{ formatBytes(health.availableBytes) }}</span>
            fritt av
            <span class="font-mono text-default">{{ formatBytes(health.capacityBytes) }}</span>
          </span>
          <span class="text-muted">
            {{ health.longhornDisks }} diskar · {{ health.replicas }} replikor
          </span>
        </div>
        <UProgress
          :model-value="health.usedPercent"
          :max="100"
          :color="usageColor"
          size="sm"
        />
      </div>

      <div
        v-if="health.candidates"
        class="flex items-start gap-1.5 border-t border-default px-4 py-2 text-xs text-muted"
      >
        <UIcon name="i-lucide-inbox" class="size-3.5 shrink-0 mt-0.5" />
        <span>
          {{ health.candidates }} oanvända diskkandidater att lägga till i Longhorn
        </span>
      </div>
    </template>

    <div v-else class="px-4 py-4 text-center text-sm text-muted">
      Ingen diskdata.
    </div>

    <template #footer>
      <div class="flex items-center justify-end">
        <UButton
          to="/diskar"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-arrow-up-right"
        >
          Öppna diskar
        </UButton>
      </div>
    </template>
  </UCard>
</template>
