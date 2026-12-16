<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'
import type { CatalogOverview } from '#shared/types/catalog'
import type { DocsNavItem, DocsProjectSummary } from '#shared/types/docs'
import type { UptimeKumaResponse } from '#shared/types/uptimeKuma'
import type { DeliveryOverview } from '~/types'
import { buildSearchGroups, type SearchIndexInput } from '~/utils/searchIndex'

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
    label: 'Larm',
    icon: 'i-lucide-bell-ring',
    to: '/larm',
    onSelect: close
  },
  {
    label: 'Katalog',
    icon: 'i-lucide-library-big',
    children: [
      {
        label: 'Skapa tjänst',
        icon: 'i-lucide-plus',
        to: '/katalog/skapa',
        onSelect: close
      },
      {
        label: 'Alla tjänster',
        icon: 'i-lucide-library-big',
        to: '/katalog',
        onSelect: close
      },
      {
        label: 'Beroendegraf',
        icon: 'i-lucide-git-fork',
        to: '/katalog/graf',
        onSelect: close
      },
      {
        label: 'Scorecard',
        icon: 'i-lucide-gauge',
        to: '/katalog/scorecard',
        onSelect: close
      },
      {
        label: 'Tillförlitlighet',
        icon: 'i-lucide-activity',
        to: '/katalog/slo',
        onSelect: close
      },
      {
        label: 'Ägare',
        icon: 'i-lucide-users',
        to: '/katalog/agare',
        onSelect: close
      },
      {
        label: 'Runbooks',
        icon: 'i-lucide-clipboard-list',
        to: '/katalog/runbooks',
        onSelect: close
      },
      {
        label: 'API-katalog',
        icon: 'i-lucide-plug',
        to: '/katalog/api',
        onSelect: close
      },
      {
        label: 'Policy & compliance',
        icon: 'i-lucide-shield-check',
        to: '/katalog/policy',
        onSelect: close
      }
    ],
    onSelect: close
  },
  {
    label: 'Leverans',
    type: 'label'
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
        to: '/talos',
        onSelect: close
      },
      {
        label: 'Cluster Overview',
        icon: 'i-lucide-layout-dashboard',
        to: '/talos/cluster',
        onSelect: close
      },
      {
        label: 'Upgrade',
        icon: 'i-lucide-upload',
        to: '/talos/upgrade',
        onSelect: close
      }
    ],
    onSelect: close
  },
  {
    label: 'KVM',
    icon: 'i-lucide-monitor',
    to: '/kvm',
    onSelect: close
  },
  {
    label: 'Diskar',
    icon: 'i-lucide-hard-drive',
    to: '/diskar',
    onSelect: close
  },
  {
    label: 'Backup',
    icon: 'i-lucide-archive',
    to: '/backup',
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
    label: 'Dokumentation',
    type: 'label'
  },
  {
    label: 'Projekt',
    icon: 'i-lucide-folder-open',
    children: [
      {
        label: 'Alla projekt',
        icon: 'i-lucide-folder-open',
        to: '/docs',
        onSelect: close
      }
    ],
    onSelect: close
  },
  {
    label: 'System',
    type: 'label'
  },
  {
    label: 'Aktivitetslogg',
    icon: 'i-lucide-scroll-text',
    to: '/logg',
    onSelect: close
  },
  {
    label: 'Inställningar',
    icon: 'i-lucide-settings',
    to: '/settings',
    onSelect: close
  }
]

const links = computed<NavigationMenuItem[]>(() => {
  const docsItems = (docsNav.value ?? []).map((item): NavigationMenuItem => ({
    label: item.title,
    icon: item.icon || 'i-lucide-file-text',
    to: `/docs/${item.repo}${item.slug ? `/${item.slug}` : ''}`,
    onSelect: close
  }))
  if (docsItems.length === 0) return baseLinks

  return baseLinks.map(item => item.label === 'Projekt'
    ? { ...item, children: [...(item.children ?? []), ...docsItems] }
    : item)
})

function flatten(items: NavigationMenuItem[]): NavigationMenuItem[] {
  return items.flatMap(item => item.children?.length
    ? [item, ...flatten(item.children)]
    : [item])
    .filter(item => item.type !== 'label')
}

const searchOpen = ref(false)
const searchLoading = ref(false)
const searchLoaded = ref(false)
const searchSources = ref<SearchIndexInput>({})

function updateSearchSource(patch: Partial<SearchIndexInput>) {
  searchSources.value = { ...searchSources.value, ...patch }
}

async function loadSearchSources() {
  if (searchLoaded.value || searchLoading.value) return
  searchLoading.value = true

  try {
    await Promise.all([
      $fetch<CatalogOverview>('/api/catalog')
        .then(data => updateSearchSource({ catalog: data }))
        .catch(() => {}),
      $fetch<DocsProjectSummary[]>('/api/docs')
        .then(data => updateSearchSource({ docs: data }))
        .catch(() => {}),
      $fetch<DeliveryOverview>('/api/delivery')
        .then(data => updateSearchSource({ delivery: data }))
        .catch(() => {}),
      $fetch<UptimeKumaResponse>('/api/uptime-kuma')
        .then((data) => {
          if (data.ok) updateSearchSource({ monitors: data.monitors })
        })
        .catch(() => {})
    ])
    searchLoaded.value = true
  } finally {
    searchLoading.value = false
  }
}

watch(searchOpen, (value) => {
  if (value) void loadSearchSources()
})

const searchGroups = computed(() => buildSearchGroups(searchSources.value))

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
}, ...searchGroups.value])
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
          label="Sök…"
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

    <UDashboardSearch
      v-model:open="searchOpen"
      :groups="groups"
      :loading="searchLoading"
    />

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
