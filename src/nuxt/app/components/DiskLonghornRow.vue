<script setup lang="ts">
import type { LonghornDiskState } from '#shared/types/disks'

/**
 * Longhorns syn på en disk.
 *
 * Renderas under den fysiska disken i diskvyn - Longhorn-posten är en
 * egenskap hos disken, inte en egen enhet. `standalone` används för de poster
 * som inte matchar någon fysisk disk (sökvägen finns inte på noden).
 */
const props = defineProps<{
  disk: LonghornDiskState
  standalone?: boolean
  /**
   * Talos svarade inte för noden, så sökvägens existens är okänd. Då ska
   * "sökväg saknas" inte visas - det är inte samma sak som att den saknas.
   */
  pathUnknown?: boolean
  /** Visa "Byt namn" - föräldern ansvarar för dialogen. */
  renamable?: boolean
}>()

const emit = defineEmits<{ rename: [] }>()

/**
 * Standarddisken ligger på `/var`, alltså EPHEMERAL-partitionen som
 * formateras om vid ominstallation av Talos. Longhorn skapar den själv och
 * den kan inte väljas bort - men den ska inte användas, och det ska synas.
 */
const onEphemeral = computed(
  () => props.disk.path.replace(/\/$/, '') === '/var/lib/longhorn',
)
</script>

<template>
  <div class="text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <UIcon
          :name="
            props.disk.allowScheduling
              ? 'i-lucide-circle-check'
              : 'i-lucide-circle-pause'
          "
          :class="props.disk.allowScheduling ? 'text-success' : 'text-muted'"
          class="size-4"
        />
        <span class="text-xs text-muted">Longhorn</span>
        <span class="font-medium">{{ props.disk.name }}</span>
        <UBadge
          v-for="tag in props.disk.tags"
          :key="tag"
          size="sm"
          color="neutral"
          variant="subtle"
        >
          {{ tag }}
        </UBadge>
        <UBadge
          v-if="!props.disk.allowScheduling"
          size="sm"
          color="neutral"
          variant="subtle"
        >
          ej schemalagd
        </UBadge>
        <UBadge
          v-if="!props.disk.pathExists && !props.pathUnknown"
          size="sm"
          color="warning"
          variant="subtle"
        >
          sökväg saknas
        </UBadge>
        <UTooltip
          v-if="onEphemeral"
          text="Standarddisken ligger på /var = EPHEMERAL, som formateras om vid ominstallation av Talos. Longhorn skapar den själv; den ska inte användas för replikor."
        >
          <UBadge size="sm" color="error" variant="subtle">
            på EPHEMERAL
          </UBadge>
        </UTooltip>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-xs text-muted">
          {{ replicaLabel(props.disk.replicaCount) }}
        </span>
        <UButton
          v-if="props.renamable"
          size="xs"
          variant="ghost"
          icon="i-lucide-pencil"
          @click="emit('rename')"
        >
          Byt namn
        </UButton>
      </div>
    </div>

    <div class="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted">
      <span class="font-mono">{{ props.disk.path }}</span>
      <span>{{ formatBytes(props.disk.storageAvailableBytes) }} ledigt</span>
      <span>av {{ formatBytes(props.disk.storageMaximumBytes) }}</span>
      <UTooltip
        text="Schemalagt utrymme i procent av diskens max. Över 100 % betyder att volymernas nominella storlek överstiger diskens fysiska."
      >
        <span
          :class="
            scheduledPercent(props.disk) > 100 ? 'text-warning font-medium' : ''
          "
        >
          {{ scheduledPercent(props.disk) }} % schemalagt
        </span>
      </UTooltip>
    </div>
  </div>
</template>
