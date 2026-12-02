<script setup lang="ts">
import type { TalosUpgradeOverview } from '#shared/types/talosUpgrade'
import { runProgress } from '#shared/utils/talosUpgradeRun'

type VersionItem = { label: string, value: string }

const { data, refresh, pending } = await useAsyncData<TalosUpgradeOverview>(
  'talos-upgrade-overview',
  () => $fetch('/api/talos/upgrade-overview'),
  {
    server: false,
    default: () => ({
      serverTime: new Date().toISOString(),
      run: null,
      nodes: [],
      talos: { current: 'unknown', latest: 'unknown', available: [] },
      kubernetes: { current: 'unknown', latest: 'unknown', available: [] },
    }),
  },
)

/* ------------------------------------------------------------------ */
/* Polling: tätt medan en körning pågår, glest annars.                */
/* ------------------------------------------------------------------ */

const REFRESH_RUNNING_MS = 4000
const REFRESH_IDLE_MS = 20000

let timer: ReturnType<typeof setInterval> | null = null

function scheduleRefresh(): void {
  if (timer) {
    clearInterval(timer)
  }
  const interval = data.value?.run?.status === 'running' ? REFRESH_RUNNING_MS : REFRESH_IDLE_MS
  timer = setInterval(() => void refresh(), interval)
}

onMounted(scheduleRefresh)
onUnmounted(() => {
  if (timer) {
    clearInterval(timer)
  }
})
watch(() => data.value?.run?.status, scheduleRefresh)

/* ------------------------------------------------------------------ */
/* Val av versioner                                                    */
/* ------------------------------------------------------------------ */

const selectedTalosVersion = ref('')
const selectedK8sVersion = ref('')
const showConfirmTalos = ref(false)
const showConfirmK8s = ref(false)
const busy = ref(false)
const actionMessage = ref('')
const actionError = ref('')

function versionItems(available: string[], current?: string, latest?: string): VersionItem[] {
  return available.map((version) => {
    const marks: string[] = []
    if (version === latest) marks.push('senaste')
    if (version === current) marks.push('körande')
    return {
      label: `v${version}${marks.length > 0 ? ` (${marks.join(', ')})` : ''}`,
      value: version,
    }
  })
}

const talosVersions = computed(() =>
  versionItems(data.value?.talos.available ?? [], data.value?.talos.current, data.value?.talos.latest),
)
const k8sVersions = computed(() =>
  versionItems(data.value?.kubernetes.available ?? [], data.value?.kubernetes.current, data.value?.kubernetes.latest),
)

watch(
  () => data.value?.talos.latest,
  (latest) => {
    if (!selectedTalosVersion.value && latest && latest !== 'unknown') {
      selectedTalosVersion.value = latest
    }
  },
  { immediate: true },
)
watch(
  () => data.value?.kubernetes.latest,
  (latest) => {
    if (!selectedK8sVersion.value && latest && latest !== 'unknown') {
      selectedK8sVersion.value = latest
    }
  },
  { immediate: true },
)

/* ------------------------------------------------------------------ */
/* Härledda värden                                                     */
/* ------------------------------------------------------------------ */

const run = computed(() => data.value?.run ?? null)
const isRunning = computed(() => run.value?.status === 'running')
const targetVersion = computed(() => (run.value?.status === 'running' ? run.value.targetVersion : selectedTalosVersion.value))
const progress = computed(() => (run.value ? runProgress(run.value) : null))
const nodes = computed(() => data.value?.nodes ?? [])
const onlineNodes = computed(() => nodes.value.filter(node => node.online).length)
const nodesBehind = computed(() => nodes.value.filter(node => node.talosVersion !== data.value?.talos.latest).length)

const talosUpgradeAvailable = computed(() => {
  const latest = data.value?.talos.latest
  return Boolean(latest) && latest !== 'unknown' && nodesBehind.value > 0
})

/* ------------------------------------------------------------------ */
/* API-anrop                                                           */
/* ------------------------------------------------------------------ */

function errorMessage(error: unknown): string {
  const err = error as { data?: { message?: string }, message?: string }
  return err.data?.message || err.message || 'Okänt fel'
}

