<script setup lang="ts">
import type { ApiCatalogResponse } from '#shared/types/apiCatalog'

useHead({
  title: 'API-katalog | Katalog | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'API-katalogen visar kontrakten för plattformens API:er - OpenAPI, endpoints och docs.',
    },
  ],
})

const { data, error, status, refresh } = await useFetch<ApiCatalogResponse>('/api/api-catalog', {
  lazy: true,
})

const search = ref('')
const methodFilter = ref('all')
const tagFilter = ref('all')

const sources = computed(() => data.value?.sources ?? [])

const allEndpoints = computed(() =>
  sources.value.flatMap(source =>
    source.endpoints.map(endpoint => ({
      ...endpoint,
      sourceId: source.id,
      sourceName: source.name,
    })),
  ),
)

function unique(values: string[]): string[] {
  return [...new Set(values)]
}

const methodOptions = computed(() => [
  { label: 'Alla metoder', value: 'all' },
  ...unique(allEndpoints.value.map(endpoint => endpoint.method))
    .sort()
    .map(method => ({ label: method, value: method })),
])

const tagOptions = computed(() => [
  { label: 'Alla taggar', value: 'all' },
  ...unique(allEndpoints.value.flatMap(endpoint => endpoint.tags))
    .sort((a, b) => a.localeCompare(b))
    .map(tag => ({ label: tag, value: tag })),
])

const filteredEndpoints = computed(() => {
  const query = search.value.trim().toLowerCase()
  return allEndpoints.value.filter((endpoint) => {
    if (methodFilter.value !== 'all' && endpoint.method !== methodFilter.value) return false
    if (tagFilter.value !== 'all' && !endpoint.tags.includes(tagFilter.value)) return false
    if (!query) return true
    return [
      endpoint.method,
      endpoint.path,
      endpoint.summary,
      endpoint.description ?? '',
      ...endpoint.tags,
    ]
      .join(' ')
      .toLowerCase()
      .includes(query)
  })
})

const stats = computed(() => [
  { label: 'API:er', value: sources.value.length, icon: 'i-lucide-plug' },
  { label: 'Endpoints', value: allEndpoints.value.length, icon: 'i-lucide-route' },
  {
    label: 'Taggar',
    value: unique(allEndpoints.value.flatMap(endpoint => endpoint.tags)).length,
    icon: 'i-lucide-tags',
  },
])

function methodColor(method: string): 'success' | 'warning' | 'info' | 'error' | 'neutral' {
  switch (method) {
    case 'GET':
      return 'success'
    case 'POST':
      return 'warning'
    case 'PUT':
    case 'PATCH':
      return 'info'
    case 'DELETE':
      return 'error'
    default:
      return 'neutral'
  }
}
</script>

<template>
  <UDashboardPanel id="katalog-api">
    <template #header>
      <UDashboardNavbar title="API-katalog">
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
          Kunde inte läsa API-katalogen
        </p>
        <p class="text-sm text-muted">
          {{ error.message }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-8">
        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            API-katalogen läser kontrakten live från API:ernas OpenAPI-spec och
            route-tabell. Här ser du alla endpoints, metoder, taggar och kan hoppa
            direkt till specen eller dokumentationen.
          </p>
        </div>

        <UAlert
          v-if="data?.errors.length"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="Kontraktet kunde inte läsas helt"
          :description="data.errors.join(' · ')"
        />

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

        <section v-if="sources.length">
          <h2 class="text-lg font-medium mb-3">
            API:er
          </h2>
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div
              v-for="source in sources"
              :key="source.id"
              class="rounded-lg border border-default p-4 flex flex-col gap-3"
            >
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div class="flex flex-wrap items-center gap-2">
                    <h3 class="font-medium text-highlighted">
                      {{ source.name }}
                    </h3>
                    <UBadge
v-if="source.version"
color="neutral"
variant="subtle"
size="xs">
                      v{{ source.version }}
                    </UBadge>
                  </div>
                  <p class="text-sm text-muted mt-1">
                    {{ source.description || source.title }}
                  </p>
                </div>
                <UBadge color="primary" variant="subtle" size="xs">
                  {{ source.endpoints.length }} endpoints
                </UBadge>
              </div>
              <p class="text-xs text-muted font-mono break-all">
                {{ source.baseUrl }}
              </p>
              <div class="flex flex-wrap items-center gap-2 pt-3 border-t border-default mt-auto">
                <UButton
                  :to="source.openApiUrl"
                  target="_blank"
                  size="xs"
                  variant="subtle"
                  color="neutral"
                  icon="i-lucide-file-json-2"
                >
                  OpenAPI
                </UButton>
                <UButton
                  v-if="source.docsUrl"
                  :to="source.docsUrl"
                  target="_blank"
                  size="xs"
                  variant="subtle"
                  color="neutral"
                  icon="i-lucide-book-open"
                >
                  API-dokumentation
                </UButton>
              </div>
            </div>
          </div>
        </section>

        <p v-else-if="data && !data.errors.length" class="text-sm text-muted">
          Inga API-kontrakt konfigurerade.
        </p>

        <section v-if="allEndpoints.length">
          <div class="flex flex-wrap items-end justify-between gap-3 mb-3">
            <div>
              <h2 class="text-lg font-medium">
                Endpoints
              </h2>
              <p class="text-sm text-muted">
                {{ filteredEndpoints.length }} av {{ allEndpoints.length }} endpoints.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <UInput
                v-model="search"
                placeholder="Sök path, summary, tagg..."
                icon="i-lucide-search"
                class="w-64"
              />
              <USelect v-model="methodFilter" :items="methodOptions" class="w-36" />
              <USelect v-model="tagFilter" :items="tagOptions" class="w-44" />
            </div>
          </div>

          <p v-if="!filteredEndpoints.length" class="text-sm text-muted">
            Inga endpoints matchar filtren.
          </p>

          <div v-else class="overflow-x-auto rounded-lg border border-default">
            <table class="w-full text-sm">
              <thead class="bg-elevated/50 text-xs uppercase text-muted">
                <tr>
                  <th class="text-left font-medium px-4 py-3">
                    Metod
                  </th>
                  <th class="text-left font-medium px-4 py-3">
                    Path
                  </th>
                  <th class="text-left font-medium px-4 py-3">
                    Beskrivning
                  </th>
                  <th class="text-left font-medium px-4 py-3">
                    Taggar
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="endpoint in filteredEndpoints"
                  :key="`${endpoint.sourceId}-${endpoint.method}-${endpoint.path}`"
                  class="hover:bg-elevated/30"
                >
                  <td class="px-4 py-2.5">
                    <UBadge :color="methodColor(endpoint.method)" variant="subtle" size="xs">
                      {{ endpoint.method }}
                    </UBadge>
                  </td>
                  <td class="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                    {{ endpoint.path }}
                  </td>
                  <td class="px-4 py-2.5">
                    <p class="text-highlighted">
                      {{ endpoint.summary || '-' }}
                    </p>
                    <p v-if="endpoint.deprecated" class="text-xs text-warning">
                      Deprecated
                    </p>
                  </td>
                  <td class="px-4 py-2.5">
                    <div class="flex flex-wrap gap-1">
                      <UBadge
                        v-for="tag in endpoint.tags"
                        :key="tag"
                        color="neutral"
                        variant="subtle"
                        size="xs"
                      >
                        {{ tag }}
                      </UBadge>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
