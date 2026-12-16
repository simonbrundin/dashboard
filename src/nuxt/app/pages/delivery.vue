<script setup lang="ts">
import type { DeliveryOverview } from '~/types'
import type { CiOverview, CiState } from '#shared/types/ci'

const { data, error, status, refresh } = await useFetch<DeliveryOverview>('/api/delivery', {
  // Lazy som github-repos-sidan: API:t gör kubectl- och GitHub-anrop
  // som inte ska blockera SSR.
  lazy: true
})

const { data: ciData, error: ciError } = await useFetch<CiOverview>('/api/ci', {
  lazy: true
})

const ciByRepo = computed(() => new Map(
  (ciData.value?.repositories ?? []).map(repo => [repo.fullName.toLowerCase(), repo])
))

const ciErrors = computed(() => {
  if (ciError.value) return ['Anropet till dashboardens CI-API misslyckades.']
  return ciData.value?.errors ?? []
})

const repositories = computed(() => (data.value?.repositories ?? []).map(repository => ({
  ...repository,
  ci: ciByRepo.value.get(repository.fullName.toLowerCase()) ?? null
})))

const ciSummary = computed(() => ciData.value?.summary)

const summary = computed(() => data.value?.summary)

const stats = computed(() => [
  { label: 'Repositories', value: summary.value?.repositories ?? 0, icon: 'i-lucide-git-branch' },
  { label: 'Applications', value: summary.value?.applications ?? 0, icon: 'i-lucide-box' },
  { label: 'Healthy in prod', value: summary.value?.healthyApplications ?? 0, icon: 'i-lucide-heart-pulse' },
  { label: 'Preview envs', value: summary.value?.environments ?? 0, icon: 'i-lucide-flask-conical' },
  { label: 'Open PRs', value: summary.value?.openPullRequests ?? 0, icon: 'i-lucide-git-pull-request' },
  { label: 'CI failing', value: ciSummary.value?.failure ?? 0, icon: 'i-lucide-circle-x' }
])

function statusColor(status: string) {
  if (status === 'Ready') return 'success'
  if (status === 'Progressing') return 'info'
  if (status === 'NotReady') return 'error'
  return 'neutral'
}

function ciStateColor(state: CiState) {
  if (state === 'success') return 'success'
  if (state === 'failure' || state === 'error') return 'error'
  if (state === 'running') return 'info'
  return 'neutral'
}

function ciStateLabel(state: CiState) {
  if (state === 'success') return 'CI grön'
  if (state === 'failure') return 'CI röd'
  if (state === 'running') return 'CI kör'
  if (state === 'cancelled') return 'Avbruten'
  if (state === 'error') return 'Kunde inte läsa'
  if (state === 'no_runs') return 'Inga körningar'
  return 'Neutral'
}

function ciStateIcon(state: CiState) {
  if (state === 'success') return 'i-lucide-circle-check'
  if (state === 'failure') return 'i-lucide-circle-x'
  if (state === 'running') return 'i-lucide-loader-circle'
  if (state === 'error') return 'i-lucide-triangle-alert'
  if (state === 'cancelled') return 'i-lucide-circle-minus'
  if (state === 'no_runs') return 'i-lucide-circle'
  return 'i-lucide-circle'
}

