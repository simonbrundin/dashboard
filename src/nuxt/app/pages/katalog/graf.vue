<script setup lang="ts">
import type { CatalogOverview } from '#shared/types/catalog'
import {
  buildDependencyGraph,
  catalogComponentPath,
  dependencyGraphToMermaid,
  graphDependencies,
} from '#shared/utils/catalogInsights'

useHead({
  title: 'Beroendegraf | Katalog | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Systemkarta över tjänstekatalogen: hur tjänster, delade komponenter och databaser hänger ihop.',
    },
  ],
})

const { data, error, status, refresh } = await useFetch<CatalogOverview>('/api/catalog', {
  lazy: true,
})

const graph = computed(() =>
  data.value ? buildDependencyGraph(data.value) : { nodes: [], edges: [] },
)
const mermaid = computed(() => dependencyGraphToMermaid(graph.value))

const nodeCounts = computed(() => {
  const nodes = graph.value.nodes
  return {
    services: nodes.filter(node => node.kind === 'service').length,
    databases: nodes.filter(node => node.kind === 'database').length,
    external: nodes.filter(node => node.kind === 'external').length,
  }
})

const servicesWithDependencies = computed(() =>
  (data.value?.services ?? [])
    .filter(service => graphDependencies(service).length > 0)
    .map(service => ({
      ...service,
      resolved: graphDependencies(service).map(dependency => {
        if (dependency.kind === 'database') return { ...dependency, targetId: null }
        const target = data.value?.services.find(candidate =>
          candidate.id.toLowerCase() === dependency.name.toLowerCase()
          || candidate.name.toLowerCase() === dependency.name.toLowerCase()
          || candidate.kustomization.toLowerCase() === dependency.name.toLowerCase()
          || candidate.id.toLowerCase().endsWith(`/${dependency.name.toLowerCase()}`),
        )
        return { ...dependency, targetId: target?.id ?? null }
      }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name)),
)

const diagramRoot = ref<HTMLElement | null>(null)
const mounted = ref(false)

async function drawDiagram() {
  await nextTick()
  await renderMermaidDiagrams(diagramRoot.value)
}

onMounted(async () => {
  mounted.value = true
  await drawDiagram()
})

watch(mermaid, async () => {
  await drawDiagram()
})
</script>

<template>
  <UDashboardPanel id="katalog-graf">
    <template #header>
      <UDashboardNavbar title="Beroendegraf">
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
            Systemkartan läser samma live-källor som katalogen. Varje pil är ett
            beroende – Flux <code class="text-xs">dependsOn</code>,
            <code class="text-xs">idp.simonbrundin.com/depends-on</code> eller ett
            CloudNativePG-kluster i samma namespace. Databaser visas som cylindrar
            och beroenden som inte är tjänster i katalogen visas som ovaler.
          </p>
        </div>

        <div class="grid grid-cols-2 md:grid-cols-5 gap-4">
          <div class="flex items-center gap-3 p-4 rounded-lg border border-default">
            <UIcon name="i-lucide-blocks" class="size-8 text-muted" />
            <div>
              <p class="text-2xl font-semibold leading-none">
                {{ nodeCounts.services }}
              </p>
              <p class="text-sm text-muted mt-1">
                Tjänster
              </p>
            </div>
          </div>
          <div class="flex items-center gap-3 p-4 rounded-lg border border-default">
            <UIcon name="i-lucide-database" class="size-8 text-muted" />
            <div>
              <p class="text-2xl font-semibold leading-none">
                {{ nodeCounts.databases }}
              </p>
              <p class="text-sm text-muted mt-1">
                Databaser
              </p>
            </div>
          </div>
          <div class="flex items-center gap-3 p-4 rounded-lg border border-default">
            <UIcon name="i-lucide-puzzle" class="size-8 text-muted" />
            <div>
              <p class="text-2xl font-semibold leading-none">
                {{ nodeCounts.external }}
              </p>
              <p class="text-sm text-muted mt-1">
                Externa noder
              </p>
            </div>
          </div>
          <div class="flex items-center gap-3 p-4 rounded-lg border border-default">
            <UIcon name="i-lucide-git-fork" class="size-8 text-muted" />
            <div>
              <p class="text-2xl font-semibold leading-none">
                {{ graph.edges.length }}
              </p>
              <p class="text-sm text-muted mt-1">
                Beroenden
              </p>
            </div>
          </div>
          <div class="flex items-center gap-3 p-4 rounded-lg border border-default">
            <UIcon name="i-lucide-list-tree" class="size-8 text-muted" />
            <div>
              <p class="text-2xl font-semibold leading-none">
                {{ servicesWithDependencies.length }}
              </p>
              <p class="text-sm text-muted mt-1">
                Tjänster med beroenden
              </p>
            </div>
          </div>
        </div>

        <section>
          <h2 class="text-lg font-medium mb-3">
            Karta
          </h2>
          <p v-if="!graph.edges.length" class="text-sm text-muted">
            Inga beroenden hittades i katalogen.
          </p>
          <div v-else class="rounded-lg border border-default p-4 overflow-x-auto">
            <div v-if="!mounted" class="flex items-center justify-center py-8 text-sm text-muted">
              <UIcon name="i-lucide-loader-circle" class="size-5 mr-2 animate-spin" />
              Ritar beroendegraf…
            </div>
            <div
v-else
ref="diagramRoot"
:key="mermaid"
class="min-w-full">
              <div class="mermaid">{{ mermaid }}</div>
            </div>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-1">
            Beroenden per tjänst
          </h2>
          <p class="text-sm text-muted mb-3">
            Klickbara beroenden leder till tjänstens detaljvy. Databaser och externa
            komponenter saknar egen sida.
          </p>
          <p v-if="!servicesWithDependencies.length" class="text-sm text-muted">
            Inga tjänster anger några beroenden.
          </p>
          <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div
              v-for="service in servicesWithDependencies"
              :key="service.id"
              class="rounded-lg border border-default p-4 flex flex-col gap-3"
            >
              <div class="flex items-center justify-between gap-3">
                <NuxtLink
                  :to="catalogComponentPath(service.id)"
                  class="font-medium text-highlighted hover:underline"
                >
                  {{ service.name }}
                </NuxtLink>
                <UBadge :color="service.healthy ? 'success' : 'error'" variant="subtle" size="xs">
                  {{ service.healthy ? 'Frisk' : 'Degraderad' }}
                </UBadge>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <template v-for="dependency in service.resolved" :key="`${dependency.kind}-${dependency.name}`">
                  <UBadge
                    v-if="dependency.targetId"
                    :to="catalogComponentPath(dependency.targetId)"
                    color="neutral"
                    variant="subtle"
                    size="xs"
                    class="hover:bg-elevated"
                  >
                    <UIcon name="i-lucide-blocks" class="size-3" />
                    {{ dependency.name }}
                  </UBadge>
                  <UBadge
                    v-else
                    :color="dependency.kind === 'database' ? 'info' : 'neutral'"
                    variant="subtle"
                    size="xs"
                  >
                    <UIcon
                      :name="dependency.kind === 'database' ? 'i-lucide-database' : 'i-lucide-puzzle'"
                      class="size-3"
                    />
                    {{ dependency.name }}
                  </UBadge>
                </template>
              </div>
            </div>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
