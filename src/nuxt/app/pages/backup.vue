<script setup lang="ts">
import type { BackupHealth, BackupsResponse } from '#shared/types/backups'

useHead({
  title: 'Backup | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Backupstatus för Longhorn mot B2 och CloudNativePG: senaste backup, orphan-backuper, scheman och klusterhälsa.',
    },
  ],
})

const { data, error, status, refresh } = await useFetch<BackupsResponse>('/api/backups', {
  lazy: true,
})

const search = ref('')
const onlyProblems = ref(false)

const longhorn = computed(() => data.value?.longhorn)
const cnpg = computed(() => data.value?.cnpg)
const errors = computed(() => data.value?.errors ?? [])

const HEALTH_PRIORITY: Record<BackupHealth, number> = {
  error: 0,
  missing: 1,
  stale: 2,
  orphan: 3,
  ok: 4,
}

function healthColor(value: BackupHealth) {
  if (value === 'error' || value === 'missing') return 'error'
  if (value === 'stale') return 'warning'
  if (value === 'orphan') return 'neutral'
  return 'success'
}

function healthLabel(value: BackupHealth) {
  if (value === 'error') return 'Fel'
  if (value === 'missing') return 'Saknar backup'
  if (value === 'stale') return 'Gammal'
  if (value === 'orphan') return 'Orphan'
  return 'OK'
}
function formatBytes(bytes: number) {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  const rounded = value >= 100 ? value.toFixed(0) : value.toFixed(1).replace('.', ',')
  return `${rounded} ${units[index]}`
}

const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})

