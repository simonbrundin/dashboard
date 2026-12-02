<script setup lang="ts">
import type { UpgradeStatusResponse } from '#shared/types/talos'

const { data, refresh } = await useAsyncData<UpgradeStatusResponse>(
  'talos-upgrade-status',
  () => $fetch('/api/talos/upgrade-status'),
  {
    server: false,
    default: () => ({
      talos: null,
      kubernetes: null,
      clusterReady: false,
    }),
  },
)

const isRefreshing = ref(false)

async function refreshStatus() {
  isRefreshing.value = true
  try {
    await refresh()
  } finally {
    isRefreshing.value = false
  }
}

// Auto-refresh every 5 minutes
const refreshInterval = ref<ReturnType<typeof setInterval> | null>(null)

onMounted(() => {
  refreshInterval.value = setInterval(refreshStatus, 300000)
})

onUnmounted(() => {
  if (refreshInterval.value) {
    clearInterval(refreshInterval.value)
  }
})
</script>

<template>
  <div>
    <!-- Talos Upgrade Status -->
    <UCard v-if="data?.talos" class="mb-4">
      <template #header>
        <div class="flex items-center justify-between w-full">
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-package" class="size-4" />
            <span class="font-medium">Talos Version</span>
          </div>
          <UButton
            variant="ghost"
            size="xs"
            square
            :loading="isRefreshing"
            @click="refreshStatus"
          >
            <UIcon name="i-lucide-refresh-cw" class="size-4" />
          </UButton>
        </div>
      </template>

      <div class="flex items-center justify-between">
        <div class="flex items-center gap-4">
          <div>
            <span class="text-xs text-muted">Current</span>
            <p class="font-mono font-medium">v{{ data.talos.currentVersion }}</p>
          </div>

          <UIcon
            v-if="data.talos.upgradeAvailable"
            name="i-lucide-arrow-right"
            class="size-4 text-muted"
          />

          <div v-if="data.talos.upgradeAvailable">
            <span class="text-xs text-muted">Available</span>
            <p class="font-mono font-medium text-primary">v{{ data.talos.latestVersion }}</p>
          </div>
        </div>

        <UBadge
          v-if="data.talos.upgradeAvailable"
          color="warning"
          variant="subtle"
        >
          <UIcon name="i-lucide-download" class="size-3 mr-1" />
          Upgrade Available
        </UBadge>
        <UBadge v-else color="success" variant="subtle">
          <UIcon name="i-lucide-check" class="size-3 mr-1" />
          Up to Date
        </UBadge>
      </div>

      <template #footer>
        <div class="space-y-2">
          <div class="flex items-center gap-2">
            <UButton
              size="sm"
              to="/talos/upgrade"
            >
              <UIcon name="i-lucide-arrow-up-circle" class="size-4 mr-2" />
              Öppna uppgraderingssidan
            </UButton>
            <span class="text-xs text-muted">
              Uppgradering och återställning sker nod för nod på uppgraderingssidan
            </span>
          </div>
        </div>
      </template>
    </UCard>

    <!-- Kubernetes Upgrade Status -->
    <UCard v-if="data?.kubernetes">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-cloud" class="size-4" />
          <span class="font-medium">Kubernetes Version</span>
        </div>
      </template>

      <div class="flex items-center justify-between">
        <div>
          <span class="text-xs text-muted">Current</span>
          <p class="font-mono font-medium">
            {{ data.kubernetes.ready ? `v${data.kubernetes.currentVersion}` : 'N/A' }}
          </p>
        </div>

        <UBadge
          :color="data.kubernetes.ready ? 'success' : 'neutral'"
          variant="subtle"
        >
          {{ data.kubernetes.ready ? 'Connected' : 'Not Available' }}
        </UBadge>
      </div>
    </UCard>
  </div>
</template>