async function post(body: Record<string, unknown>): Promise<{ message?: string }> {
  busy.value = true
  actionError.value = ''
  actionMessage.value = ''

  try {
    const response = await $fetch<{ message?: string }>('/api/talos/upgrade', {
      method: 'POST',
      body,
    })
    actionMessage.value = response.message || 'Klart'
    return response
  } catch (error: unknown) {
    actionError.value = errorMessage(error)
    return {}
  } finally {
    busy.value = false
    showConfirmTalos.value = false
    showConfirmK8s.value = false
    await refresh()
    scheduleRefresh()
  }
}

async function startTalosUpgrade(): Promise<void> {
  await post({ action: 'upgrade-talos', version: selectedTalosVersion.value })
}

async function resumeUpgrade(): Promise<void> {
  await post({ action: 'resume-talos' })
}

async function cancelUpgrade(): Promise<void> {
  await post({ action: 'cancel-talos' })
}

async function rollbackNode(nodeId: string): Promise<void> {
  if (!confirm(`Rulla tillbaka ${nodeId} till föregående installation? Noden startar om.`)) {
    return
  }
  await post({ action: 'rollback-talos', node: nodeId })
}

async function startKubernetesUpgrade(): Promise<void> {
  await post({ action: 'upgrade-kubernetes', version: selectedK8sVersion.value })
}

async function refreshData(): Promise<void> {
  await refresh()
  scheduleRefresh()
}
</script>

