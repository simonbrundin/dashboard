<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const open = ref(false)
const colorMode = useColorMode()

const isDark = computed(() => colorMode.value === 'dark')

function toggleTheme() {
  colorMode.preference = isDark.value ? 'light' : 'dark'
}

function close() {
  open.value = false
}

const links: NavigationMenuItem[] = [
  {
    label: 'Översikt',
    type: 'label'
  },
  {
    label: 'Home',
    icon: 'i-lucide-house',
    to: '/',
    onSelect: close
  },
  {
    label: 'Katalog',
    icon: 'i-lucide-library-big',
    to: '/katalog',
    onSelect: close
  },
  {
    label: 'Delivery',
    icon: 'i-lucide-rocket',
    to: '/delivery',
    onSelect: close
  },
  {
    label: 'DORA',
    icon: 'i-lucide-gauge',
    to: '/dora',
    onSelect: close
  },
  {
    label: 'GitHub Repos',
    icon: 'i-lucide-git-branch',
    to: '/github-repos',
    onSelect: close
  },
  {
    label: 'Infrastruktur',
    type: 'label'
  },
  {
    label: 'Talos',
    icon: 'i-lucide-server',
    children: [
      {
        label: 'All Nodes',
        icon: 'i-lucide-list',
        to: '/talos'
      },
      {
        label: 'Cluster Overview',
        icon: 'i-lucide-layout-dashboard',
        to: '/talos/cluster'
      },
      {
        label: 'Upgrade',
        icon: 'i-lucide-upload',
        to: '/talos/upgrade'
      }
    ],
    onSelect: close
  },
  {
    label: 'Diskar',
    icon: 'i-lucide-hard-drive',
    to: '/diskar',
    onSelect: close
  },
  {
    label: 'AI',
    type: 'label'
  },
  {
    label: 'AI Models',
    icon: 'i-lucide-brain',
    to: '/models',
    onSelect: close
  },
  {
    label: 'Model Methodology',
    icon: 'i-lucide-calculator',
    to: '/models-methodology',
    onSelect: close
  },
  {
    label: 'Dokumentation',
    type: 'label'
  },
  {
    label: 'Projekt',
    icon: 'i-lucide-folder-open',
    to: '/docs',
    onSelect: close
  },
  {
    label: 'Lagring',
    icon: 'i-lucide-database',
    to: '/dokumentation/lagring',
    onSelect: close
  }
]

function flatten(items: NavigationMenuItem[]): NavigationMenuItem[] {
  return items.flatMap(item => item.children?.length
    ? [item, ...flatten(item.children)]
    : [item])
    .filter(item => item.type !== 'label')
}

const groups = computed(() => [{
  id: 'links',
  label: 'Gå till',
  items: flatten(links).flatMap((item) => {
    if (!item.label || !item.to) return []
    return [{
      id: String(item.to),
      label: item.label,
      icon: item.icon,
      to: item.to
    }]
  })
}])
</script>

<template>
  <UDashboardGroup unit="rem">
    <UDashboardSidebar
      id="default"
      v-model:open="open"
      collapsible
      resizable
      class="port-sidebar bg-muted"
      :ui="{ footer: 'lg:border-t lg:border-default' }"
    >
      <template #header="{ collapsed }">
        <NuxtLink
          to="/"
          class="flex min-w-0 items-center gap-2"
          :class="{ 'mx-auto': collapsed }"
          @click="close"
        >
          <span class="brand-mark">
            <UIcon name="i-lucide-boxes" class="size-4" />
          </span>
          <span
            v-if="!collapsed"
            class="truncate text-sm font-semibold tracking-tight text-highlighted"
          >
            Dashboard
          </span>
        </NuxtLink>
      </template>

      <template #default="{ collapsed }">
        <UDashboardSearchButton
          :collapsed="collapsed"
          class="bg-default ring-default text-muted"
        />

        <UNavigationMenu
          :collapsed="collapsed"
          :items="links"
          orientation="vertical"
          tooltip
          popover
        />
      </template>

      <template #footer="{ collapsed }">
        <UButton
          :icon="isDark ? 'i-lucide-sun' : 'i-lucide-moon'"
          color="neutral"
          variant="ghost"
          size="sm"
          :square="collapsed"
          :block="!collapsed"
          class="justify-start text-muted"
          @click="toggleTheme"
        >
          <span v-if="!collapsed">{{ isDark ? 'Ljust tema' : 'Mörkt tema' }}</span>
        </UButton>
      </template>
    </UDashboardSidebar>

    <UDashboardSearch :groups="groups" />

    <slot />

    <NotificationsSlideover />
  </UDashboardGroup>
</template>

<style scoped>
.brand-mark {
  display: flex;
  width: 1.75rem;
  height: 1.75rem;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 0.5rem;
  background: linear-gradient(135deg, #447cea, #0969da);
  color: #fff;
  box-shadow: 0 1px 2px rgba(23, 77, 100, 0.15);
}
</style>
