<script setup lang="ts">
import type { DeliveryOverview } from '~/types'

const { data, error, status, refresh } = await useFetch<DeliveryOverview>('/api/delivery', {
  // Lazy som github-repos-sidan: API:t gör kubectl- och GitHub-anrop
  // som inte ska blockera SSR.
  lazy: true
})

const summary = computed(() => data.value?.summary)

const stats = computed(() => [
  { label: 'Repositories', value: summary.value?.repositories ?? 0, icon: 'i-lucide-git-branch' },
  { label: 'Applications', value: summary.value?.applications ?? 0, icon: 'i-lucide-box' },
  { label: 'Healthy in prod', value: summary.value?.healthyApplications ?? 0, icon: 'i-lucide-heart-pulse' },
  { label: 'Preview envs', value: summary.value?.environments ?? 0, icon: 'i-lucide-flask-conical' },
  { label: 'Open PRs', value: summary.value?.openPullRequests ?? 0, icon: 'i-lucide-git-pull-request' }
])

function statusColor(status: string) {
  if (status === 'Ready') return 'success'
  if (status === 'Progressing') return 'info'
  if (status === 'NotReady') return 'error'
  return 'neutral'
}

// Tidsstämplar räknas först efter mount. Annars renderar server och
// klient olika värden ("8m ago" mot "9m ago") och Vue klagar på
// hydration-mismatch.
const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})

function shortSha(sha?: string | null) {
  if (!sha) return '-'
  return sha.slice(0, 7)
}

function timeLabel(date?: string | null) {
  if (!date) return '-'
  const parsed = new Date(date)
  if (Number.isNaN(parsed.getTime())) return '-'

  if (!mounted.value) {
    // UTC under hydrering - samma sträng på server och klient.
    return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  }

  const minutes = Math.floor((Date.now() - parsed.getTime()) / 60000)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}
</script>

