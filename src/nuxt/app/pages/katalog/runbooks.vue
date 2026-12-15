<script setup lang="ts">
import type { CatalogOverview } from '#shared/types/catalog'
import {
  buildRunbookReport,
  catalogComponentPath,
} from '#shared/utils/catalogInsights'

useHead({
  title: 'Runbooks | Katalog | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Runbooks och dokumentation för tjänsterna i katalogen - och vilka tjänster som saknar dem.',
    },
  ],
})

const { data, error, status, refresh } = await useFetch<CatalogOverview>('/api/catalog', {
  lazy: true,
})

const report = computed(() =>
  data.value
    ? buildRunbookReport(data.value)
    : { runbooks: [], missingRunbooks: [], docs: [], missingDocs: [] },
)

const stats = computed(() => [
  {
    label: 'Runbooks',
    value: report.value.runbooks.length,
    icon: 'i-lucide-clipboard-list',
  },
  {
    label: 'Saknar runbook',
    value: report.value.missingRunbooks.length,
    icon: 'i-lucide-clipboard-x',
  },
  {
    label: 'Dokumentation',
    value: report.value.docs.length,
    icon: 'i-lucide-book-open',
  },
  {
    label: 'Saknar docs',
    value: report.value.missingDocs.length,
    icon: 'i-lucide-book-x',
  },
])

function lifecycleColor(lifecycle: string) {
  if (lifecycle === 'production') return 'success'
  if (lifecycle === 'experimental') return 'info'
  return 'neutral'
}
</script>

<template>
  <UDashboardPanel id="katalog-runbooks">
    <template #header>
      <UDashboardNavbar title="Runbooks">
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
            Runbook- och dokumentationslänkarna kommer från
            <code class="text-xs">idp.simonbrundin.com/runbook</code> och
            <code class="text-xs">idp.simonbrundin.com/docs</code> på tjänstens
            Flux-kustomization eller namespace. Vyn visar också vilka tjänster som
            saknar länkarna.
          </p>
        </div>

        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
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

        <section>
          <h2 class="text-lg font-medium mb-1">
            Runbooks
          </h2>
          <p class="text-sm text-muted mb-3">
            Tjänster med en runbook-länk.
          </p>
          <p v-if="!report.runbooks.length" class="text-sm text-muted">
            Inga tjänster har en runbook-länk ännu.
          </p>
          <div v-else class="space-y-2">
            <div
              v-for="entry in report.runbooks"
              :key="entry.serviceId"
              class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <div class="flex flex-wrap items-center gap-2 min-w-0">
                <UIcon name="i-lucide-clipboard-list" class="size-4 text-primary shrink-0" />
                <NuxtLink
                  :to="catalogComponentPath(entry.serviceId)"
                  class="font-medium text-highlighted hover:underline"
                >
                  {{ entry.serviceName }}
                </NuxtLink>
                <UBadge :color="lifecycleColor(entry.lifecycle)" variant="subtle" size="xs">
                  {{ entry.lifecycle }}
                </UBadge>
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{ entry.owner }}
                </UBadge>
                <UBadge
v-if="entry.tier !== null"
color="primary"
variant="subtle"
size="xs">
                  Tier {{ entry.tier }}
                </UBadge>
              </div>
              <UButton
                :to="entry.url"
                target="_blank"
                size="xs"
                variant="subtle"
                color="neutral"
                icon="i-lucide-external-link"
              >
                {{ entry.label }}
              </UButton>
            </div>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-1">
            Saknar runbook
          </h2>
          <p class="text-sm text-muted mb-3">
            Tjänster utan runbook-länk. Har de dokumentation visas den som genväg.
          </p>
          <p v-if="!report.missingRunbooks.length" class="text-sm text-muted">
            Alla tjänster har en runbook.
          </p>
          <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-2">
            <div
              v-for="entry in report.missingRunbooks"
              :key="entry.serviceId"
              class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <div class="flex flex-wrap items-center gap-2 min-w-0">
                <UIcon name="i-lucide-clipboard-x" class="size-4 text-muted shrink-0" />
                <NuxtLink
                  :to="catalogComponentPath(entry.serviceId)"
                  class="font-medium text-highlighted hover:underline"
                >
                  {{ entry.serviceName }}
                </NuxtLink>
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{ entry.owner }}
                </UBadge>
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{ entry.system }}
                </UBadge>
              </div>
              <div class="flex items-center gap-2">
                <UButton
                  v-if="entry.docsUrl"
                  :to="entry.docsUrl"
                  target="_blank"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-book-open"
                >
                  Docs
                </UButton>
                <UBadge
v-else
color="warning"
variant="subtle"
size="xs">
                  Saknar både runbook och docs
                </UBadge>
              </div>
            </div>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-1">
            Dokumentation
          </h2>
          <p class="text-sm text-muted mb-3">
            Tjänster med en docs-länk. Projektdokumentationen i övrigt ligger under
            <NuxtLink to="/docs" class="text-primary hover:underline">Dokumentation</NuxtLink>.
          </p>
          <p v-if="!report.docs.length" class="text-sm text-muted">
            Inga tjänster har en docs-länk ännu.
          </p>
          <div v-else class="space-y-2">
            <div
              v-for="entry in report.docs"
              :key="entry.serviceId"
              class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <div class="flex flex-wrap items-center gap-2 min-w-0">
                <UIcon name="i-lucide-book-open" class="size-4 text-secondary shrink-0" />
                <NuxtLink
                  :to="catalogComponentPath(entry.serviceId)"
                  class="font-medium text-highlighted hover:underline"
                >
                  {{ entry.serviceName }}
                </NuxtLink>
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{ entry.owner }}
                </UBadge>
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{ entry.system }}
                </UBadge>
              </div>
              <UButton
                :to="entry.url"
                target="_blank"
                size="xs"
                variant="subtle"
                color="neutral"
                icon="i-lucide-external-link"
              >
                {{ entry.label }}
              </UButton>
            </div>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-1">
            Saknar dokumentation
          </h2>
          <p class="text-sm text-muted mb-3">
            Tjänster utan docs-länk.
          </p>
          <p v-if="!report.missingDocs.length" class="text-sm text-muted">
            Alla tjänster har en docs-länk.
          </p>
          <div v-else class="flex flex-wrap gap-2">
            <UButton
              v-for="entry in report.missingDocs"
              :key="entry.serviceId"
              :to="catalogComponentPath(entry.serviceId)"
              size="xs"
              variant="subtle"
              color="neutral"
              icon="i-lucide-book-x"
            >
              {{ entry.serviceName }}
            </UButton>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
