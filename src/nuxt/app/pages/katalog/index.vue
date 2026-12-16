<script setup lang="ts">
import type {
  CatalogComponentType,
  CatalogLifecycle,
  CatalogLinkKind,
  CatalogOverview,
  CatalogStatus,
} from '#shared/types/catalog'
import { catalogComponentPath } from '#shared/utils/catalogInsights'

useHead({
  title: 'Katalog | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Tjänstekatalog enligt IDP-modellen: ägare, typ, livscykel, länkar, beroenden och live-status för plattformens tjänster.',
    },
  ],
})

useSeoMeta({
  title: 'Katalog',
  description:
    'Tjänstekatalog enligt IDP: ägare, livscykel, beroenden, länkar och live-status för plattformens tjänster.',
})

const { data, error, status, refresh } = await useFetch<CatalogOverview>('/api/catalog', {
  lazy: true,
})

const toast = useToast()

const search = ref('')
const lifecycle = ref<string>('all')
const componentType = ref<string>('all')
const system = ref<string>('all')
const owner = ref<string>('all')
const showRepositories = ref(false)

const iconTarget = ref<{ id: string; name: string; icon: string } | null>(null)
const iconSaving = ref(false)

const lifecycleOptions = [
  { label: 'Alla livscykler', value: 'all' },
  { label: 'Produktion', value: 'production' },
  { label: 'Experiment', value: 'experimental' },
  { label: 'Utfasad', value: 'deprecated' },
]

const typeLabels: Record<CatalogComponentType, string> = {
  service: 'Tjänst',
  website: 'Webbplats',
  library: 'Bibliotek',
  tool: 'Verktyg',
  platform: 'Plattform',
  other: 'Övrigt',
}

const lifecycleLabels: Record<CatalogLifecycle, string> = {
  production: 'Produktion',
  experimental: 'Experiment',
  deprecated: 'Utfasad',
}

const statusLabels: Record<CatalogStatus, string> = {
  Ready: 'Ready',
  Progressing: 'Progressing',
  NotReady: 'Not ready',
  Unknown: 'Okänd',
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}

const allComponents = computed(() => [
  ...(data.value?.services ?? []),
  ...(data.value?.repositories ?? []),
])

const typeOptions = computed(() => [
  { label: 'Alla typer', value: 'all' },
  ...unique(allComponents.value.map(item => item.type)).map(value => ({
    label: typeLabels[value],
    value,
  })),
])

const systemOptions = computed(() => [
  { label: 'Alla system', value: 'all' },
  ...unique(allComponents.value.map(item => item.system)).map(value => ({
    label: value,
    value,
  })),
])

const ownerOptions = computed(() => [
  { label: 'Alla ägare', value: 'all' },
  ...unique(allComponents.value.map(item => item.owner)).map(value => ({
    label: value,
    value,
  })),
])

interface FilterableComponent {
  name: string
  description: string | null
  owner: string
  system: string
  lifecycle: CatalogLifecycle
  type: CatalogComponentType
  tags: string[]
  repo: string | null
}

function matchesFilters(item: FilterableComponent, query: string): boolean {
  if (lifecycle.value !== 'all' && item.lifecycle !== lifecycle.value) return false
  if (componentType.value !== 'all' && item.type !== componentType.value) return false
  if (system.value !== 'all' && item.system !== system.value) return false
  if (owner.value !== 'all' && item.owner !== owner.value) return false
  if (!query) return true

  const haystack = [
    item.name,
    item.description ?? '',
    item.owner,
    item.system,
    item.repo ?? '',
    ...item.tags,
  ].join(' ').toLowerCase()

  return haystack.includes(query)
}

const filteredServices = computed(() => {
  const query = search.value.trim().toLowerCase()
  return (data.value?.services ?? []).filter(service => matchesFilters(service, query))
})

const filteredRepositories = computed(() => {
  const query = search.value.trim().toLowerCase()
  return (data.value?.repositories ?? []).filter(repository => matchesFilters(repository, query))
})

