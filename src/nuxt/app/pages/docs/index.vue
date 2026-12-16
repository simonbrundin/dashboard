<script setup lang="ts">
import type { DocsProjectSummary } from '#shared/types/docs'

useHead({
  title: 'Dokumentation | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Dokumentation från alla projekt - docs/-mappen och rot-README i varje repo.',
    },
  ],
})

const { data: projects, error, status, refresh } = await useFetch<DocsProjectSummary[]>('/api/docs', {
  lazy: true,
})

const list = computed(() => projects.value ?? [])
</script>

<template>
  <UDashboardPanel id="docs">
    <template #header>
      <UDashboardNavbar title="Dokumentation">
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
      <div class="mx-auto w-full max-w-5xl p-4 sm:p-6 space-y-6">
        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            Varje projekt har sin dokumentation i
            <code class="text-xs">docs/</code> i repot och i rotens
            <code class="text-xs">README.md</code> om den finns. Sidorna läses live från
            GitHub - en ny fil syns här så fort den är pushad, utan att
            dashboarden behöver byggas om. Sidor med <code class="text-xs">nav: true</code>
            i frontmatter visas även i sidomenyn.
          </p>
        </div>

        <div v-if="error" class="flex flex-col items-center justify-center gap-4 py-12">
          <UIcon name="i-lucide-circle-x" class="size-12 text-error" />
          <p class="text-muted">
            Kunde inte läsa projektlistan
          </p>
          <p class="text-sm text-muted">
            {{ error.statusMessage || error.message }}
          </p>
        </div>

        <div v-else-if="status === 'pending' && !projects" class="flex items-center justify-center py-12 text-muted">
          <UIcon name="i-lucide-loader-circle" class="mr-2 size-5 animate-spin" />
          Letar efter dokumentation…
        </div>

        <div v-else-if="list.length === 0" class="py-12 text-center text-sm text-muted">
          Inga repon med dokumentation hittades.
        </div>

        <div v-else class="grid gap-4 sm:grid-cols-2">
          <NuxtLink
            v-for="project in list"
            :key="project.repo"
            :to="`/docs/${project.repo}`"
            class="group flex flex-col gap-2 rounded-lg border border-default p-4 transition-colors hover:bg-elevated/50"
          >
            <div class="flex items-center gap-2">
              <UIcon name="i-lucide-book-open" class="size-5 text-primary" />
              <span class="font-semibold text-highlighted">{{ project.repo }}</span>
              <UBadge
                v-if="project.private"
                color="neutral"
                variant="subtle"
                size="sm"
              >
                privat
              </UBadge>
              <UBadge
                v-if="project.archived"
                color="warning"
                variant="subtle"
                size="sm"
              >
                arkiverad
              </UBadge>
            </div>
            <p class="text-sm leading-6 text-muted">
              {{ project.description || 'Ingen beskrivning' }}
            </p>
            <p class="mt-auto text-xs text-dimmed">
              {{ project.pageCount }} {{ project.pageCount === 1 ? 'sida' : 'sidor' }}
            </p>
          </NuxtLink>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