<template>
  <ClientOnly>
    <UDashboardPanel id="talos-upgrade">
      <template #header>
        <UDashboardNavbar title="Uppgradera klustret">
          <template #leading>
            <UButton
              variant="ghost"
              size="sm"
              icon="i-lucide-arrow-left"
              to="/talos/cluster"
            />
          </template>
          <template #trailing>
            <div class="flex items-center gap-2">
              <span class="text-xs text-muted hidden sm:inline">
                uppdaterad {{ new Date(data?.serverTime || Date.now()).toLocaleTimeString('sv-SE') }}
              </span>
              <UButton
                variant="ghost"
                size="sm"
                square
                :loading="pending"
                @click="refreshData"
              >
                <UIcon name="i-lucide-refresh-cw" class="size-4" />
              </UButton>
            </div>
          </template>
        </UDashboardNavbar>
      </template>

      <template #body>
        <div class="p-6 space-y-6">
          <!-- Översikt -->
          <div class="flex flex-wrap items-center gap-4">
            <div class="p-3 rounded-lg bg-primary/10">
              <UIcon name="i-lucide-upload" class="size-8 text-primary" />
            </div>
            <div class="flex-1">
              <h1 class="text-2xl font-bold">Uppgradera klustret</h1>
              <p class="text-muted">
                Noderna uppgraderas en i taget, med nodens egen installationsimage.
                Förloppet ligger kvar även om sidan laddas om.
              </p>
            </div>
          </div>

          <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
            <UCard>
              <div class="text-center">
                <div class="text-2xl font-bold font-mono">{{ data?.talos.current === 'unknown' ? '—' : `v${data?.talos.current}` }}</div>
                <div class="text-xs text-muted">Talos (kluster)</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-2xl font-bold font-mono text-primary">{{ data?.talos.latest === 'unknown' ? '—' : `v${data?.talos.latest}` }}</div>
                <div class="text-xs text-muted">Talos (senaste)</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-2xl font-bold">
                  {{ onlineNodes }}<span class="text-muted text-base">/{{ nodes.length }}</span>
                </div>
                <div class="text-xs text-muted">Noder online</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-2xl font-bold" :class="nodesBehind > 0 ? 'text-warning' : 'text-success'">
                  {{ nodesBehind }}
                </div>
                <div class="text-xs text-muted">Noder före senaste</div>
              </div>
            </UCard>
          </div>

          <!-- Meddelanden -->
          <UAlert
            v-if="actionError"
            color="error"
            variant="subtle"
            icon="i-lucide-alert-octagon"
            title="Åtgärden misslyckades"
            :description="actionError"
          />
          <UAlert
            v-else-if="actionMessage"
            color="primary"
            variant="subtle"
            icon="i-lucide-info"
            :description="actionMessage"
          />

          <!-- Körningens läge -->
          <TalosUpgradeRunStatus
            :run="run"
            :busy="busy"
            @cancel="cancelUpgrade"
            @resume="resumeUpgrade"
            @rollback="rollbackNode"
          />

          <!-- Talos-uppgradering -->
          <UCard>
            <template #header>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <UIcon name="i-lucide-server" class="size-5 text-primary" />
                  <span class="font-semibold">Talos</span>
                </div>
                <UBadge v-if="talosUpgradeAvailable" color="warning" variant="subtle">
                  {{ nodesBehind }} noder före v{{ data?.talos.latest }}
                </UBadge>
                <UBadge v-else color="success" variant="subtle">
                  Alla på senaste version
                </UBadge>
              </div>
            </template>

            <div class="space-y-4">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="p-4 rounded-lg bg-naturals-n2">
                  <div class="text-sm text-muted">Klustrets version</div>
                  <div class="text-xl font-bold font-mono">
                    {{ data?.talos.current === 'unknown' ? 'okänd' : `v${data?.talos.current}` }}
                  </div>
                </div>
                <div class="p-4 rounded-lg bg-naturals-n2">
                  <div class="text-sm text-muted">Senaste stabila</div>
                  <div class="text-xl font-bold font-mono text-success">
                    {{ data?.talos.latest === 'unknown' ? 'okänd' : `v${data?.talos.latest}` }}
                  </div>
                </div>
              </div>

              <div v-if="isRunning" class="p-4 rounded-lg bg-warning/10 border border-warning/20 text-sm">
                <div class="flex items-center gap-2 font-medium">
                  <UIcon name="i-lucide-loader" class="size-4 animate-spin text-warning" />
                  Uppgradering pågår
                </div>
                <p class="text-muted mt-1">
                  {{ progress?.done ?? 0 }} av {{ progress?.total ?? 0 }} noder klara.
                  En ny uppgradering kan startas när körningen är klar eller avbruten.
                </p>
              </div>

              <div v-else class="space-y-3">
                <UFormField label="Målversion">
                  <USelect
                    v-model="selectedTalosVersion"
                    :items="talosVersions"
                    class="w-full"
                  />
                </UFormField>

                <div v-if="!showConfirmTalos" class="flex flex-wrap items-center gap-2">
                  <UButton
                    :disabled="!selectedTalosVersion || selectedTalosVersion === 'unknown'"
                    :loading="busy"
                    @click="showConfirmTalos = true"
                  >
                    <UIcon name="i-lucide-arrow-up-circle" class="size-4 mr-2" />
                    {{ selectedTalosVersion && selectedTalosVersion !== 'unknown' ? `Uppgradera till v${selectedTalosVersion}` : 'Välj version' }}
                  </UButton>
                  <span class="text-xs text-muted">
                    Noder som redan kör målversionen hoppas över
                  </span>
                </div>

                <div v-else class="p-4 rounded-lg bg-warning/10 border border-warning/20 space-y-3">
                  <div class="flex items-start gap-3">
                    <UIcon name="i-lucide-alert-triangle" class="size-5 text-warning shrink-0 mt-0.5" />
                    <div class="text-sm">
                      <p class="font-medium">Uppgradera klustret till v{{ selectedTalosVersion }}?</p>
                      <ul class="mt-2 space-y-1 text-muted list-disc list-inside">
                        <li>Control planes uppgraderas först, en i taget, så att etcd behåller quorum.</li>
                        <li>Varje nod verifieras på målversionen och som Ready innan nästa påbörjas.</li>
                        <li>Nodens egen installationsimage (schema ur maskinconfigen) används.</li>
                        <li>Förloppet sparas och kan återupptas om något går fel.</li>
                      </ul>
                    </div>
                  </div>
                  <div class="flex gap-2">
                    <UButton color="error" :loading="busy" @click="startTalosUpgrade">
                      Starta uppgradering
                    </UButton>
                    <UButton color="neutral" variant="outline" @click="showConfirmTalos = false">
                      Avbryt
                    </UButton>
                  </div>
                </div>
              </div>
            </div>
          </UCard>

          <!-- Noder -->
          <TalosUpgradeNodeTable :nodes="nodes" :target-version="targetVersion" />

          <!-- Logg -->
          <TalosUpgradeLog :log="run?.log ?? []" />

          <!-- Kubernetes -->
          <UCard>
            <template #header>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <UIcon name="i-lucide-box" class="size-5 text-secondary" />
                  <span class="font-semibold">Kubernetes</span>
                </div>
                <UBadge
                  :color="data?.kubernetes.current === data?.kubernetes.latest ? 'success' : 'warning'"
                  variant="subtle"
                >
                  {{ data?.kubernetes.current === data?.kubernetes.latest ? 'Uppdaterad' : 'Uppgradering tillgänglig' }}
                </UBadge>
              </div>
            </template>

            <div class="space-y-4">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="p-4 rounded-lg bg-naturals-n2">
                  <div class="text-sm text-muted">Körande version</div>
                  <div class="text-xl font-bold font-mono">
                    {{ data?.kubernetes.current === 'unknown' ? 'okänd' : `v${data?.kubernetes.current}` }}
                  </div>
                </div>
                <div class="p-4 rounded-lg bg-naturals-n2">
                  <div class="text-sm text-muted">Senaste stabila</div>
                  <div class="text-xl font-bold font-mono text-success">
                    {{ data?.kubernetes.latest === 'unknown' ? 'okänd' : `v${data?.kubernetes.latest}` }}
                  </div>
                </div>
              </div>

              <div v-if="isRunning" class="text-sm text-muted">
                Vänta tills den pågående körningen är klar.
              </div>

              <div v-else class="space-y-3">
                <UFormField label="Målversion">
                  <USelect
                    v-model="selectedK8sVersion"
                    :items="k8sVersions"
                    class="w-full"
                  />
                </UFormField>

                <div v-if="!showConfirmK8s" class="flex flex-wrap items-center gap-2">
                  <UButton
                    :disabled="!selectedK8sVersion"
                    :loading="busy"
                    @click="showConfirmK8s = true"
                  >
                    <UIcon name="i-lucide-arrow-up-circle" class="size-4 mr-2" />
                    Uppgradera Kubernetes
                  </UButton>
                  <span class="text-xs text-muted">
                    Minor-versioner kan inte hoppas över
                  </span>
                </div>

                <div v-else class="p-4 rounded-lg bg-warning/10 border border-warning/20 space-y-3">
                  <div class="flex items-start gap-3">
                    <UIcon name="i-lucide-alert-triangle" class="size-5 text-warning shrink-0 mt-0.5" />
                    <div class="text-sm">
                      <p class="font-medium">Uppgradera Kubernetes till v{{ selectedK8sVersion }}?</p>
                      <p class="text-muted mt-1">
                        Control plane-komponenterna uppgraderas först, sedan kubelet på alla noder.
                        Kommandot körs i bakgrunden och loggen uppdateras löpande.
                      </p>
                    </div>
                  </div>
                  <div class="flex gap-2">
                    <UButton color="error" :loading="busy" @click="startKubernetesUpgrade">
                      Starta uppgradering
                    </UButton>
                    <UButton color="neutral" variant="outline" @click="showConfirmK8s = false">
                      Avbryt
                    </UButton>
                  </div>
                </div>
              </div>
            </div>
          </UCard>

          <!-- Så funkar det -->
          <UCard class="border-primary/20 bg-primary/5">
            <template #header>
              <div class="flex items-center gap-2 text-primary">
                <UIcon name="i-lucide-shield-check" class="size-4" />
                <span class="font-medium">Så skyddas uppgraderingen</span>
              </div>
            </template>
            <ul class="space-y-2 text-sm text-muted">
              <li class="flex items-start gap-2">
                <UIcon name="i-lucide-check" class="size-4 text-success shrink-0 mt-0.5" />
                Aldrig två control planes samtidigt - etcd måste behålla quorum.
              </li>
              <li class="flex items-start gap-2">
                <UIcon name="i-lucide-check" class="size-4 text-success shrink-0 mt-0.5" />
                Före varje control plane kontrolleras att en majoritet av etcd-medlemmarna är friska.
              </li>
              <li class="flex items-start gap-2">
                <UIcon name="i-lucide-check" class="size-4 text-success shrink-0 mt-0.5" />
                Noden måste svara på målversionen <span class="text-muted">och</span> bli Ready i Kubernetes innan nästa nod påbörjas.
              </li>
              <li class="flex items-start gap-2">
                <UIcon name="i-lucide-check" class="size-4 text-success shrink-0 mt-0.5" />
                Ett fel stoppar körningen - återstående noder lämnas orörda och kan startas separat.
              </li>
              <li class="flex items-start gap-2">
                <UIcon name="i-lucide-check" class="size-4 text-success shrink-0 mt-0.5" />
                Körningen sparas i databasen: en omladdad sida, eller en omstartad dashboard, tappar inte läget.
              </li>
            </ul>
          </UCard>
        </div>
      </template>
    </UDashboardPanel>

    <template #fallback>
      <div class="flex items-center justify-center h-screen">
        <UIcon name="i-lucide-loader" class="size-8 animate-spin text-primary" />
      </div>
    </template>
  </ClientOnly>
</template>
