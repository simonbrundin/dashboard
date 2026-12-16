<script setup lang="ts">
import type { TalosNode } from '#shared/types/talos'

interface ClusterStats {
  totalNodes: number
  onlineNodes: number
  offlineNodes: number
  controlPlanes: number
  onlineControlPlanes: number
  workers: number
  onlineWorkers: number
  totalCpu: number
  totalMemory: number
  totalMemoryUsed: number
}

const { data, pending, refresh } = await useAsyncData<{ nodes: TalosNode[] }>(
  'talos-nodes-overview',
  () => $fetch('/api/talos/nodes'),
  {
    server: false,
  },
)

const nodes = computed(() => data.value?.nodes ?? [])

const stats = computed<ClusterStats>(() => {
  const all = nodes.value
  const online = all.filter(n => n.online)
  const cpus = all.filter(n => n.machineType === 'controlplane')
  const workers = all.filter(n => n.machineType === 'worker')

  return {
    totalNodes: all.length,
    onlineNodes: online.length,
    offlineNodes: all.length - online.length,
    controlPlanes: cpus.length,
    onlineControlPlanes: cpus.filter(n => n.online).length,
    workers: workers.length,
    onlineWorkers: workers.filter(n => n.online).length,
    totalCpu: online.reduce((sum, n) => sum + (n.resources?.cpuCores || 0), 0),
    totalMemory: online.reduce((sum, n) => sum + (n.resources?.memoryTotal || 0), 0),
    totalMemoryUsed: online.reduce((sum, n) => sum + (n.resources?.memoryUsed || 0), 0),
  }
})

/** Noder och etcd-medlemmar som avviker - det som är värt att agera på. */
const offlineNodes = computed(() => nodes.value.filter(n => !n.online))
const etcdProblems = computed(() =>
  nodes.value.filter(
    n => n.etcdHealth && (!n.etcdHealth.healthy || !n.etcdHealth.memberHealthy),
  ),
)


const memoryUsage = computed(() => {
  if (stats.value.totalMemory === 0) return 0
  return Math.round((stats.value.totalMemoryUsed / stats.value.totalMemory) * 100)
})
</script>

<template>
  <UCard :ui="{ root: 'flex h-full min-h-0 flex-col', header: 'px-3 py-1.5', body: 'min-h-0 flex-1 overflow-y-auto p-0 sm:p-0' }">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 min-w-0">
          <UIcon name="i-lucide-server" class="size-4 text-primary shrink-0" />
          <span class="text-sm font-medium truncate">Talos-klustret</span>
          <UBadge
            v-if="stats.totalNodes > 0"
            :color="stats.offlineNodes > 0 ? 'warning' : 'success'"
            variant="subtle"
            size="xs"
          >
            <UIcon
              :name="stats.offlineNodes > 0 ? 'i-lucide-alert-triangle' : 'i-lucide-check-circle'"
              class="size-3 mr-1"
            />
            {{ stats.onlineNodes }}/{{ stats.totalNodes }} online
          </UBadge>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <UButton
            to="/talos/cluster"
            variant="ghost"
            size="xs"
            square
            color="neutral"
            icon="i-lucide-arrow-up-right"
            aria-label="Visa kluster"
            title="Visa kluster"
          />
          <UButton
            variant="ghost"
            size="xs"
            square
            :loading="pending"
            aria-label="Uppdatera Talos-klustret"
            @click="refresh()"
          >
            <UIcon name="i-lucide-refresh-cw" class="size-3.5" />
          </UButton>
        </div>
      </div>
    </template>

    <div v-if="pending && !nodes.length" class="flex items-center justify-center py-3">
      <UIcon name="i-lucide-loader" class="size-4 animate-spin text-muted" />
    </div>

    <div v-else class="px-3 py-1.5 space-y-1 text-[11px] leading-tight">
      <!-- Avvikelser först: offline-noder och ohälsosam etcd. -->
      <div
        v-if="offlineNodes.length"
        class="flex items-start gap-1.5 text-error"
      >
        <UIcon name="i-lucide-alert-triangle" class="size-3 shrink-0 mt-0.5" />
        <span>
          Offline: {{ offlineNodes.map(node => node.hostname).join(', ') }}
        </span>
      </div>
      <div
        v-if="etcdProblems.length"
        class="flex items-start gap-1.5 text-warning"
      >
        <UIcon name="i-lucide-alert-triangle" class="size-3 shrink-0 mt-0.5" />
        <span>
          Etcd ohälsosam: {{ etcdProblems.map(node => node.hostname).join(', ') }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <span class="text-muted">
          Noder <span class="font-semibold text-default tabular-nums">{{ stats.onlineNodes }}/{{ stats.totalNodes }}</span>
        </span>
        <span class="text-muted">
          CP <span class="font-semibold text-default tabular-nums">{{ stats.onlineControlPlanes }}/{{ stats.controlPlanes }}</span>
        </span>
        <span class="text-muted">
          Workers <span class="font-semibold text-default tabular-nums">{{ stats.onlineWorkers }}/{{ stats.workers }}</span>
        </span>
        <span class="flex items-center gap-0.5 text-muted">
          <UIcon name="i-lucide-cpu" class="size-3" />
          <span class="font-semibold text-default tabular-nums">{{ stats.totalCpu }}</span> kärnor
        </span>
      </div>

      <!-- Memory usage -->
      <div class="space-y-0.5">
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-0.5 text-muted">
            <UIcon name="i-lucide-memory-stick" class="size-3" />
            Minne
          </span>
          <span class="tabular-nums">
            <span :class="memoryUsage > 80 ? 'text-error' : memoryUsage > 60 ? 'text-warning' : ''">
              {{ memoryUsage }}%
            </span>
            ({{ stats.totalMemoryUsed.toFixed(1) }}/{{ stats.totalMemory.toFixed(1) }} GB)
          </span>
        </div>
        <UProgress
          :model-value="memoryUsage"
          :max="100"
          :color="memoryUsage > 80 ? 'error' : memoryUsage > 60 ? 'warning' : 'primary'"
          size="sm"
        />
      </div>
    </div>
  </UCard>
</template>
