<script setup lang="ts">
import type { TalosNodeUpgradeState, TalosUpgradeNodeSummary } from '#shared/types/talosUpgrade'

const props = defineProps<{
  nodes: TalosUpgradeNodeSummary[]
  targetVersion?: string
}>()

/** Etikett och färg för nodens steg i pågående körning. */
const RUN_STATE: Record<TalosNodeUpgradeState, { label: string, color: 'success' | 'warning' | 'error' | 'neutral' | 'primary' }> = {
  pending: { label: 'I kö', color: 'neutral' },
  preparing: { label: 'Förbereder', color: 'warning' },
  upgrading: { label: 'Uppgraderar', color: 'warning' },
  verifying: { label: 'Verifierar', color: 'warning' },
  done: { label: 'Klar', color: 'success' },
  skipped: { label: 'Redan klar', color: 'primary' },
  failed: { label: 'Misslyckad', color: 'error' },
  aborted: { label: 'Övergiven', color: 'neutral' },
}

const controlPlanes = computed(() => props.nodes.filter(node => node.role === 'controlplane'))
const workers = computed(() => props.nodes.filter(node => node.role === 'worker'))

function isBehind(node: TalosUpgradeNodeSummary): boolean {
  if (!props.targetVersion) return false
  return node.talosVersion !== 'unknown' && node.talosVersion !== props.targetVersion
}

function schematicShort(node: TalosUpgradeNodeSummary): string {
  return node.schematic ? node.schematic.slice(0, 8) : '—'
}

/** Noden kör en annan bild än maskinconfigen anger (t.ex. efter en felaktig uppgradering). */
function schematicMismatch(node: TalosUpgradeNodeSummary): boolean {
  return Boolean(node.schematic && node.runningSchematic && node.schematic !== node.runningSchematic)
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-server" class="size-4" />
          <span class="font-medium">Noder</span>
        </div>
        <div class="flex items-center gap-2 text-xs text-muted">
          <span>Mål: <span class="font-mono">{{ targetVersion ? `v${targetVersion}` : '—' }}</span></span>
          <span>·</span>
          <span>{{ nodes.filter(n => n.talosVersion === targetVersion).length }}/{{ nodes.length }} på målversionen</span>
        </div>
      </div>
    </template>

    <div class="overflow-x-auto">
      <table class="w-full text-sm">
        <thead>
          <tr class="text-left text-muted border-b border-default">
            <th class="py-2 pr-4 font-medium">Nod</th>
            <th class="py-2 pr-4 font-medium">Roll</th>
            <th class="py-2 pr-4 font-medium">Talos</th>
            <th class="py-2 pr-4 font-medium">Kubernetes</th>
            <th class="py-2 pr-4 font-medium">Schema</th>
            <th class="py-2 font-medium">Uppgradering</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="group in [{ title: 'Control planes', nodes: controlPlanes }, { title: 'Workers', nodes: workers }]" :key="group.title">
            <tr>
              <td :colspan="6" class="pt-4 pb-1 text-xs uppercase tracking-wide text-muted">
                {{ group.title }} ({{ group.nodes.length }})
              </td>
            </tr>
            <tr
              v-for="node in group.nodes"
              :key="node.nodeId"
              class="border-b border-default/50"
              :class="node.runState === 'upgrading' || node.runState === 'verifying' || node.runState === 'preparing' ? 'bg-warning/5' : ''"
            >
              <td class="py-2 pr-4">
                <div class="flex items-center gap-2">
                  <UIcon
                    :name="node.online ? 'i-lucide-circle-check' : 'i-lucide-circle-off'"
                    class="size-3.5"
                    :class="node.online ? 'text-success' : 'text-error'"
                  />
                  <span class="font-medium">{{ node.nodeId }}</span>
                  <span class="text-xs text-muted font-mono">{{ node.ip }}</span>
                </div>
              </td>
              <td class="py-2 pr-4">
                <UBadge :color="node.role === 'controlplane' ? 'primary' : 'secondary'" variant="subtle" size="sm">
                  {{ node.role === 'controlplane' ? 'controlplane' : 'worker' }}
                </UBadge>
              </td>
              <td class="py-2 pr-4">
                <span
                  class="font-mono"
                  :class="isBehind(node) ? 'text-warning font-medium' : ''"
                >
                  {{ node.talosVersion === 'unknown' ? 'okänd' : `v${node.talosVersion}` }}
                </span>
                <UIcon
                  v-if="isBehind(node)"
                  name="i-lucide-arrow-up-circle"
                  class="size-3.5 text-warning ml-1 inline"
                />
              </td>
              <td class="py-2 pr-4">
                <div class="flex items-center gap-2">
                  <UBadge :color="node.k8sReady ? 'success' : 'error'" variant="subtle" size="sm">
                    {{ node.k8sReady ? 'Ready' : node.online ? 'NotReady' : 'okänd' }}
                  </UBadge>
                  <UBadge
                    v-if="node.cordoned"
                    color="warning"
                    variant="subtle"
                    size="sm"
                  >
                    cordon
                  </UBadge>
                  <span v-if="node.k8sVersion" class="text-xs text-muted font-mono">v{{ node.k8sVersion }}</span>
                </div>
              </td>
              <td class="py-2 pr-4">
                <UTooltip :text="node.installerImage || 'installationsimage saknas i maskinconfigen'">
                  <span class="font-mono text-xs text-muted">{{ schematicShort(node) }}</span>
                </UTooltip>
                <UTooltip
                  v-if="schematicMismatch(node)"
                  :text="`Noden kör schema ${node.runningSchematic?.slice(0, 8)} men maskinconfigen anger ${node.schematic?.slice(0, 8)} - nästa uppgradering installerar den konfigurerade bilden`"
                >
                  <UBadge
                    color="warning"
                    variant="subtle"
                    size="sm"
                    class="ml-1"
                  >
                    annan bild
                  </UBadge>
                </UTooltip>
              </td>
              <td class="py-2">
                <div v-if="node.runState" class="flex flex-col gap-1">
                  <UBadge :color="RUN_STATE[node.runState].color" variant="subtle" size="sm">
                    {{ RUN_STATE[node.runState].label }}
                  </UBadge>
                  <span v-if="node.runError" class="text-xs text-error">{{ node.runError }}</span>
                  <span v-else-if="node.runMessage" class="text-xs text-muted">{{ node.runMessage }}</span>
                </div>
                <span v-else class="text-xs text-muted">—</span>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </UCard>
</template>
