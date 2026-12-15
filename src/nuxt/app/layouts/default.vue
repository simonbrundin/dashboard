<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'
import type { DocsNavItem } from '#shared/types/docs'

const open = ref(false)

function close() {
  open.value = false
}

const { data: docsNav } = useFetch<DocsNavItem[]>('/api/docs/nav', { lazy: true })

const baseLinks: NavigationMenuItem[] = [
  {
    label: 'Översikt',
    type: 'label'
  },
  {
    label: 'Start',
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
    label: 'System',
    type: 'label'
  },
  {
    label: 'Inställningar',
    icon: 'i-lucide-settings',
    to: '/settings',
    onSelect: close
  }
]

const links = computed<NavigationMenuItem[]>(() => {
  const items = [...baseLinks]
  const docsIndex = items.findIndex(item => item.to === '/docs')
  const docsItems = (docsNav.value ?? []).map((item): NavigationMenuItem => ({
    label: item.title,
    icon: item.icon || 'i-lucide-file-text',
    to: `/docs/${item.repo}${item.slug ? `/${item.slug}` : ''}`,
    onSelect: close
  }))
  items.splice(docsIndex === -1 ? items.length : docsIndex + 1, 0, ...docsItems)
  return items
})

function flatten(items: NavigationMenuItem[]): NavigationMenuItem[] {
  return items.flatMap(item => item.children?.length
    ? [item, ...flatten(item.children)]
    : [item])
    .filter(item => item.type !== 'label')
}

const groups = computed(() => [{
  id: 'links',
  label: 'Gå till',
  items: flatten(links.value).flatMap((item) => {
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
