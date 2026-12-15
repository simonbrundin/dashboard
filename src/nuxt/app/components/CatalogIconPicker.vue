<script setup lang="ts">
import type { CatalogIconOption } from '#shared/types/catalog'

const props = defineProps<{
  open: boolean
  componentName: string
  currentIcon: string
  saving?: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  select: [icon: string]
  reset: []
}>()

const search = ref('')
const results = ref<CatalogIconOption[]>([])
const loading = ref(false)

let requestId = 0
let debounceTimer: ReturnType<typeof setTimeout> | null = null

async function loadIcons(query: string) {
  const currentRequest = ++requestId
  loading.value = true
  try {
    const options = await $fetch<CatalogIconOption[]>('/api/catalog/icons', {
      query: { q: query },
    })
    if (currentRequest === requestId) results.value = options
  } catch (error) {
    if (currentRequest === requestId) {
      results.value = []
      console.error('Kunde inte söka ikoner:', error)
    }
  } finally {
    if (currentRequest === requestId) loading.value = false
  }
}

watch(search, (value) => {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    void loadIcons(value)
  }, 180)
})

watch(
  () => props.open,
  (open) => {
    if (!open) return
    search.value = ''
    results.value = []
    void loadIcons('')
  },
  { immediate: true },
)

onUnmounted(() => {
  if (debounceTimer) clearTimeout(debounceTimer)
})

function choose(option: CatalogIconOption) {
  if (props.saving) return
  emit('select', option.icon)
}
</script>

<template>
  <UModal
    :open="open"
    :title="componentName ? `Välj ikon för ${componentName}` : 'Välj ikon'"
    :description="`Sök bland alla ikoner i Nuxt Icons (Iconify). Nuvarande ikon: ${currentIcon}`"
    @update:open="(value) => emit('update:open', value)"
  >
    <template #body>
      <div class="space-y-4">
        <UInput
          v-model="search"
          placeholder="Sök ikon, t.ex. rocket, database, mdi:home..."
          icon="i-lucide-search"
          class="w-full"
          autofocus
        />

        <div
          v-if="loading && !results.length"
          class="flex items-center justify-center py-10 text-muted"
        >
          <UIcon name="i-lucide-loader-circle" class="size-6 animate-spin" />
        </div>

        <p v-else-if="!results.length" class="py-8 text-center text-sm text-muted">
          Inga ikoner matchar "{{ search }}"
        </p>

        <div
          v-else
          class="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2 max-h-96 overflow-y-auto pr-1"
        >
          <button
            v-for="option in results"
            :key="option.icon"
            type="button"
            class="flex flex-col items-center gap-1.5 p-2 rounded-lg border text-center transition-colors disabled:opacity-50"
            :class="
              option.icon === currentIcon
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-default hover:bg-elevated'
            "
            :title="option.icon"
            :disabled="saving"
            @click="choose(option)"
          >
            <UIcon :name="option.icon" class="size-6" />
            <span class="text-[11px] leading-tight w-full truncate">{{ option.name }}</span>
          </button>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex items-center justify-between w-full">
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          :disabled="saving"
          @click="emit('reset')"
        >
          Återställ standard
        </UButton>
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          :disabled="saving"
          @click="emit('update:open', false)"
        >
          Stäng
        </UButton>
      </div>
    </template>
  </UModal>
</template>
