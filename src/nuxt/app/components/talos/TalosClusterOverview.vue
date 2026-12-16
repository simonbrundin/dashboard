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
  <UCard :ui="{ header: 'px-4 py-2.5', body: 'p-0 sm:p-0', footer: 'px-4 py-2' }">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <UIcon name="i-lucide-server" class="size-5 text-primary shrink-0" />
          <span class="font-medium truncate">Talos-klustret</span>
          <UBadge
            v-if="stats.totalNodes > 0"
            :color="stats.offlineNodes > 0 ? 'warning' : 'success'"
            variant="subtle"
            size="sm"
          >
            <UIcon
              :name="stats.offlineNodes > 0 ? 'i-lucide-alert-triangle' : 'i-lucide-check-circle'"
              class="size-3 mr-1"
            />
            {{ stats.onlineNodes }}/{{ stats.totalNodes }} online
          </UBadge>
        </div>
        <UButton
          variant="ghost"
          size="sm"
          square
          :loading="pending"
          aria-label="Uppdatera Talos-klustret"
          @click="refresh()"
        >
          <UIcon name="i-lucide-refresh-cw" class="size-4" />
        </UButton>
      </div>
    </template>

    <div v-if="pending && !nodes.length" class="flex items-center justify-center py-4">
      <UIcon name="i-lucide-loader" class="size-5 animate-spin text-muted" />
    </div>

    <div v-else class="px-4 py-2.5 space-y-2">
      <!-- Avvikelser först: offline-noder och ohälsosam etcd. -->
      <div
        v-if="offlineNodes.length"
        class="flex items-start gap-1.5 text-xs text-error"
      >
        <UIcon name="i-lucide-alert-triangle" class="size-3.5 shrink-0 mt-0.5" />
        <span>
          Offline: {{ offlineNodes.map(node => node.hostname).join(', ') }}
        </span>
      </div>
      <div
        v-if="etcdProblems.length"
        class="flex items-start gap-1.5 text-xs text-warning"
      >
        <UIcon name="i-lucide-alert-triangle" class="size-3.5 shrink-0 mt-0.5" />
        <span>
          Etcd ohälsosam: {{ etcdProblems.map(node => node.hostname).join(', ') }}
        </span>
      </div>

      <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
        <div class="flex items-center justify-between gap-2">
          <dt class="text-muted">Noder</dt>
          <dd class="font-semibold tabular-nums">{{ stats.onlineNodes }}/{{ stats.totalNodes }}</dd>
        </div>
        <div class="flex items-center justify-between gap-2">
          <dt class="text-muted">Control planes</dt>
          <dd class="font-semibold tabular-nums">{{ stats.onlineControlPlanes }}/{{ stats.controlPlanes }}</dd>
        </div>
        <div class="flex items-center justify-between gap-2">
          <dt class="text-muted">Workers</dt>
          <dd class="font-semibold tabular-nums">{{ stats.onlineWorkers }}/{{ stats.workers }}</dd>
        </div>
        <div class="flex items-center justify-between gap-2">
          <dt class="flex items-center gap-1 text-muted">
            <UIcon name="i-lucide-cpu" class="size-3" />
            CPU
          </dt>
          <dd class="font-semibold tabular-nums">{{ stats.totalCpu }} kärnor</dd>
        </div>
        <div class="flex items-center justify-between gap-2">
          <dt class="flex items-center gap-1 text-muted">
            <UIcon name="i-lucide-memory-stick" class="size-3" />
            Minne
          </dt>
          <dd class="font-semibold tabular-nums">
            {{ stats.totalMemory.toFixed(1) }} GB
          </dd>
        </div>
      </dl>

      <!-- Memory usage -->
      <div class="space-y-1">
        <div class="flex items-center justify-between text-xs">
          <span class="text-muted">Minnesanvändning</span>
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
          Visa kluster
          <template #trailing>
            <UIcon name="i-lucide-arrow-right" class="size-3.5" />
          </template>
        </UButton>
      </div>
    </template>
  </UCard>
</template>
