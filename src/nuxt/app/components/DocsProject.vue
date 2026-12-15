<script setup lang="ts">
import type { DocsPageResponse } from '#shared/types/docs'

const props = defineProps<{
  repo: string
  slug?: string
}>()

const requestUrl = computed(() => {
  const params = new URLSearchParams()
  if (props.slug) params.set('slug', props.slug)
  const query = params.toString()
  return `/api/docs/${encodeURIComponent(props.repo)}/page${query ? `?${query}` : ''}`
})

const { data, error, status, refresh } = await useFetch<DocsPageResponse>(requestUrl, {
  lazy: true,
})

const project = computed(() => data.value?.project)
const page = computed(() => data.value?.page)
const pages = computed(() => project.value?.pages ?? [])

function pageLink(slug: string) {
  return `/docs/${project.value?.repo ?? props.repo}${slug ? `/${slug}` : ''}`
}

useHead(() => ({
  title: page.value
    ? `${page.value.title} | ${project.value?.repo} docs`
    : 'Dokumentation | Dashboard',
}))

// Mermaid-diagram renderas efter att HTML:en satts in i sidan.
const article = ref<HTMLElement | null>(null)

async function renderDiagrams() {
  await nextTick()
  await renderMermaidDiagrams(article.value)
}

onMounted(renderDiagrams)
watch(() => page.value?.html, renderDiagrams, { flush: 'post' })

// Ny sida ska börja högst upp.
watch(() => props.slug, () => {
  if (import.meta.client) window.scrollTo({ top: 0 })
})
</script>

<template>
  <UDashboardPanel :id="`docs-${repo}`">
    <template #header>
      <UDashboardNavbar :title="page?.title ?? 'Dokumentation'">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #trailing>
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
      <div v-if="error" class="flex flex-col items-center justify-center gap-4 py-12">
        <UIcon name="i-lucide-circle-x" class="size-12 text-error" />
        <p class="text-muted">
          Kunde inte läsa dokumentationen för {{ repo }}
        </p>
        <p class="text-sm text-muted">
          {{ error.statusMessage || error.message }}
        </p>
        <UButton
          to="/docs"
          color="neutral"
          variant="subtle"
          icon="i-lucide-arrow-left"
        >
          Alla projekt
        </UButton>
      </div>

      <div v-else-if="!data || !page || !project" class="flex items-center justify-center py-12 text-muted">
        <UIcon name="i-lucide-loader-circle" class="mr-2 size-5 animate-spin" />
        Läser dokumentation…
      </div>

      <div v-else class="mx-auto w-full max-w-7xl p-4 sm:p-6">
        <!-- Brödsmulor -->
        <div class="mb-6 flex flex-wrap items-center gap-2 text-sm text-muted">
          <NuxtLink to="/docs" class="transition-colors hover:text-default">
            Dokumentation
          </NuxtLink>
          <UIcon name="i-lucide-chevron-right" class="size-3.5" />
          <NuxtLink :to="pageLink('')" class="transition-colors hover:text-default">
            {{ project.repo }}
          </NuxtLink>
          <template v-if="page.slug">
            <UIcon name="i-lucide-chevron-right" class="size-3.5" />
            <span class="text-default">{{ page.title }}</span>
          </template>
        </div>

        <div class="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
          <!-- Sidomeny (desktop) -->
          <aside class="hidden lg:block">
            <div class="sticky top-4 space-y-4">
              <div>
                <p class="text-xs font-medium uppercase tracking-wide text-dimmed">
                  Projekt
                </p>
                <p class="mt-1 text-base font-semibold text-highlighted">
                  {{ project.repo }}
                </p>
                <p v-if="project.description" class="mt-1 text-xs leading-5 text-muted">
                  {{ project.description }}
                </p>
              </div>

              <nav class="space-y-1">
                <NuxtLink
                  v-for="item in pages"
                  :key="item.path"
                  :to="pageLink(item.slug)"
                  class="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors"
                  :class="item.path === page.path
                    ? 'bg-elevated font-medium text-highlighted'
                    : 'text-muted hover:bg-elevated/50 hover:text-default'"
                >
                  <UIcon :name="item.icon || 'i-lucide-file-text'" class="size-4 shrink-0" />
                  <span class="truncate">{{ item.title }}</span>
                </NuxtLink>
              </nav>
            </div>
          </aside>

          <main class="min-w-0">
            <!-- Sidomeny (mobil) -->
            <details class="mb-4 rounded-lg border border-default p-3 lg:hidden">
              <summary class="cursor-pointer text-sm font-medium text-default">
                Sidor i {{ project.repo }} ({{ pages.length }})
              </summary>
              <nav class="mt-3 space-y-1">
                <NuxtLink
                  v-for="item in pages"
                  :key="item.path"
                  :to="pageLink(item.slug)"
                  class="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors"
                  :class="item.path === page.path
                    ? 'bg-elevated font-medium text-highlighted'
                    : 'text-muted hover:bg-elevated/50 hover:text-default'"
                >
                  <UIcon :name="item.icon || 'i-lucide-file-text'" class="size-4 shrink-0" />
                  <span class="truncate">{{ item.title }}</span>
                </NuxtLink>
              </nav>
            </details>

            <header class="mb-8 space-y-3">
              <div class="flex items-center gap-2.5">
                <div class="flex size-10 items-center justify-center rounded-xl border border-default bg-elevated text-primary">
                  <UIcon :name="page.icon || 'i-lucide-file-text'" class="size-5" />
                </div>
                <h1 class="text-2xl font-bold tracking-tight text-highlighted sm:text-3xl">
                  {{ page.title }}
                </h1>
              </div>
              <p v-if="page.description" class="text-sm leading-relaxed text-muted">
                {{ page.description }}
              </p>
              <p v-if="page.updated" class="text-xs text-dimmed">
                Senast uppdaterad {{ page.updated }}
              </p>
            </header>

            <article ref="article" class="docs-content" v-html="page.html" />

            <!-- Föregående / nästa -->
            <nav
              v-if="data.prev || data.next"
              class="mt-12 grid gap-3 border-t border-default pt-6 sm:grid-cols-2"
              aria-label="Dokumentationsnavigation"
            >
              <NuxtLink
                v-if="data.prev"
                :to="pageLink(data.prev.slug)"
                class="rounded-xl border border-default p-4 transition-colors hover:bg-elevated/50"
              >
                <span class="flex items-center gap-1 text-xs text-dimmed">
                  <UIcon name="i-lucide-arrow-left" class="size-3" />
                  Föregående
                </span>
                <span class="mt-1 block text-sm font-medium text-default">
                  {{ data.prev.title }}
                </span>
              </NuxtLink>
              <div v-else />

              <NuxtLink
                v-if="data.next"
                :to="pageLink(data.next.slug)"
                class="rounded-xl border border-default p-4 text-right transition-colors hover:bg-elevated/50 sm:col-start-2"
              >
                <span class="flex items-center justify-end gap-1 text-xs text-dimmed">
                  Nästa
                  <UIcon name="i-lucide-arrow-right" class="size-3" />
                </span>
                <span class="mt-1 block text-sm font-medium text-default">
                  {{ data.next.title }}
                </span>
              </NuxtLink>
            </nav>
          </main>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
