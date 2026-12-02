<script setup lang="ts">
import type { TalosUpgradeLogEntry } from '#shared/types/talosUpgrade'

const props = defineProps<{
  log: TalosUpgradeLogEntry[]
}>()

const showAll = ref(false)
const visible = computed(() => (showAll.value ? props.log : props.log.slice(-15)))

const LEVEL = {
  info: { icon: 'i-lucide-info', class: 'text-muted' },
  warn: { icon: 'i-lucide-alert-triangle', class: 'text-warning' },
  error: { icon: 'i-lucide-x-circle', class: 'text-error' },
} as const

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('sv-SE')
}
</script>

<template>
  <UCard v-if="log.length > 0">
    <template #header>
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-scroll-text" class="size-4" />
          <span class="font-medium">Händelselogg</span>
          <UBadge color="neutral" variant="subtle" size="sm">
            {{ log.length }}
          </UBadge>
        </div>
        <UButton
          v-if="log.length > 15"
          variant="ghost"
          size="xs"
          @click="showAll = !showAll"
        >
          {{ showAll ? 'Visa senaste' : 'Visa alla' }}
        </UButton>
      </div>
    </template>

    <ul class="space-y-1 font-mono text-xs max-h-80 overflow-y-auto">
      <li v-for="(entry, index) in visible" :key="`${entry.at}-${index}`" class="flex items-start gap-2">
        <span class="text-muted shrink-0">{{ formatTime(entry.at) }}</span>
        <UIcon :name="LEVEL[entry.level].icon" class="size-3.5 shrink-0 mt-0.5" :class="LEVEL[entry.level].class" />
        <span :class="LEVEL[entry.level].class">{{ entry.message }}</span>
      </li>
    </ul>
  </UCard>
</template>