function ciStateIconClass(state: CiState) {
  if (state === 'success') return 'text-success'
  if (state === 'failure' || state === 'error') return 'text-error'
  if (state === 'running') return 'text-info animate-spin'
  return 'text-muted'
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
        <UAlert
          v-if="ciErrors.length"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="Viss CI-status kunde inte läsas"
          :description="ciErrors.join(' · ')"
        />

        <div class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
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
            Repositories
          </h2>
          <p class="text-sm text-muted mb-3">
            One row per repository, sorted by the latest commit. Each row shows open pull requests,
            preview environments and production status.
          </p>

          <div class="space-y-2">
            <div
              v-for="repository in repositories"
              :key="repository.fullName"
              class="p-4 rounded-lg border border-default"
            >
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <a
                      :href="repository.url"
                      target="_blank"
                      class="font-medium text-highlighted hover:underline truncate"
                    >
                      {{ repository.name }}
                    </a>
                    <UBadge
                      v-if="repository.private"
                      label="Private"
                      size="xs"
                      color="neutral"
                      variant="subtle"
                    />
                  </div>
                  <p class="text-sm text-muted mt-1">
                    {{ repository.language ?? '-' }} · {{ repository.defaultBranch }}
                    · last commit {{ timeLabel(repository.pushedAt) }}
                  </p>
                </div>
                <div class="flex items-center gap-2 text-sm">
                  <UBadge
                    v-if="repository.openPullRequests.length"
                    :label="`${repository.openPullRequests.length} PR`"
                    size="xs"
                    color="info"
                    variant="subtle"
                  />
                  <UBadge
                    v-if="repository.environments.length"
                    :label="`${repository.environments.length} preview`"
                    size="xs"
                    color="warning"
                    variant="subtle"
                  />
                  <UBadge
                    v-if="repository.applications.length"
                    :label="`${repository.applications.length} prod`"
                    size="xs"
                    :color="repository.applications.every(app => app.ready) ? 'success' : 'error'"
                    variant="subtle"
                  />
                </div>
              </div>

              <div
                v-if="repository.ci"
                class="flex flex-wrap items-center gap-2 text-xs mt-2"
              >
                <UIcon
                  :name="ciStateIcon(repository.ci.state)"
                  class="size-3.5"
                  :class="ciStateIconClass(repository.ci.state)"
                />
                <span class="font-medium text-highlighted truncate">
                  {{ repository.ci.latestRun?.name || 'Workflow' }}
                </span>
                <UBadge
                  :color="ciStateColor(repository.ci.state)"
                  variant="subtle"
                  size="xs"
                >
                  {{ ciStateLabel(repository.ci.state) }}
                </UBadge>
                <template v-if="repository.ci.latestRun">
                  <span class="font-mono text-muted">
                    {{ repository.ci.latestRun.branch || '-' }}@{{ shortSha(repository.ci.latestRun.sha) }}
                  </span>
                  <span
                    v-if="repository.ci.latestRun.event"
                    class="text-muted"
                  >
                    {{ repository.ci.latestRun.event }}
                  </span>
                  <span class="text-muted">
                    {{ timeLabel(repository.ci.latestRun.updatedAt ?? repository.ci.latestRun.createdAt) }}
                  </span>
                  <a
                    v-if="repository.ci.latestRun.url"
                    :href="repository.ci.latestRun.url"
                    target="_blank"
                    class="text-primary hover:underline"
                  >
                    Öppna körning
                  </a>
                </template>
                <span v-else-if="repository.ci.error" class="text-error">
                  {{ repository.ci.error }}
                </span>
                <span v-else class="text-muted">
                  Inga workflow-körningar
                </span>
              </div>

              <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 mt-4">
                <div>
                  <p class="text-xs uppercase text-muted mb-1">
                    Open pull requests
                  </p>
                  <p v-if="!repository.openPullRequests.length" class="text-sm text-muted">
                    -
                  </p>
                  <ul v-else class="space-y-1">
                    <li
                      v-for="pullRequest in repository.openPullRequests"
                      :key="pullRequest.number"
                      class="text-sm"
                    >
                      <a
                        :href="pullRequest.url"
                        target="_blank"
                        class="text-highlighted hover:underline"
                      >
                        #{{ pullRequest.number }} {{ pullRequest.title }}
                      </a>
                      <span class="text-muted"> · {{ pullRequest.author }}</span>
                      <UBadge
                        v-if="pullRequest.draft"
                        label="Draft"
                        size="xs"
                        color="warning"
                        variant="subtle"
                      />
                    </li>
                  </ul>
                </div>

                <div>
                  <p class="text-xs uppercase text-muted mb-1">
                    Preview environments
                  </p>
                  <p v-if="!repository.environments.length" class="text-sm text-muted">
                    -
                  </p>
                  <ul v-else class="space-y-1">
                    <li
                      v-for="environment in repository.environments"
                      :key="environment.namespace"
                      class="text-sm flex items-center gap-2"
                    >
                      <span class="truncate">{{ environment.namespace }}</span>
                      <UBadge
                        :label="environment.healthy ? 'Running' : 'Degraded'"
                        size="xs"
                        :color="environment.healthy ? 'success' : 'warning'"
                        variant="subtle"
                      />
                      <a
                        v-if="environment.url"
                        :href="`https://${environment.url}`"
                        target="_blank"
                        class="text-muted hover:underline"
                      >
                        <UIcon name="i-lucide-external-link" class="size-3.5" />
                      </a>
                    </li>
                  </ul>
                </div>

                <div>
                  <p class="text-xs uppercase text-muted mb-1">
                    Production
                  </p>
                  <p v-if="!repository.applications.length" class="text-sm text-muted">
                    -
                  </p>
                  <ul v-else class="space-y-1">
                    <li
                      v-for="application in repository.applications"
                      :key="application.name"
                      class="text-sm flex items-center gap-2"
                    >
                      <a
                        v-if="application.url"
                        :href="`https://${application.url}`"
                        target="_blank"
                        class="text-highlighted hover:underline truncate"
                      >
                        {{ application.name }}
                      </a>
                      <span v-else class="truncate">{{ application.name }}</span>
                      <UBadge
                        :label="application.status"
                        size="xs"
                        :color="statusColor(application.status)"
                        variant="subtle"
                      />
                      <span class="text-muted font-mono">{{ shortSha(application.commit) }}</span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>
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
      </div>
    </template>
  </UDashboardPanel>
</template>