const hasFilters = computed(
  () =>
    search.value !== ''
    || lifecycle.value !== 'all'
    || componentType.value !== 'all'
    || system.value !== 'all'
    || owner.value !== 'all',
)

function resetFilters() {
  search.value = ''
  lifecycle.value = 'all'
  componentType.value = 'all'
  system.value = 'all'
  owner.value = 'all'
}

const summary = computed(() => data.value?.summary)

const stats = computed(() => [
  { label: 'Tjänster', value: summary.value?.services ?? 0, icon: 'i-lucide-blocks' },
  { label: 'Friska', value: summary.value?.healthyServices ?? 0, icon: 'i-lucide-circle-check' },
  { label: 'Degraderade', value: summary.value?.degradedServices ?? 0, icon: 'i-lucide-circle-x' },
  { label: 'Beroenden', value: summary.value?.dependencies ?? 0, icon: 'i-lucide-database' },
  { label: 'Komponenter', value: summary.value?.repositories ?? 0, icon: 'i-lucide-folder-tree' },
])

function lifecycleColor(value: CatalogLifecycle): 'success' | 'info' | 'neutral' {
  if (value === 'production') return 'success'
  if (value === 'experimental') return 'info'
  return 'neutral'
}

function statusColor(value: CatalogStatus): 'success' | 'info' | 'error' | 'neutral' {
  if (value === 'Ready') return 'success'
  if (value === 'Progressing') return 'info'
  if (value === 'NotReady') return 'error'
  return 'neutral'
}

function linkIcon(kind: CatalogLinkKind): string {
  switch (kind) {
    case 'repo':
      return 'i-simple-icons-github'
    case 'url':
      return 'i-lucide-external-link'
    case 'docs':
      return 'i-lucide-book-open'
    case 'runbook':
      return 'i-lucide-clipboard-list'
    case 'homepage':
      return 'i-lucide-globe'
    default:
      return 'i-lucide-external-link'
  }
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
    return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  }

  const minutes = Math.floor((Date.now() - parsed.getTime()) / 60000)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function openIconPicker(target: { id: string; name: string; icon: string }) {
  iconTarget.value = target
}

function closeIconPicker(open: boolean) {
  if (!open && !iconSaving.value) iconTarget.value = null
}