<template>
  <UDashboardPanel id="delivery">
    <template #header>
      <UDashboardNavbar title="Delivery">
        <template #leading>
          <UDashboardSidebarCollapse />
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
        <UIcon name="i-lucide-alert-circle" class="size-12 text-error" />
        <p class="text-muted">
          Failed to load delivery data
        </p>
        <p class="text-sm text-muted">
          {{ error.message }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-8">
        <div class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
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
            Production
          </h2>
          <div class="space-y-2">
            <div
              v-for="app in data?.applications ?? []"
              :key="app.name"
              class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <a
                    v-if="app.url"
                    :href="`https://${app.url}`"
                    target="_blank"
                    class="font-medium text-highlighted hover:underline truncate"
                  >
                    {{ app.name }}
                  </a>
                  <span v-else class="font-medium truncate">
                    {{ app.name }}
                  </span>
                  <UBadge
                    :label="app.status"
                    size="xs"
                    :color="statusColor(app.status)"
                    variant="subtle"
                  />
                </div>
                <p class="text-sm text-muted mt-1">
                  <span v-if="app.repo">{{ app.repo }}</span>
                  <span v-if="app.repo"> · </span>
                  namespace {{ app.namespace }}
                </p>
              </div>
              <div class="flex items-center gap-4 text-sm">
                <div>
                  <p class="text-muted text-xs uppercase">
                    Branch
                  </p>
                  <p>{{ app.branch || '-' }}</p>
                </div>
                <div>
                  <p class="text-muted text-xs uppercase">
                    Version
                  </p>
                  <p class="font-mono">
                    {{ shortSha(app.commit) }}
                  </p>
                </div>
                <div>
                  <p class="text-muted text-xs uppercase">
                    Reconciled
                  </p>
                  <p>{{ timeLabel(app.lastReconciled) }}</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-3">
            Preview environments
          </h2>
          <p
            v-if="!data?.environments.length"
            class="text-sm text-muted"
          >
            No active preview environments
          </p>
          <div v-else class="space-y-2">
            <div
              v-for="environment in data?.environments ?? []"
              :key="environment.namespace"
              class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="font-medium truncate">
                    {{ environment.namespace }}
                  </span>
                  <UBadge
                    :label="environment.healthy ? 'Running' : 'Degraded'"
                    size="xs"
                    :color="environment.healthy ? 'success' : 'warning'"
                    variant="subtle"
                  />
                </div>
                <p class="text-sm text-muted mt-1">
                  <span v-if="environment.prNumber">PR #{{ environment.prNumber }}</span>
                  <span v-if="environment.prNumber"> · </span>
                  <span v-if="environment.branch">{{ environment.branch }}</span>
                  <span v-if="environment.branch"> · </span>
                  <span v-if="environment.owner">{{ environment.owner }}</span>
                </p>
              </div>
              <div class="flex items-center gap-4 text-sm">
                <div>
                  <p class="text-muted text-xs uppercase">
                    Commit
                  </p>
                  <p class="font-mono">
                    {{ shortSha(environment.commit) }}
                  </p>
                </div>
                <div>
                  <p class="text-muted text-xs uppercase">
                    Created
                  </p>
                  <p>{{ timeLabel(environment.createdAt) }}</p>
                </div>
                <UButton
                  v-if="environment.url"
                  :to="`https://${environment.url}`"
                  target="_blank"
                  icon="i-lucide-external-link"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                />
              </div>
            </div>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-3">
            Open pull requests
          </h2>
          <div class="space-y-2">
            <div
              v-for="pullRequest in (data?.openPullRequests ?? []).slice(0, 25)"
              :key="`${pullRequest.repo}-${pullRequest.number}`"
              class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <a
                    :href="pullRequest.url"
                    target="_blank"
                    class="font-medium text-highlighted hover:underline truncate"
                  >
                    {{ pullRequest.title }}
                  </a>
                  <UBadge
                    v-if="pullRequest.draft"
                    label="Draft"
                    size="xs"
                    color="warning"
                    variant="subtle"
                  />
                </div>
                <p class="text-sm text-muted mt-1">
                  {{ pullRequest.repo }} #{{ pullRequest.number }}
                  · {{ pullRequest.author }}
                  <span v-if="pullRequest.branch"> · {{ pullRequest.branch }}</span>
                </p>
              </div>
              <p class="text-sm text-muted">
                {{ timeLabel(pullRequest.updatedAt) }}
              </p>
            </div>
            <p
              v-if="(data?.openPullRequests.length ?? 0) > 25"
              class="text-sm text-muted"
            >
              Visar de 25 senast uppdaterade av {{ data?.openPullRequests.length }} öppna PR:er.
            </p>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-3">
            Recently merged
          </h2>
          <p class="text-sm text-muted mb-3">
            Merged pull requests across your repositories. Deployments below show which of them reached production.
          </p>
          <div class="space-y-2">
            <div
              v-for="pullRequest in (data?.mergedPullRequests ?? []).slice(0, 10)"
              :key="`${pullRequest.repo}-${pullRequest.number}`"
              class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <div class="min-w-0">
                <a
                  :href="pullRequest.url"
                  target="_blank"
                  class="font-medium text-highlighted hover:underline truncate"
                >
                  {{ pullRequest.title }}
                </a>
                <p class="text-sm text-muted mt-1">
                  {{ pullRequest.repo }} #{{ pullRequest.number }}
                  · {{ pullRequest.author }}
                </p>
              </div>
              <p class="text-sm text-muted">
                {{ timeLabel(pullRequest.mergedAt) }}
              </p>
            </div>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-3">
            Deployments
          </h2>
          <p class="text-sm text-muted mb-3">
            Reconciliation history from Flux, linked to the pull request that introduced the commit.
          </p>
          <div class="space-y-2">
            <div
              v-for="deployment in (data?.deployments ?? []).slice(0, 15)"
              :key="`${deployment.app}-${deployment.commit}-${deployment.reconciledAt}`"
              class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="font-medium truncate">
                    {{ deployment.app }}
                  </span>
                  <UBadge
                    :label="deployment.success ? 'Succeeded' : 'Failed'"
                    size="xs"
                    :color="deployment.success ? 'success' : 'error'"
                    variant="subtle"
                  />
                </div>
                <p class="text-sm text-muted mt-1">
                  <span class="font-mono">{{ shortSha(deployment.commit) }}</span>
                  <span> · {{ deployment.branch || '-' }}</span>
                  <template v-if="deployment.prNumber">
                    · <a
                      :href="deployment.prUrl ?? undefined"
                      target="_blank"
                      class="hover:underline"
                    >PR #{{ deployment.prNumber }}</a>
                  </template>
                  <template v-if="deployment.prAuthor">
                    · {{ deployment.prAuthor }}
                  </template>
                </p>
              </div>
              <p class="text-sm text-muted">
                {{ timeLabel(deployment.reconciledAt) }}
              </p>
            </div>
          </div>
        </section>

        <section>
          <h2 class="text-lg font-medium mb-3">
            Repositories
          </h2>
          <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
            <div
              v-for="repository in data?.repositories ?? []"
              :key="repository.fullName"
              class="flex items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <div class="min-w-0">
                <a
                  :href="repository.url"
                  target="_blank"
                  class="font-medium text-highlighted hover:underline truncate"
                >
                  {{ repository.name }}
                </a>
                <p class="text-sm text-muted mt-1">
                  {{ repository.language ?? '-' }} · {{ repository.defaultBranch }}
                </p>
              </div>
              <UBadge
                v-if="repository.openPullRequests"
                :label="`${repository.openPullRequests} PR`"
                size="xs"
                color="info"
                variant="subtle"
              />
            </div>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