function relativeTime(date?: string | null): string {
  if (!date) return '-'
  const parsed = new Date(date)
  if (Number.isNaN(parsed.getTime())) return '-'
  if (!mounted.value) {
    return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  }
  const minutes = Math.max(0, Math.floor((Date.now() - parsed.getTime()) / 60000))
  if (minutes < 60) return `${minutes} min sedan`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} tim sedan`
  const days = Math.floor(hours / 24)
  return `${days} dagar sedan`
}
const currentVolumes = computed(() => {
  const query = search.value.trim().toLowerCase()
  return (longhorn.value?.volumes ?? [])
    .filter(volume => !volume.orphan)
    .filter(volume => {
      if (onlyProblems.value && volume.status === 'ok') return false
      if (!query) return true
      return [volume.volumeName, volume.namespace ?? '', volume.pvc ?? '', volume.workload ?? '']
        .join(' ')
        .toLowerCase()
        .includes(query)
    })
    .sort((a, b) => (HEALTH_PRIORITY[a.status] - HEALTH_PRIORITY[b.status])
      || (a.namespace ?? '').localeCompare(b.namespace ?? '')
      || (a.pvc ?? a.volumeName).localeCompare(b.pvc ?? b.volumeName))
})

const orphanVolumes = computed(() => {
  const query = search.value.trim().toLowerCase()
  return (longhorn.value?.volumes ?? [])
    .filter(volume => volume.orphan)
    .filter(volume => {
      if (!query) return true
      return [volume.volumeName, volume.namespace ?? '', volume.pvc ?? '']
        .join(' ')
        .toLowerCase()
        .includes(query)
    })
    .sort((a, b) => (a.namespace ?? '').localeCompare(b.namespace ?? '')
      || (a.pvc ?? a.volumeName).localeCompare(b.pvc ?? b.volumeName))
})

const problemVolumeCount = computed(() => (longhorn.value?.volumes ?? [])
  .filter(volume => !volume.orphan && (volume.status === 'missing' || volume.status === 'stale'))
  .length)
const stats = computed(() => {
  const lh = longhorn.value
  const c = cnpg.value
  const problems = c ? c.summary.stale + c.summary.missing + c.summary.error : 0
  return [
    { label: 'Longhorn-backuper', value: lh?.summary.backups ?? 0, icon: 'i-lucide-archive' },
    { label: 'Lagrad data', value: formatBytes(lh?.summary.storedBytes ?? 0), icon: 'i-lucide-hard-drive' },
    { label: 'Orphan-data', value: formatBytes(lh?.summary.orphanStoredBytes ?? 0), icon: 'i-lucide-trash-2' },
    { label: 'Volymproblem', value: problemVolumeCount.value, icon: 'i-lucide-triangle-alert' },
    { label: 'CNPG-kluster', value: c ? `${c.summary.ok}/${c.summary.clusters}` : '0/0', icon: 'i-lucide-database' },
    { label: 'CNPG-problem', value: problems, icon: 'i-lucide-circle-alert' },
  ]
})
</script>

<template>
  <UDashboardPanel id="backup">
    <template #header>
      <UDashboardNavbar title="Backup">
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
      <div v-if="error && !data" class="flex flex-col items-center justify-center py-12 gap-4">
        <UIcon name="i-lucide-circle-x" class="size-12 text-error" />
        <p class="font-medium">
          Kunde inte läsa backupstatus
        </p>
        <p class="text-sm text-muted">
          {{ error.message }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-8">
        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            Backupstatus för Longhorn (B2) och CloudNativePG. Longhorn visar senaste
            backup per volym (larmtröskel 26 h), orphan-backuper som inte längre har
            en volym i klustret, samt scheman och backup-target.
          </p>
        </div>

        <UAlert
          v-if="errors.length"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="Vissa backupkällor kunde inte läsas"
          :description="errors.join(' · ')"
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
            Longhorn till B2
          </h2>
          <p class="text-sm text-muted mb-3">
            Backup-target, scheman och senaste backup per volym.
          </p>

          <div v-if="longhorn?.target" class="rounded-lg border border-default p-4 mb-4">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <UIcon name="i-lucide-cloud-upload" class="size-4 text-primary" />
                  <span class="font-medium text-highlighted">
                    {{ longhorn.target.name }}
                  </span>
                  <UBadge
                    :color="longhorn.target.available ? 'success' : 'error'"
                    variant="subtle"
                    size="xs"
                  >
                    {{ longhorn.target.available ? 'Tillgänglig' : 'Otillgänglig' }}
                  </UBadge>
                </div>
                <p class="text-sm text-muted mt-1 font-mono break-all">
                  {{ longhorn.target.url || 'Ingen backup-URL' }}
                </p>
                <p class="text-xs text-muted mt-1">
                  Senast synkad {{ relativeTime(longhorn.target.lastSyncedAt) }}
                </p>
              </div>
            </div>
          </div>
          <p v-else class="p-4 rounded-lg border border-default text-sm text-muted mb-4">
            Ingen backup-target hittades i klustret.
          </p>
          <div
            v-if="longhorn?.recurringJobs.length"
            class="flex flex-wrap gap-2 mb-4"
          >
            <div
              v-for="job in longhorn.recurringJobs"
              :key="job.name"
              class="rounded-lg border border-default px-3 py-2 text-xs"
            >
              <span class="font-medium text-highlighted">{{ job.name }}</span>
              <span class="text-muted">
                · {{ job.task }} · {{ job.cron }} · retain {{ job.retain }}
              </span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-3 mb-3">
            <UInput
              v-model="search"
              placeholder="Sök volym, namespace, PVC..."
              icon="i-lucide-search"
              class="w-64"
            />
            <UButton
              :variant="onlyProblems ? 'solid' : 'outline'"
              :color="onlyProblems ? 'primary' : 'neutral'"
              size="sm"
              icon="i-lucide-triangle-alert"
              @click="onlyProblems = !onlyProblems"
            >
              Bara problem ({{ problemVolumeCount }})
            </UButton>
            <span class="text-sm text-muted ml-auto">
              {{ currentVolumes.length }} volymer
            </span>
          </div>
          <p v-if="!currentVolumes.length" class="text-sm text-muted">
            Inga volymer matchar filtren.
          </p>
          <div v-else class="overflow-x-auto rounded-lg border border-default">
            <table class="w-full text-sm">
              <thead class="bg-elevated/50 text-xs uppercase text-muted">
                <tr>
                  <th class="text-left font-medium px-4 py-3">Volym</th>
                  <th class="text-left font-medium px-4 py-3">Status</th>
                  <th class="text-left font-medium px-4 py-3">Senaste backup</th>
                  <th class="text-right font-medium px-4 py-3">Antal</th>
                  <th class="text-right font-medium px-4 py-3">Lagrad data</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="volume in currentVolumes"
                  :key="volume.volumeName"
                  class="hover:bg-elevated/30"
                >
                  <td class="px-4 py-2.5">
                    <p class="font-medium text-highlighted">
                      {{ volume.pvc || volume.volumeName }}
                    </p>
                    <p class="text-xs text-muted">
                      {{ volume.namespace || '-' }}
                      <template v-if="volume.workload">
                        · {{ volume.workload }}
                      </template>
                    </p>
                    <p class="text-xs font-mono text-muted truncate max-w-56">
                      {{ volume.volumeName }}
                    </p>
                  </td>
                  <td class="px-4 py-2.5">
                    <UBadge
                      :color="healthColor(volume.status)"
                      variant="subtle"
                      size="xs"
                    >
                      {{ healthLabel(volume.status) }}
                    </UBadge>
                  </td>
                  <td class="px-4 py-2.5 text-xs">
                    <p class="text-highlighted">
                      {{ relativeTime(volume.lastBackupAt) }}
                    </p>
                    <p
                      v-if="volume.lastBackupName"
                      class="text-muted font-mono truncate max-w-36"
                    >
                      {{ volume.lastBackupName }}
                    </p>
                  </td>
                  <td class="px-4 py-2.5 text-right tabular-nums">
                    {{ volume.backupCount }}
                  </td>
                  <td class="px-4 py-2.5 text-right text-xs tabular-nums">
                    <p>{{ formatBytes(volume.dataStoredBytes) }}</p>
                    <p v-if="volume.sizeBytes" class="text-muted">
                      av {{ formatBytes(volume.sizeBytes) }}
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="orphanVolumes.length" class="mt-6">
            <div class="mb-2">
              <h3 class="font-medium">
                Orphan-backuper ({{ orphanVolumes.length }})
              </h3>
              <p class="text-xs text-muted">
                Backupvolymer i B2 som inte matchar någon nuvarande Longhorn-volym.
                De kan rensas för att spara lagring –
                {{ formatBytes(longhorn?.summary.orphanStoredBytes ?? 0) }} lagrad data.
              </p>
            </div>
            <div class="overflow-x-auto rounded-lg border border-default">
              <table class="w-full text-sm">
                <thead class="bg-elevated/50 text-xs uppercase text-muted">
                  <tr>
                    <th class="text-left font-medium px-4 py-2">Volym</th>
                    <th class="text-left font-medium px-4 py-2">Senaste backup</th>
                    <th class="text-right font-medium px-4 py-2">Backuper</th>
                    <th class="text-right font-medium px-4 py-2">Lagrad data</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr v-for="volume in orphanVolumes" :key="volume.volumeName">
                    <td class="px-4 py-2">
                      <p class="text-highlighted">
                        {{ volume.pvc || volume.volumeName }}
                      </p>
                      <p class="text-xs text-muted">
                        {{ volume.namespace || '-' }}
                      </p>
                      <p class="text-xs font-mono text-muted">
                        {{ volume.volumeName }}
                      </p>
                    </td>
                    <td class="px-4 py-2 text-xs">
                      {{ relativeTime(volume.lastBackupAt) }}
                    </td>
                    <td class="px-4 py-2 text-right tabular-nums">
                      {{ volume.backupCount }}
                    </td>
                    <td class="px-4 py-2 text-right tabular-nums">
                      {{ formatBytes(volume.dataStoredBytes) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          <div v-if="longhorn?.failedBackups.length" class="mt-4">
            <h3 class="font-medium mb-2">
              Misslyckade Longhorn-backuper ({{ longhorn.failedBackups.length }})
            </h3>
            <div class="space-y-2">
              <div
                v-for="backup in longhorn.failedBackups"
                :key="backup.name"
                class="rounded-lg border border-error/40 bg-error/5 p-3 text-xs"
              >
                <span class="font-medium text-highlighted">{{ backup.name }}</span>
                <span class="text-muted">
                  · {{ backup.volumeName || 'okänd volym' }} · {{ backup.state }}
                </span>
                <p v-if="backup.messages.length" class="text-error mt-1">
                  {{ backup.messages.join(' · ') }}
                </p>
              </div>
            </div>
          </div>
        </section>
        <section>
          <h2 class="text-lg font-medium mb-1">
            CloudNativePG
          </h2>
          <p class="text-sm text-muted mb-3">
            Senaste lyckade backup per kluster, schema och eventuella fel.
          </p>
          <p v-if="!cnpg?.clusters.length" class="text-sm text-muted">
            Inga CNPG-kluster hittades.
          </p>
          <div v-else class="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div
              v-for="cluster in cnpg?.clusters ?? []"
              :key="`${cluster.namespace}/${cluster.cluster}`"
              class="rounded-lg border border-default p-4 flex flex-col gap-2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2 min-w-0">
                  <UIcon name="i-lucide-database" class="size-4 text-primary shrink-0" />
                  <span class="font-medium text-highlighted truncate">
                    {{ cluster.namespace }}/{{ cluster.cluster }}
                  </span>
                </div>
                <UBadge
                  :color="healthColor(cluster.status)"
                  variant="subtle"
                  size="xs"
                >
                  {{ healthLabel(cluster.status) }}
                </UBadge>
              </div>
              <div class="text-xs text-muted space-y-1">
                <p>
                  Schema:
                  <span class="font-mono text-highlighted">{{ cluster.schedule || '-' }}</span>
                  <template v-if="cluster.method"> · {{ cluster.method }}</template>
                </p>
                <p>
                  Senaste lyckade:
                  <span class="text-highlighted">{{ relativeTime(cluster.latestSuccessfulAt) }}</span>
                </p>
                <p v-if="cluster.nextScheduleAt">
                  Nästa: {{ relativeTime(cluster.nextScheduleAt) }}
                  <span>({{ cluster.nextScheduleAt }})</span>
                </p>
                <p v-if="cluster.failedCount">
                  Misslyckade: {{ cluster.failedCount }}
                  <template v-if="cluster.latestFailedAt">
                    · senast {{ relativeTime(cluster.latestFailedAt) }}
                  </template>
                </p>
                <p v-if="cluster.latestError" class="text-error break-words">
                  {{ cluster.latestError }}
                </p>
                <p>
                  Backuper: {{ cluster.backupCount }}
                  <template v-if="cluster.instances !== null">
                    · instanser {{ cluster.readyInstances ?? 0 }}/{{ cluster.instances }}
                  </template>
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
