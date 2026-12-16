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
  <UCard :ui="{ root: 'flex h-full min-h-0 flex-col', header: 'px-3 py-1.5', body: 'min-h-0 flex-1 overflow-y-auto p-0 sm:p-0' }">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 min-w-0">
          <UIcon name="i-lucide-git-pull-request" class="size-4 text-primary shrink-0" />
          <span class="text-sm font-medium truncate">Öppna PR:er</span>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <template v-if="isLoading">
            <UBadge color="neutral" variant="subtle" size="xs">
              <UIcon name="i-lucide-loader" class="size-3 mr-1 animate-spin" />
              Hämtar
            </UBadge>
          </template>
          <template v-else-if="summary">
            <UBadge
              v-if="summary.stale"
              color="warning"
              variant="subtle"
              size="xs"
            >
              <UIcon name="i-lucide-alert-triangle" class="size-3 mr-1" />
              {{ summary.stale }} väntar &gt; {{ PR_STALE_DAYS }} d
            </UBadge>
            <UBadge
              v-else-if="summary.active"
              color="info"
              variant="subtle"
              size="xs"
            >
              <UIcon name="i-lucide-git-pull-request" class="size-3 mr-1" />
              {{ summary.active }} att granska
            </UBadge>
          </template>

          <UButton
            to="/delivery"
            variant="ghost"
            size="xs"
            square
            color="neutral"
            icon="i-lucide-arrow-up-right"
            aria-label="Öppna leveransvyn"
            title="Öppna leveransvyn"
          />

          <UButton
            variant="ghost"
            size="xs"
            square
            :loading="isRefreshing"
            aria-label="Uppdatera öppna PR:er"
            @click="refreshStatus"
          >
            <UIcon name="i-lucide-refresh-cw" class="size-3.5" />
          </UButton>
        </div>
      </div>
    </template>

    <div v-if="failureMessage" class="flex items-start gap-2 px-3 py-2 text-xs">
      <UIcon name="i-lucide-circle-x" class="size-4 text-error shrink-0 mt-0.5" />
      <div class="min-w-0">
        <p class="font-medium">
          Kunde inte läsa öppna PR:er
        </p>
        <p class="text-muted break-words mt-0.5 leading-tight">
          {{ failureMessage }}
        </p>
      </div>
    </div>

    <div v-else-if="isLoading" class="flex items-center justify-center py-3">
      <UIcon name="i-lucide-loader" class="size-4 text-muted animate-spin" />
    </div>

    <div
      v-else-if="summary && summary.total === 0"
      class="flex items-center gap-1.5 px-3 py-2 text-xs text-muted"
    >
      <UIcon name="i-lucide-check-circle" class="size-3.5 text-success shrink-0" />
      Inga öppna PR:er.
    </div>

    <template v-else-if="summary">
      <div
        v-if="listed.length"
        class="divide-y divide-default"
      >
        <a
          v-for="pr in listed"
          :key="`${pr.repo}#${pr.number}`"
          :href="pr.url"
          target="_blank"
          rel="noopener noreferrer"
          :title="pr.title"
          class="flex items-center justify-between gap-2 px-3 py-1 hover:bg-elevated/50"
        >
          <div class="flex items-center gap-1.5 min-w-0">
            <UIcon
              :name="pr.draft ? 'i-lucide-git-pull-request-draft' : 'i-lucide-git-pull-request'"
              class="size-3.5 shrink-0"
              :class="pr.draft ? 'text-muted' : 'text-info'"
            />
            <span class="text-xs font-medium shrink-0">
              {{ repoShortName(pr.repo) }}#{{ pr.number }}
            </span>
            <span class="text-xs text-muted truncate">{{ pr.title }}</span>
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
            <span class="text-[11px] text-muted tabular-nums shrink-0">
              {{ formatPrAge(pr.updatedAt) }}
            </span>
          </div>
        </a>
      </div>

      <details v-if="groups.bots.length" class="group">
        <summary
          class="flex items-center gap-1.5 px-3 py-1.5 text-[11px] text-muted cursor-pointer select-none list-none hover:bg-elevated/50 [&::-webkit-details-marker]:hidden"
        >
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3 shrink-0 transition-transform group-open:rotate-90"
          />
          <UIcon name="i-lucide-bot" class="size-3.5 shrink-0" />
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
            class="flex items-center justify-between gap-2 px-3 py-1 hover:bg-elevated/50"
          >
            <div class="flex items-center gap-1.5 min-w-0">
              <UIcon name="i-lucide-bot" class="size-3.5 text-muted shrink-0" />
              <span class="text-xs font-medium shrink-0">
                {{ repoShortName(pr.repo) }}#{{ pr.number }}
              </span>
              <span class="text-xs text-muted truncate">{{ pr.title }}</span>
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
              <span class="text-[11px] text-muted tabular-nums shrink-0">
                {{ formatPrAge(pr.updatedAt) }}
              </span>
            </div>
          </a>
        </div>
      </details>
    </template>
  </UCard>
</template>
