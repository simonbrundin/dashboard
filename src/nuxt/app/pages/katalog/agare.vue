<script setup lang="ts">
import type { CatalogOverview } from '#shared/types/catalog'
import {
  buildOwnership,
  catalogComponentPath,
} from '#shared/utils/catalogInsights'

useHead({
  title: 'Ägare | Katalog | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Ägarskapsvy för tjänstekatalogen: vad varje ägare ansvarar för och vilka tjänster som saknar ägare.',
    },
  ],
})

const { data, error, status, refresh } = await useFetch<CatalogOverview>('/api/catalog', {
  lazy: true,
})

const ownership = computed(() => (data.value ? buildOwnership(data.value) : null))

const search = ref('')

const filteredGroups = computed(() => {
  const query = search.value.trim().toLowerCase()
  return (ownership.value?.groups ?? [])
    .map((group) => {
      if (!query) return group
      if (group.owner.toLowerCase().includes(query)) return group
      const components = group.components.filter(component =>
        [component.name, component.system, component.type]
          .join(' ')
          .toLowerCase()
          .includes(query),
      )
      return { ...group, components }
    })
    .filter(group => group.components.length > 0)
})

const stats = computed(() => [
  {
    label: 'Ägare',
    value: ownership.value?.summary.owners ?? 0,
    icon: 'i-lucide-users',
  },
  {
    label: 'Komponenter',
    value: ownership.value?.summary.components ?? 0,
    icon: 'i-lucide-blocks',
  },
  {
    label: 'Utan ägare',
    value: ownership.value?.summary.unowned ?? 0,
    icon: 'i-lucide-user-x',
  },
])

function lifecycleColor(lifecycle: string) {
  if (lifecycle === 'production') return 'success'
  if (lifecycle === 'experimental') return 'info'
  return 'neutral'
}
</script>

<template>
  <UDashboardPanel id="katalog-agare">
    <template #header>
      <UDashboardNavbar title="Ägare">
        <template #leading>
          <UButton
            variant="ghost"
            size="sm"
            icon="i-lucide-arrow-left"
            to="/katalog"
            aria-label="Tillbaka till katalogen"
          />
        </template>
        <template #right>
          <UButton
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="ghost"
            :loading="status === 'pending'"
            @click="refresh()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="error" class="flex flex-col items-center justify-center py-12 gap-4">
        <UIcon name="i-lucide-circle-x" class="size-12 text-error" />
        <p class="text-muted">
          Kunde inte läsa katalogen
        </p>
        <p class="text-sm text-muted">
          {{ error.message }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-8">
        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            Ägarskapsvyn grupperar katalogens tjänster och komponenter per
            <strong class="text-foreground">owner</strong> (GitHub-ägaren eller
            <code class="text-xs">idp.simonbrundin.com/owner</code>). Här ser du vem som
            ansvarar för vad, vilka system som berörs och hur många tjänster som saknar
            dokumentation eller runbook.
          </p>
        </div>

        <div class="grid grid-cols-2 md:grid-cols-3 gap-4">
          <div
            v-for="stat in stats"
            :key="stat.label"
            class="flex items-center gap-3 p-4 rounded-lg border border-default"
          >
            <UIcon :name="stat.icon" class="size-8 text-muted" />
            <div>
              <p class="text-2xl font-semibold leading-none">
                {{ stat.value }}
              </p>
              <p class="text-sm text-muted mt-1">
                {{ stat.label }}
              </p>
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <UInput
            v-model="search"
            placeholder="Sök ägare eller komponent..."
            icon="i-lucide-search"
            class="w-64"
          />
          <span class="text-sm text-muted ml-auto">
            {{ filteredGroups.length }} ägare
          </span>
        </div>

        <p v-if="!filteredGroups.length" class="text-sm text-muted">
          Inga ägare matchar sökningen.
        </p>

        <div v-else class="space-y-4">
          <section
            v-for="group in filteredGroups"
            :key="group.owner"
            class="rounded-lg border border-default p-4"
          >
            <div class="flex flex-wrap items-start justify-between gap-3 mb-3">
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <UIcon name="i-lucide-users" class="size-4 text-primary" />
                  <h2 class="text-lg font-medium text-highlighted">
                    {{ group.owner }}
                  </h2>
                </div>
                <div class="flex flex-wrap items-center gap-2 mt-1 text-xs text-muted">
                  <span>{{ group.services }} tjänster</span>
                  <span>· {{ group.healthyServices }} friska</span>
                  <span v-if="group.degradedServices">· {{ group.degradedServices }} degraderade</span>
                  <span>· {{ group.production }} i produktion</span>
                  <span>· {{ group.docs }} med docs</span>
                  <span>· {{ group.runbooks }} med runbook</span>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <UBadge
                  v-for="system in group.systems"
                  :key="system"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                >
                  <UIcon name="i-lucide-layers" class="size-3" />
                  {{ system }}
                </UBadge>
              </div>
            </div>

            <div class="divide-y divide-default rounded-lg border border-default">
              <div
                v-for="component in group.components"
                :key="component.id"
                class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-elevated/50 transition-colors"
              >
                <NuxtLink
                  :to="catalogComponentPath(component.id)"
                  class="flex flex-1 flex-wrap items-center gap-2 min-w-0"
                >
                  <UIcon
                    :name="component.kind === 'service' ? 'i-lucide-blocks' : 'i-lucide-folder-git-2'"
                    class="size-4 text-muted shrink-0"
                  />
                  <span class="font-medium text-highlighted truncate">
                    {{ component.name }}
                  </span>
                  <UBadge :color="lifecycleColor(component.lifecycle)" variant="subtle" size="xs">
                    {{ component.lifecycle }}
                  </UBadge>
                  <UBadge color="neutral" variant="subtle" size="xs">
                    {{ component.system }}
                  </UBadge>
                  <UBadge
v-if="component.tier !== null"
color="primary"
variant="subtle"
size="xs">
                    Tier {{ component.tier }}
                  </UBadge>
                </NuxtLink>
                <div class="flex items-center gap-2">
                  <UBadge
                    v-if="component.healthy !== null"
                    :color="component.healthy ? 'success' : 'error'"
                    variant="subtle"
                    size="xs"
                  >
                    {{ component.healthy ? 'Frisk' : 'Degraderad' }}
                  </UBadge>
                  <UBadge
v-else
color="neutral"
variant="subtle"
size="xs">
                    Komponent
                  </UBadge>
                  <UButton
                    v-if="component.externalUrl"
                    :to="component.externalUrl"
                    target="_blank"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    icon="i-lucide-external-link"
                    :aria-label="`Öppna ${component.name}`"
                  />
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
