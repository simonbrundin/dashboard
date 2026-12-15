<script setup lang="ts">
useHead({
  title: 'Inställningar | Dashboard'
})

type ThemePreference = 'light' | 'dark' | 'system'

const colorMode = useColorMode()

const themeOptions: {
  value: ThemePreference
  label: string
  description: string
  icon: string
}[] = [
  {
    value: 'light',
    label: 'Ljust',
    description: 'Ljus bakgrund med mörk text.',
    icon: 'i-lucide-sun'
  },
  {
    value: 'dark',
    label: 'Mörkt',
    description: 'Mörk bakgrund med ljus text.',
    icon: 'i-lucide-moon'
  },
  {
    value: 'system',
    label: 'System',
    description: 'Följer systemets inställning.',
    icon: 'i-lucide-monitor'
  }
]

const selected = computed(() => colorMode.preference as ThemePreference)

function setTheme(value: ThemePreference) {
  colorMode.preference = value
}
</script>

<template>
  <UDashboardPanel id="settings">
    <template #header>
      <UDashboardNavbar title="Inställningar">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-2xl flex-col gap-4">
        <UCard>
          <template #header>
            <div>
              <h2 class="font-medium text-highlighted">
                Utseende
              </h2>
              <p class="mt-0.5 text-sm text-muted">
                Välj hur dashboarden ska se ut. Valet sparas i den här webbläsaren.
              </p>
            </div>
          </template>

          <div class="grid gap-3 sm:grid-cols-3">
            <button
              v-for="option in themeOptions"
              :key="option.value"
              type="button"
              :aria-pressed="selected === option.value"
              class="flex cursor-pointer flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              :class="selected === option.value
                ? 'border-primary bg-elevated'
                : 'border-default hover:border-accented hover:bg-elevated/50'"
              @click="setTheme(option.value)"
            >
              <span class="flex w-full items-center justify-between gap-2">
                <span class="flex items-center gap-2 text-sm font-medium text-highlighted">
                  <UIcon
                    :name="option.icon"
                    class="size-4"
                    :class="selected === option.value ? 'text-primary' : 'text-muted'"
                  />
                  {{ option.label }}
                </span>
                <UIcon
                  v-if="selected === option.value"
                  name="i-lucide-check"
                  class="size-4 text-primary"
                />
              </span>
              <span class="text-xs text-muted">{{ option.description }}</span>
            </button>
          </div>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
