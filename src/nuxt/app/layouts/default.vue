<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const route = useRoute()
const open = ref(false)

const links = [[{
  label: 'Home',
  icon: 'i-lucide-house',
  to: '/',
  onSelect: () => {
    open.value = false
  }
}, {
  label: 'Talos',
  icon: 'i-lucide-server',
  children: [
    {
      label: 'All Nodes',
      icon: 'i-lucide-list',
      to: '/talos',
    },
    {
      label: 'Cluster Overview',
      icon: 'i-lucide-layout-dashboard',
      to: '/talos/cluster',
    },
    {
      label: 'Upgrade',
      icon: 'i-lucide-upload',
      to: '/talos/upgrade',
    },
  ],
  onSelect: () => {
    open.value = false
  }
}, {
  label: 'Diskar',
  icon: 'i-lucide-hard-drive',
  to: '/diskar',
  onSelect: () => {
    open.value = false
  }
}, {
  label: 'Dokumentation',
  icon: 'i-lucide-book-open',
  children: [
    {
      label: 'Lagring',
      icon: 'i-lucide-database',
      to: '/dokumentation/lagring',
    },
  ],
  onSelect: () => {
    open.value = false
  }
}, {
  label: 'Delivery',
  icon: 'i-lucide-rocket',
  to: '/delivery',
  onSelect: () => {
    open.value = false
  }
}, {
  label: 'GitHub Repos',
  icon: 'i-lucide-git-branch',
  to: '/github-repos',
  onSelect: () => {
    open.value = false
  }
}, {
  label: 'AI Models',
  icon: 'i-lucide-brain',
  to: '/models',
  onSelect: () => {
    open.value = false
  }
}, {
  label: 'Model Methodology',
  icon: 'i-lucide-calculator',
  to: '/models-methodology',
  onSelect: () => {
    open.value = false
  }
}]] satisfies NavigationMenuItem[][]

const groups = computed(() => [{
  id: 'links',
  label: 'Go to',
  items: links.flat()
}, {
  id: 'code',
  label: 'Code',
  items: [{
    id: 'source',
    label: 'View page source',
    icon: 'i-simple-icons-github',
    to: `https://github.com/nuxt-ui-templates/dashboard/blob/main/app/pages${route.path === '/' ? '/index' : route.path}.vue`,
    target: '_blank'
  }]
}])

</script>

<template>
  <UDashboardGroup unit="rem">
    <UDashboardSidebar
      id="default"
      v-model:open="open"
      collapsible
      resizable
      class="bg-elevated/25"
      :ui="{ footer: 'lg:border-t lg:border-default' }"
    >
      <template #default="{ collapsed }">
        <UDashboardSearchButton :collapsed="collapsed" class="bg-transparent ring-default" />

        <UNavigationMenu
          :collapsed="collapsed"
          :items="links[0]"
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
