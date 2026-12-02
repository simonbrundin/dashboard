<script setup lang="ts">
import type { TalosUpgradeOverview } from '#shared/types/talosUpgrade'
import { currentNode, runProgress } from '#shared/utils/talosUpgradeRun'

/**
 * Kompakt uppgraderingskort för klusteröversikten.
 *
 * Start av uppgradering sker på /talos/upgrade - där finns hela förloppet,
 * nodtabellen och loggen. Det här kortet visar bara läget, så att en
 * pågående uppgradering syns även när man tittar på översikten (och så att
 * det inte finns två ställen som kan starta en uppgradering).
 */

const { data, refresh } = await useAsyncData<TalosUpgradeOverview>(
  'talos-upgrade-overview-cluster',
  () => $fetch('/api/talos/upgrade-overview'),
  {
    server: false,
    default: () => ({
      serverTime: new Date().toISOString(),
      run: null,
      nodes: [],
      talos: { current: 'unknown', latest: 'unknown', available: [] },
      kubernetes: { current: 'unknown', latest: 'unknown', available: [] },
    }),
  },
)

const run = computed(() => data.value?.run ?? null)
const progress = computed(() => (run.value ? runProgress(run.value) : null))
const current = computed(() => (run.value ? currentNode(run.value) : undefined))

const status = computed(() => {
  switch (run.value?.status) {
    case 'running': return { label: 'Uppgradering pågår', color: 'warning' as const, icon: 'i-lucide-loader' }
    case 'failed': return { label: 'Uppgraderingen misslyckades', color: 'error' as const, icon: 'i-lucide-x-circle' }
    case 'interrupted': return { label: 'Uppgraderingen tappade kontrollen', color: 'error' as const, icon: 'i-lucide-plug-zap' }
    case 'cancelled': return { label: 'Uppgraderingen avbröts', color: 'neutral' as const, icon: 'i-lucide-ban' }
    case 'completed': return { label: 'Uppgraderingen är klar', color: 'success' as const, icon: 'i-lucide-check-circle' }
    default: return null
  }
})

const nodesBehind = computed(() =>
  (data.value?.nodes ?? []).filter(node => node.talosVersion !== data.value?.talos.latest).length,
)

const retryTimer = ref<ReturnType<typeof setInterval> | null>(null)

onMounted(() => {
  retryTimer.value = setInterval(refresh, run.value?.status === 'running' ? 5000 : 60000)
})

onUnmounted(() => {
  if (retryTimer.value) clearInterval(retryTimer.value)
})
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-arrow-up-circle" class="size-4" />
          <span class="font-medium">Talos-uppgradering</span>
        </div>
        <UBadge
          v-if="status"
          :color="status.color"
          variant="subtle"
        >
          <UIcon :name="status.icon" class="size-3 mr-1" :class="run?.status === 'running' ? 'animate-spin' : ''" />
          {{ status.label }}
        </UBadge>
        <UBadge v-else-if="nodesBehind > 0" color="warning" variant="subtle">
          {{ nodesBehind }} noder före v{{ data?.talos.latest }}
        </UBadge>
        <UBadge v-else color="success" variant="subtle">
          Alla på v{{ data?.talos.latest }}
        </UBadge>
      </div>
    </template>

    <div class="space-y-3">
      <div class="flex items-center justify-between text-sm">
        <span class="text-muted">Kluster</span>
        <span class="font-mono">{{ data?.talos.current === 'unknown' ? '—' : `v${data.talos.current}` }}</span>
      </div>
      <div class="flex items-center justify-between text-sm">
        <span class="text-muted">Senaste stabila</span>
        <span class="font-mono">{{ data?.talos.latest === 'unknown' ? '—' : `v${data.talos.latest}` }}</span>
      </div>

      <template v-if="run && progress && progress.total > 0">
        <div class="space-y-1">
          <div class="flex items-center justify-between text-xs">
            <span class="text-muted">
              {{ progress.done + progress.skipped }} / {{ progress.total }} noder
              <span v-if="current"> · arbetar med {{ current.nodeId }}</span>
            </span>
            <span class="font-mono">{{ progress.percent }} %</span>
          </div>
          <UProgress
            :model-value="progress.percent"
            :max="100"
            :color="progress.failed > 0 ? 'error' : run.status === 'completed' ? 'success' : 'primary'"
            size="sm"
          />
        </div>
        <UAlert
          v-if="run.error"
          color="error"
          variant="subtle"
          icon="i-lucide-alert-octagon"
          :description="run.error"
        />
      </template>

      <UButton
        block
        variant="outline"
        size="sm"
        to="/talos/upgrade"
      >
        <UIcon name="i-lucide-settings-2" class="size-4 mr-2" />
        Öppna uppgraderingssidan
      </UButton>
    </div>
  </UCard>
</template>
