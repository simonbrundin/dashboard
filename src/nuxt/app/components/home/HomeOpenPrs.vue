<script setup lang="ts">
import type { OpenPrsResponse } from '#shared/types/openPrs'
import {
  formatPrAge,
  partitionOpenPrs,
  PR_STALE_DAYS,
  repoShortName
} from '#shared/utils/openPrs'

const { data, pending, error, refresh } = await useAsyncData<OpenPrsResponse>(
  'home-open-prs',
  () => $fetch('/api/open-prs'),
  { server: false },
)

const isRefreshing = ref(false)

async function refreshStatus() {
  isRefreshing.value = true
  try {
    await refresh()
  } catch (err) {
    console.error('Failed to refresh open PRs:', err)
  } finally {
    isRefreshing.value = false
  }
}

const prs = computed(() => (data.value?.ok ? data.value.prs : []))
const summary = computed(() => (data.value?.ok ? data.value.summary : null))
const groups = computed(() => partitionOpenPrs(prs.value))
const listed = computed(() => [...groups.value.active, ...groups.value.drafts])
const isLoading = computed(() => pending.value && !data.value)

const failureMessage = computed(() => {
  if (error.value && !data.value) return 'Anropet till dashboardens API misslyckades.'
  const response = data.value
  return response && !response.ok ? response.error : null
})
</script>

<template>
  <UCard :ui="{ header: 'px-4 py-2.5', body: 'p-0 sm:p-0', footer: 'px-4 py-2' }">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <UIcon name="i-lucide-git-pull-request" class="size-5 text-primary shrink-0" />
          <span class="font-medium truncate">Öppna PR:er</span>
          <span v-if="summary" class="text-xs text-muted shrink-0">
            {{ summary.total }} öppna
          </span>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <template v-if="isLoading">
            <UBadge color="neutral" variant="subtle">
              <UIcon name="i-lucide-loader" class="size-3 mr-1 animate-spin" />
              Hämtar
            </UBadge>
          </template>
          <template v-else-if="summary">
            <UBadge v-if="summary.stale" color="warning" variant="subtle">
              <UIcon name="i-lucide-alert-triangle" class="size-3 mr-1" />
              {{ summary.stale }} väntar &gt; {{ PR_STALE_DAYS }} d
            </UBadge>
            <UBadge v-else-if="summary.active" color="info" variant="subtle">
              <UIcon name="i-lucide-git-pull-request" class="size-3 mr-1" />
              {{ summary.active }} att granska
            </UBadge>
          </template>

          <UButton
            variant="ghost"
            size="sm"
            square
            :loading="isRefreshing"
            aria-label="Uppdatera öppna PR:er"
            @click="refreshStatus"
          >
            <UIcon name="i-lucide-refresh-cw" class="size-4" />
          </UButton>
        </div>
      </div>
    </template>

    <div v-if="failureMessage" class="flex items-start gap-3 px-4 py-3">
      <UIcon name="i-lucide-circle-x" class="size-5 text-error shrink-0 mt-0.5" />
      <div class="min-w-0">
        <p class="text-sm font-medium">
          Kunde inte läsa öppna PR:er
        </p>
        <p class="text-xs text-muted break-words mt-0.5">
          {{ failureMessage }}
        </p>
      </div>
    </div>

    <div v-else-if="isLoading" class="flex items-center justify-center py-4">
      <UIcon name="i-lucide-loader" class="size-5 text-muted animate-spin" />
    </div>

    <div
      v-else-if="summary && summary.total === 0"
      class="flex items-center gap-2 px-4 py-2.5 text-xs text-muted"
    >
      <UIcon name="i-lucide-check-circle" class="size-4 text-success shrink-0" />
      Inga öppna PR:er.
    </div>

    <template v-else-if="summary">
      <div
        v-if="listed.length"
        class="max-h-60 overflow-y-auto divide-y divide-default"
      >
        <a
          v-for="pr in listed"
          :key="`${pr.repo}#${pr.number}`"
          :href="pr.url"
          target="_blank"
          rel="noopener noreferrer"
          :title="pr.title"
          class="flex items-center justify-between gap-2 px-4 py-1.5 hover:bg-elevated/50"
        >
          <div class="flex items-center gap-2 min-w-0">
            <UIcon
              :name="pr.draft ? 'i-lucide-git-pull-request-draft' : 'i-lucide-git-pull-request'"
              class="size-4 shrink-0"
              :class="pr.draft ? 'text-muted' : 'text-info'"
            />
            <span class="text-sm font-medium shrink-0">
              {{ repoShortName(pr.repo) }}#{{ pr.number }}
            </span>
            <span class="text-sm text-muted truncate">{{ pr.title }}</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <UBadge
              v-if="pr.draft"
              color="neutral"
              variant="subtle"
              size="xs"
            >
              Utkast
            </UBadge>
            <span class="text-xs text-muted tabular-nums shrink-0">
              {{ formatPrAge(pr.updatedAt) }}
            </span>
          </div>
        </a>
      </div>

      <details v-if="groups.bots.length" class="group">
        <summary
          class="flex items-center gap-2 px-4 py-2 text-xs text-muted cursor-pointer select-none list-none hover:bg-elevated/50 [&::-webkit-details-marker]:hidden"
        >
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3.5 shrink-0 transition-transform group-open:rotate-90"
          />
          <UIcon name="i-lucide-bot" class="size-4 shrink-0" />
          {{ groups.bots.length }} bot-PR{{ groups.bots.length === 1 ? '' : 'er' }}
        </summary>
        <div class="divide-y divide-default border-t border-default">
          <a
            v-for="pr in groups.bots"
            :key="`${pr.repo}#${pr.number}`"
            :href="pr.url"
            target="_blank"
            rel="noopener noreferrer"
            :title="pr.title"
            class="flex items-center justify-between gap-2 px-4 py-1.5 hover:bg-elevated/50"
          >
            <div class="flex items-center gap-2 min-w-0">
              <UIcon name="i-lucide-bot" class="size-4 text-muted shrink-0" />
              <span class="text-sm font-medium shrink-0">
                {{ repoShortName(pr.repo) }}#{{ pr.number }}
              </span>
              <span class="text-sm text-muted truncate">{{ pr.title }}</span>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <UBadge
                v-if="pr.draft"
                color="neutral"
                variant="subtle"
                size="xs"
              >
                Utkast
              </UBadge>
              <span class="text-xs text-muted tabular-nums shrink-0">
                {{ formatPrAge(pr.updatedAt) }}
              </span>
            </div>
          </a>
        </div>
      </details>
    </template>

    <template #footer>
      <div class="flex items-center justify-end">
        <UButton
          to="/delivery"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-arrow-up-right"
        >
          Öppna leveransvyn
        </UButton>
      </div>
    </template>
  </UCard>
</template>
