<script setup lang="ts">
import type { CatalogOverview } from '#shared/types/catalog'
import type { CatalogScorecardCheckId } from '#shared/types/catalogInsights'
import {
  buildScorecard,
  catalogComponentPath,
  SCORECARD_ATTENTION_THRESHOLD,
} from '#shared/utils/catalogInsights'

useHead({
  title: 'Scorecard | Katalog | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Scorecard för tjänstekatalogen: ägare, beskrivning, tier, dokumentation, runbook, git-repo och live-status per tjänst.',
    },
  ],
})

const { data, error, status, refresh } = await useFetch<CatalogOverview>('/api/catalog', {
  lazy: true,
})

const scorecard = computed(() => (data.value ? buildScorecard(data.value) : null))

const search = ref('')
const onlyAttention = ref(false)

const filteredEntries = computed(() => {
  const query = search.value.trim().toLowerCase()
  return (scorecard.value?.entries ?? []).filter((entry) => {
    if (onlyAttention.value && entry.percentage >= SCORECARD_ATTENTION_THRESHOLD) {
      return false
    }
    if (!query) return true
    return [entry.name, entry.owner, entry.system, entry.type]
      .join(' ')
      .toLowerCase()
      .includes(query)
  })
})

const stats = computed(() => [
  {
    label: 'Tjänster',
    value: scorecard.value?.summary.services ?? 0,
    icon: 'i-lucide-blocks',
  },
  {
    label: 'Snittpoäng',
    value: scorecard.value?.summary.averagePercentage === null || scorecard.value?.summary.averagePercentage === undefined
      ? '-'
      : `${scorecard.value.summary.averagePercentage}%`,
    icon: 'i-lucide-gauge',
  },
  {
    label: 'Perfekta',
    value: scorecard.value?.summary.perfect ?? 0,
    icon: 'i-lucide-circle-check',
  },
  {
    label: `Under ${SCORECARD_ATTENTION_THRESHOLD}%`,
    value: scorecard.value?.summary.needsAttention ?? 0,
    icon: 'i-lucide-triangle-alert',
  },
])

const columns = computed(() => scorecard.value?.summary.byCheck ?? [])

function checkPassed(entryChecks: Array<{ id: CatalogScorecardCheckId; passed: boolean }>, id: CatalogScorecardCheckId) {
  return entryChecks.find(check => check.id === id)?.passed ?? false
}

function percentageColor(percentage: number) {
  if (percentage >= 85) return 'success'
  if (percentage >= SCORECARD_ATTENTION_THRESHOLD) return 'warning'
  return 'error'
}

function barColor(percentage: number) {
  if (percentage >= 85) return 'bg-success'
  if (percentage >= SCORECARD_ATTENTION_THRESHOLD) return 'bg-warning'
  return 'bg-error'
}
</script>

<template>
  <UDashboardPanel id="katalog-scorecard">
    <template #header>
      <UDashboardNavbar title="Scorecard">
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
            Varje tjänst poängsätts på sju krav som en IDP-portal brukar följa upp:
            ägare, beskrivning, tier, dokumentation, runbook, git-repo och live-status.
            Poängen är en spegling av metadata och Flux/Kubernetes-läget – inget sparas.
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
          <h2 class="text-lg font-medium mb-3">
            Krav per kontroll
          </h2>
          <div class="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-4">
            <div
              v-for="check in scorecard?.summary.byCheck ?? []"
              :key="check.id"
              class="rounded-lg border border-default p-4"
            >
              <p class="text-sm font-medium text-highlighted">
                {{ check.label }}
              </p>
              <p class="text-xl font-semibold mt-1">
                {{ check.passed }}<span class="text-sm text-muted">/{{ check.total }}</span>
              </p>
              <div class="h-1.5 rounded-full bg-elevated mt-2 overflow-hidden">
                <div
                  class="h-full rounded-full"
                  :class="barColor(check.percentage ?? 0)"
                  :style="{ width: `${check.percentage ?? 0}%` }"
                />
              </div>
              <p class="text-xs text-muted mt-1">
                {{ check.percentage === null ? '–' : `${check.percentage}%` }}
              </p>
            </div>
          </div>
        </section>

        <section>
          <div class="flex flex-wrap items-end justify-between gap-3 mb-3">
            <div>
              <h2 class="text-lg font-medium">
                Tjänster
              </h2>
              <p class="text-sm text-muted">
                Sämst först. Klicka på en tjänst för detaljvyn.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <UInput
                v-model="search"
                placeholder="Sök tjänst, ägare, system..."
                icon="i-lucide-search"
                class="w-64"
              />
              <UButton
                :variant="onlyAttention ? 'solid' : 'outline'"
                :color="onlyAttention ? 'primary' : 'neutral'"
                size="sm"
                icon="i-lucide-triangle-alert"
                @click="onlyAttention = !onlyAttention"
              >
                Under {{ SCORECARD_ATTENTION_THRESHOLD }}%
              </UButton>
            </div>
          </div>

          <p v-if="!filteredEntries.length" class="text-sm text-muted">
            Inga tjänster matchar filtren.
          </p>

          <div v-else class="overflow-x-auto rounded-lg border border-default">
            <table class="w-full text-sm">
              <thead class="bg-elevated/50 text-xs uppercase text-muted">
                <tr>
                  <th class="text-left font-medium px-4 py-3">
                    Tjänst
                  </th>
                  <th class="text-left font-medium px-4 py-3">
                    Poäng
                  </th>
                  <th
                    v-for="column in columns"
                    :key="column.id"
                    class="text-center font-medium px-3 py-3"
                  >
                    {{ column.label }}
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="entry in filteredEntries"
                  :key="entry.id"
                  class="hover:bg-elevated/30"
                >
                  <td class="px-4 py-3">
                    <NuxtLink
                      :to="catalogComponentPath(entry.id)"
                      class="font-medium text-highlighted hover:underline"
                    >
                      {{ entry.name }}
                    </NuxtLink>
                    <p class="text-xs text-muted">
                      {{ entry.owner }} · {{ entry.system }}
                    </p>
                  </td>
                  <td class="px-4 py-3">
                    <div class="flex items-center gap-2">
                      <UBadge :color="percentageColor(entry.percentage)" variant="subtle" size="xs">
                        {{ entry.percentage }}%
                      </UBadge>
                      <span class="text-xs text-muted">{{ entry.score }}/{{ entry.total }}</span>
                    </div>
                  </td>
                  <td
                    v-for="column in columns"
                    :key="column.id"
                    class="text-center px-3 py-3"
                  >
                    <UIcon
                      :name="checkPassed(entry.checks, column.id) ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
                      :class="checkPassed(entry.checks, column.id) ? 'text-success' : 'text-error'"
                      class="size-4"
                      :title="`${column.label}: ${checkPassed(entry.checks, column.id) ? 'uppfyllt' : 'saknas'}`"
                    />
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
