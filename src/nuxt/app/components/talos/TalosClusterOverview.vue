<script setup lang="ts">
import type { TalosNode } from '#shared/types/talos'

interface ClusterStats {
  totalNodes: number
  onlineNodes: number
  offlineNodes: number
  controlPlanes: number
  workers: number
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

const stats = computed<ClusterStats>(() => {
  const nodes = data.value?.nodes || []
  const online = nodes.filter(n => n.online)
  const offline = nodes.filter(n => !n.online)
  const cpus = nodes.filter(n => n.machineType === 'controlplane')
  const workers = nodes.filter(n => n.machineType === 'worker')

  return {
    totalNodes: nodes.length,
    onlineNodes: online.length,
    offlineNodes: offline.length,
    controlPlanes: cpus.length,
    workers: workers.length,
    totalCpu: online.reduce((sum, n) => sum + (n.resources?.cpuCores || 0), 0),
    totalMemory: online.reduce((sum, n) => sum + (n.resources?.memoryTotal || 0), 0),
    totalMemoryUsed: online.reduce((sum, n) => sum + (n.resources?.memoryUsed || 0), 0),
  }
})

const healthPercent = computed(() => {
  if (stats.value.totalNodes === 0) return 100
  return Math.round((stats.value.onlineNodes / stats.value.totalNodes) * 100)
})

const memoryUsage = computed(() => {
  if (stats.value.totalMemory === 0) return 0
  return Math.round((stats.value.totalMemoryUsed / stats.value.totalMemory) * 100)
})
</script>

<template>
  <UCard :ui="{ header: 'px-4 py-2.5', body: 'p-0 sm:p-0', footer: 'px-4 py-2' }">
    <template #header>
      <div class="flex items-center justify-between w-full gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <UIcon name="i-lucide-server" class="size-4 shrink-0" />
          <span class="font-medium truncate">Talos Cluster</span>
          <UBadge
            :color="stats.offlineNodes > 0 ? 'warning' : 'success'"
            variant="subtle"
            size="sm"
          >
            <UIcon
              :name="stats.offlineNodes > 0 ? 'i-lucide-alert-triangle' : 'i-lucide-check-circle'"
              class="size-3 mr-1"
            />
            {{ healthPercent }}% Healthy
          </UBadge>
          <UBadge
            v-if="stats.offlineNodes > 0"
            color="warning"
            variant="subtle"
            size="sm"
          >
            {{ stats.offlineNodes }} node{{ stats.offlineNodes > 1 ? 's' : '' }} offline
          </UBadge>
        </div>
        <UButton
          variant="ghost"
          size="xs"
          square
          :loading="pending"
          @click="refresh()"
        >
          <UIcon name="i-lucide-refresh-cw" class="size-4" />
        </UButton>
      </div>
    </template>

    <div v-if="pending" class="flex items-center justify-center py-4">
      <UIcon name="i-lucide-loader" class="size-5 animate-spin text-muted" />
    </div>

    <!-- Stats -->
    <div v-else class="px-4 py-3 space-y-2">
      <dl class="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-3">
        <div class="flex items-center justify-between gap-2">
          <dt class="text-muted">Total Nodes</dt>
          <dd class="font-semibold tabular-nums">{{ stats.totalNodes }}</dd>
        </div>
        <div class="flex items-center justify-between gap-2">
          <dt class="text-muted">Online</dt>
          <dd class="font-semibold tabular-nums text-success">{{ stats.onlineNodes }}</dd>
        </div>
        <div class="flex items-center justify-between gap-2">
          <dt class="text-muted">Control Planes</dt>
          <dd class="font-semibold tabular-nums text-primary">{{ stats.controlPlanes }}</dd>
        </div>
        <div class="flex items-center justify-between gap-2">
          <dt class="text-muted">Workers</dt>
          <dd class="font-semibold tabular-nums text-secondary">{{ stats.workers }}</dd>
        </div>
        <div class="flex items-center justify-between gap-2">
          <dt class="flex items-center gap-1.5 text-muted">
            <UIcon name="i-lucide-cpu" class="size-3.5" />
            CPU Cores
          </dt>
          <dd class="font-semibold tabular-nums">{{ stats.totalCpu }}</dd>
        </div>
        <div class="flex items-center justify-between gap-2">
          <dt class="flex items-center gap-1.5 text-muted">
            <UIcon name="i-lucide-memory-stick" class="size-3.5" />
            Total Memory
          </dt>
          <dd class="font-semibold tabular-nums">{{ stats.totalMemory.toFixed(1) }} GB</dd>
        </div>
      </dl>

      <!-- Memory usage -->
      <div class="space-y-1">
        <div class="flex items-center justify-between text-xs">
          <span class="text-muted">Memory Usage</span>
          <span class="tabular-nums">
            <span :class="memoryUsage > 80 ? 'text-error' : memoryUsage > 60 ? 'text-warning' : ''">
              {{ memoryUsage }}%
            </span>
            ({{ stats.totalMemoryUsed.toFixed(1) }} GB)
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

    <template #footer>
      <div class="flex justify-end">
        <UButton to="/talos/cluster" variant="ghost" size="xs">
          View Cluster
          <template #trailing>
            <UIcon name="i-lucide-arrow-right" class="size-3.5" />
          </template>
        </UButton>
      </div>
    </template>
  </UCard>
</template>