async function saveIcon(icon: string | null) {
  if (!iconTarget.value) return
  const target = iconTarget.value
  iconSaving.value = true

  try {
    await $fetch('/api/catalog/icon', {
      method: 'PUT',
      body: { id: target.id, icon },
    })
    iconTarget.value = null
    await refresh()
    toast.add({
      title: icon ? 'Ikon sparad' : 'Standardikon återställd',
      description: target.name,
    })
  } catch (error: unknown) {
    const err = error as {
      data?: { message?: string; statusMessage?: string }
      message?: string
    }
    toast.add({
      title: 'Kunde inte spara ikonen',
      description: err.data?.message ?? err.data?.statusMessage ?? err.message ?? 'Okänt fel',
      color: 'error',
    })
  } finally {
    iconSaving.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="katalog">
    <template #header>
      <UDashboardNavbar title="Katalog">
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
        <UIcon name="i-lucide-circle-x" class="size-12 text-error" />
        <p class="text-muted">
          Kunde inte läsa tjänstekatalogen
        </p>
        <p class="text-sm text-muted">
          {{ error.message }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-8">
        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            Tjänstekatalog enligt IDP-modellen (Backstage): en post per tjänst med
            <strong class="text-foreground">ägare</strong>,
            <strong class="text-foreground">typ</strong>,
            <strong class="text-foreground">livscykel</strong>,
            <strong class="text-foreground">länkar</strong>,
            <strong class="text-foreground">beroenden</strong> och live-status.
            Allt läses live från Flux, Kubernetes, CloudNativePG och GitHub. Metadata kan
            överstyras på Flux-kustomizationen med annotationer under
            <code class="text-xs">idp.simonbrundin.com/</code> (owner, system, lifecycle,
            type, tier, icon, tags, depends-on, docs, runbook). Ikonen sätts med t.ex.
            <code class="text-xs">idp.simonbrundin.com/icon: rocket</code> (Lucide-namn) eller
            valfritt Iconify-namn som
            <code class="text-xs">material-symbols:rocket</code>. Ikonväljaren söker bland
            alla ikoner i Nuxt Icons (Iconify).
          </p>
        </div>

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

        <div class="flex flex-wrap items-center gap-3">
          <UInput
            v-model="search"
            placeholder="Sök tjänst, ägare, tagg..."
            icon="i-lucide-search"
            class="w-64"
          />
          <USelect v-model="lifecycle" :items="lifecycleOptions" class="w-44" />
          <USelect v-model="componentType" :items="typeOptions" class="w-40" />
          <USelect v-model="system" :items="systemOptions" class="w-40" />
          <USelect v-model="owner" :items="ownerOptions" class="w-44" />
          <UButton
            v-if="hasFilters"
            variant="ghost"
            color="neutral"
            size="sm"
            icon="i-lucide-x"
            @click="resetFilters"
          >
            Rensa filter
          </UButton>
          <div class="flex items-center gap-3 ml-auto">
            <span class="text-sm text-muted">
              {{ filteredServices.length }} av {{ data?.services.length ?? 0 }} tjänster
            </span>
            <UButton to="/katalog/skapa" icon="i-lucide-plus" size="sm">
              Skapa tjänst
            </UButton>
          </div>
        </div>

        <section>
          <div class="mb-3">
            <h2 class="text-lg font-medium">
              Tjänster
            </h2>
            <p class="text-sm text-muted">
              Allt som Flux deployar i klustret - status, ägare, länkar och beroenden.
            </p>
          </div>

          <p v-if="!filteredServices.length" class="text-sm text-muted">
            Inga tjänster matchar filtren.
          </p>

          <div v-else class="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <article
              v-for="service in filteredServices"
              :key="service.id"
              class="rounded-lg border border-default p-4 flex flex-col gap-3"
            >
              <div class="flex items-start justify-between gap-3">
                <div class="flex items-start gap-3 min-w-0">
                  <button
                    type="button"
                    class="group relative flex items-center justify-center size-10 rounded-lg bg-elevated ring ring-inset ring-default shrink-0 cursor-pointer hover:ring-primary/50 transition-shadow"
                    title="Byt ikon"
                    aria-label="Byt ikon"
                    @click="openIconPicker({ id: service.id, name: service.name, icon: service.icon })"
                  >
                    <UIcon :name="service.icon" class="size-5 text-primary" />
                    <UIcon
                      name="i-lucide-pencil"
                      class="absolute -bottom-1 -right-1 size-3.5 rounded-full bg-elevated p-0.5 ring ring-default text-muted opacity-0 group-hover:opacity-100 transition-opacity"
                    />
                  </button>
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <h3 class="font-medium text-highlighted">
                        <NuxtLink
                          :to="catalogComponentPath(service.id)"
                          class="hover:underline"
                          :title="`Öppna tjänstesidan för ${service.name}`"
                        >
                          {{ service.name }}
                        </NuxtLink>
                      </h3>
                      <UBadge
                        :color="lifecycleColor(service.lifecycle)"
                        size="xs"
                        variant="subtle"
                      >
                        {{ lifecycleLabels[service.lifecycle] }}
                      </UBadge>
                      <UBadge color="neutral" size="xs" variant="subtle">
                        {{ typeLabels[service.type] }}
                      </UBadge>
                      <UBadge
                        v-if="service.tier !== null"
                        color="primary"
                        size="xs"
                        variant="subtle"
                      >
                        Tier {{ service.tier }}
                      </UBadge>
                    </div>
                    <p class="text-sm text-muted mt-1">
                      {{ service.description || 'Ingen beskrivning' }}
                    </p>
                  </div>
                </div>
                <UBadge
                  :color="service.healthy ? 'success' : 'error'"
                  variant="subtle"
                  size="sm"
                  class="shrink-0"
                >
                  <UIcon
                    :name="service.healthy ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
                    class="size-3.5"
                  />
                  {{ service.healthy ? 'Frisk' : 'Degraderad' }}
                </UBadge>
              </div>

              <div class="flex flex-wrap items-center gap-2 text-xs">
                <UBadge color="neutral" variant="subtle" size="xs">
                  <UIcon name="i-lucide-user" class="size-3" />
                  {{ service.owner }}
                </UBadge>
                <UBadge color="neutral" variant="subtle" size="xs">
                  <UIcon name="i-lucide-layers" class="size-3" />
                  {{ service.system }}
                </UBadge>
                <UBadge color="neutral" variant="subtle" size="xs">
                  <UIcon name="i-lucide-box" class="size-3" />
                  {{ service.namespace }}
                </UBadge>
                <UBadge
                  :color="statusColor(service.status)"
                  variant="subtle"
                  size="xs"
                >
                  Flux {{ statusLabels[service.status] }}
                </UBadge>
                <UBadge
                  v-if="service.previewEnvironments"
                  color="warning"
                  variant="subtle"
                  size="xs"
                >
                  <UIcon name="i-lucide-flask-conical" class="size-3" />
                  {{ service.previewEnvironments }} preview
                </UBadge>
              </div>

              <div class="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1 text-xs text-muted">
                <span class="flex items-center gap-1.5 min-w-0">
                  <UIcon name="i-lucide-git-branch" class="size-3.5 shrink-0" />
                  <span class="truncate">
                    {{ service.branch || '-' }}@<span class="font-mono">{{ shortSha(service.commit) }}</span>
                  </span>
                </span>
                <span v-if="service.workloads" class="flex items-center gap-1.5">
                  <UIcon name="i-lucide-boxes" class="size-3.5" />
                  {{ service.workloads.readyReplicas }}/{{ service.workloads.desiredReplicas }} redo
                </span>
                <span class="flex items-center gap-1.5">
                  <UIcon name="i-lucide-rotate-ccw" class="size-3.5" />
                  {{ timeLabel(service.lastReconciled) }}
                </span>
                <span v-if="service.language" class="flex items-center gap-1.5">
                  <UIcon name="i-lucide-code" class="size-3.5" />
                  {{ service.language }}
                </span>
                <span v-if="service.repo" class="flex items-center gap-1.5 min-w-0">
                  <UIcon name="i-simple-icons-github" class="size-3.5 shrink-0" />
                  <span class="truncate">{{ service.repo }}</span>
                </span>
              </div>

              <div
                v-if="service.dependencies.length"
                class="flex flex-wrap items-center gap-1.5 text-xs"
              >
                <span class="text-muted">Beroenden:</span>
                <UBadge
                  v-for="dependency in service.dependencies"
                  :key="`${dependency.kind}-${dependency.name}`"
                  :color="dependency.kind === 'database' ? 'info' : 'neutral'"
                  variant="subtle"
                  size="xs"
                >
                  <UIcon
                    :name="dependency.kind === 'database' ? 'i-lucide-database' : 'i-lucide-blocks'"
                    class="size-3"
                  />
                  {{ dependency.name }}<span v-if="dependency.detail" class="text-muted"> · {{ dependency.detail }}</span>
                </UBadge>
              </div>

              <div
                v-if="service.tags.length"
                class="flex flex-wrap items-center gap-1.5 text-xs"
              >
                <UIcon name="i-lucide-tag" class="size-3.5 text-muted" />
                <UBadge
                  v-for="tag in service.tags"
                  :key="tag"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                >
                  {{ tag }}
                </UBadge>
              </div>

              <div
                class="flex flex-wrap items-center gap-2 pt-3 border-t border-default mt-auto"
              >
                <UButton
                  :to="catalogComponentPath(service.id)"
                  size="xs"
                  variant="subtle"
                  color="primary"
                  icon="i-lucide-arrow-right"
                >
                  Tjänstesida
                </UButton>
                <UButton
                  v-for="link in service.links"
                  :key="link.url"
                  :to="link.url"
                  target="_blank"
                  size="xs"
                  variant="subtle"
                  color="neutral"
                  :icon="linkIcon(link.kind)"
                >
                  {{ link.label }}
                </UButton>
              </div>
            </article>
          </div>
        </section>

        <section v-if="data?.repositories.length">
          <div class="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div>
              <h2 class="text-lg font-medium">
                Komponenter utanför driften
              </h2>
              <p class="text-sm text-muted">
                GitHub-repon som inte deployas av Flux - bibliotek, verktyg och experiment
                ({{ filteredRepositories.length }} av {{ data.repositories.length }}).
              </p>
            </div>
            <UButton
              variant="outline"
              color="neutral"
              size="sm"
              :icon="showRepositories ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
              @click="showRepositories = !showRepositories"
            >
              {{ showRepositories ? 'Dölj' : 'Visa' }}
            </UButton>
          </div>

          <div v-if="showRepositories" class="space-y-2">
            <div
              v-for="repository in filteredRepositories"
              :key="repository.id"
              class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-default"
            >
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    class="group flex items-center justify-center size-6 rounded-md bg-elevated ring ring-inset ring-default shrink-0 cursor-pointer hover:ring-primary/50"
                    title="Byt ikon"
                    aria-label="Byt ikon"
                    @click="openIconPicker({ id: repository.id, name: repository.name, icon: repository.icon })"
                  >
                    <UIcon :name="repository.icon" class="size-4 text-muted group-hover:text-primary" />
                  </button>
                  <a
                    :href="repository.repoUrl"
                    target="_blank"
                    rel="noopener"
                    class="font-medium text-highlighted hover:underline"
                  >
                    {{ repository.name }}
                  </a>
                  <UBadge
                    :color="lifecycleColor(repository.lifecycle)"
                    size="xs"
                    variant="subtle"
                  >
                    {{ lifecycleLabels[repository.lifecycle] }}
                  </UBadge>
                  <UBadge
                    v-if="repository.archived"
                    color="neutral"
                    size="xs"
                    variant="subtle"
                  >
                    Arkiverad
                  </UBadge>
                  <UBadge
                    v-if="repository.private"
                    color="neutral"
                    size="xs"
                    variant="subtle"
                  >
                    Private
                  </UBadge>
                  <UBadge
                    v-if="repository.language"
                    color="neutral"
                    size="xs"
                    variant="subtle"
                  >
                    {{ repository.language }}
                  </UBadge>
                </div>
                <p class="text-sm text-muted mt-1">
                  {{ repository.description || 'Ingen beskrivning' }}
                </p>
                <div
                  v-if="repository.tags.length"
                  class="flex flex-wrap items-center gap-1.5 mt-2 text-xs"
                >
                  <UIcon name="i-lucide-tag" class="size-3.5 text-muted" />
                  <UBadge
                    v-for="tag in repository.tags"
                    :key="tag"
                    color="neutral"
                    variant="subtle"
                    size="xs"
                  >
                    {{ tag }}
                  </UBadge>
                </div>
              </div>
              <div class="flex items-center gap-2 text-xs text-muted">
                <span>{{ repository.owner }}</span>
                <span>·</span>
                <span>{{ timeLabel(repository.pushedAt) }}</span>
                <UButton
                  :to="catalogComponentPath(repository.id)"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-arrow-right"
                  :aria-label="`Öppna komponentsidan för ${repository.name}`"
                />
                <UButton
                  v-for="link in repository.links"
                  :key="link.url"
                  :to="link.url"
                  target="_blank"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :icon="linkIcon(link.kind)"
                  :aria-label="link.label"
                />
              </div>
            </div>
          </div>
        </section>

        <CatalogIconPicker
          :open="iconTarget !== null"
          :component-name="iconTarget?.name ?? ''"
          :current-icon="iconTarget?.icon ?? ''"
          :saving="iconSaving"
          @update:open="closeIconPicker"
          @select="saveIcon"
          @reset="saveIcon(null)"
        />
      </div>
    </template>
  </UDashboardPanel>
</template>
