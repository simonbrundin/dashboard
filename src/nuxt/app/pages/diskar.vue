<script setup lang="ts">
import type {
  DisksNode,
  DisksResponse,
  PhysicalDisk,
} from '#shared/types/disks'

const { data, pending, refresh, error } = await useAsyncData<DisksResponse>(
  'disks',
  () => $fetch('/api/disks'),
  {
    server: false,
    default: () => ({
      nodes: [],
      summary: {
        nodes: 0,
        physicalDisks: 0,
        longhornDisks: 0,
        candidates: 0,
        capacityBytes: 0,
        availableBytes: 0,
        scheduledBytes: 0,
        replicaTotal: 0,
      },
      generatedAt: new Date().toISOString(),
      warnings: [],
    }),
  },
)

const isRefreshing = ref(false)
const refreshInterval = ref<ReturnType<typeof setInterval> | null>(null)

async function refreshDisks() {
  isRefreshing.value = true
  try {
    await refresh()
  } catch (err) {
    console.error('Failed to refresh disks:', err)
  } finally {
    isRefreshing.value = false
  }
}

onMounted(() => {
  refreshInterval.value = setInterval(refreshDisks, 30000)
})

onUnmounted(() => {
  if (refreshInterval.value) {
    clearInterval(refreshInterval.value)
  }
})

function formatBytes(bytes: number): string {
  if (!bytes) return '0 GB'
  const gb = bytes / 1024 ** 3
  if (gb >= 1000) return `${(gb / 1000).toFixed(1)} TB`
  return `${gb.toFixed(gb < 10 ? 1 : 0)} GB`
}

/** Diskar där Longhorn-postens sökväg inte finns - väntar på montering. */
function missingPath(node: DisksNode): boolean {
  return node.longhornDisks.some((disk) => !disk.pathExists)
}

function scheduledPercent(node: DisksNode, diskName: string): number {
  const disk = node.longhornDisks.find((entry) => entry.name === diskName)
  if (!disk || !disk.storageMaximumBytes) return 0
  return Math.round((disk.storageScheduledBytes / disk.storageMaximumBytes) * 100)
}

/**
 * Varnar när ett `usb-`-alias finns på fler än en nod.
 *
 * USB-enclosurens serienummer sitter i bryggan, inte i disken. Samma brygga på
 * flera noder pekar på helt olika diskar - och en selektor som använder
 * bryggaliaset matchar då fel disk när noderna byter USB-port.
 */
function aliasOnOtherNodes(nodeName: string, alias: string): string | null {
  if (!alias.includes('/usb-')) return null
  const others = (data.value?.nodes ?? [])
    .filter((node) => node.name !== nodeName)
    .filter((node) =>
      node.physical.some((disk) => disk.byId.some((entry) => entry.path === alias)),
    )
    .map((node) => node.name)

  return others.length ? others.join(', ') : null
}

// ── Lägg till disk ────────────────────────────────────────────────────────

const selected = ref<{ node: DisksNode; disk: PhysicalDisk } | null>(null)
const volumeName = ref('')
const volumeTag = ref<'ssd' | 'hdd'>('ssd')
const copied = ref<string | null>(null)

function openAdd(node: DisksNode, disk: PhysicalDisk) {
  selected.value = { node, disk }
  volumeTag.value = disk.diskType === 'hdd' ? 'hdd' : 'ssd'
  volumeName.value = suggestName(node, disk)
  copied.value = null
}

/** Etikett för varifrån typen kommer - så gissning inte ser ut som fakta. */
const TYPE_SOURCE_LABEL: Record<string, string> = {
  'longhorn-tag': 'enligt Longhorn-taggen',
  model: 'enligt diskens modellnamn',
  rotational: 'enligt rotational (ingen USB-brygga)',
  unknown: 'kunde inte avgöras',
}

function typeColor(type: string): 'success' | 'warning' | 'neutral' {
  if (type === 'ssd') return 'success'
  if (type === 'flash') return 'warning'
  return 'neutral'
}

/** Föreslår `ssd-N`/`hdd-N` utifrån vad noden redan har. */
function suggestName(node: DisksNode, disk: PhysicalDisk): string {
  const prefix = disk.diskType === 'hdd' ? 'hdd' : 'ssd'
  const used = node.longhornDisks
    .map((entry) => entry.name)
    .filter((name) => name.startsWith(prefix))
    .map((name) => Number.parseInt(name.slice(prefix.length + 1), 10))
    .filter((value) => Number.isFinite(value))
  return `${prefix}-${Math.max(0, ...used) + 1}`
}

const talosPatch = computed(() => {
  if (!selected.value) return ''
  const { disk } = selected.value
  const alias = disk.recommendedById ?? '<saknar by-id>'
  return [
    '# Skapad av dashboardens diskvy. Kontrollera by-id:t mot noden innan du committar:',
    '#   talosctl -n <IP> list /dev/disk/by-id',
    'apiVersion: v1alpha1',
    'kind: UserVolumeConfig',
    `name: ${volumeName.value}`,
    'volumeType: disk',
    'provisioning:',
    '  diskSelector:',
    `    match: "'${alias}' in disk.symlinks"`,
    '',
  ].join('\n')
})

const nodeEntry = computed(() => {
  return [
    `    ${volumeName.value}:`,
    `      path: /var/mnt/${volumeName.value}`,
    '      diskType: filesystem',
    '      tags:',
    `        - ${volumeTag.value}`,
    '      allowScheduling: true',
    '      evictionRequested: false',
    '',
  ].join('\n')
})

const commands = computed(() => {
  const { node } = selected.value ?? {}
  const file = `talos/patches/workers/${node?.name}/disks/${volumeName.value}.yaml`
  return [
    '# 1. Committa Talos-patchen och applicera den',
    `#    ${file}`,
    `simon talos update config ${node?.name}`,
    `talosctl -n ${node?.ip} reboot --wait`,
    '',
    '# 2. Verifiera att volymen monterades',
    `talosctl -n ${node?.ip} get volumestatus u-${volumeName.value} -o yaml`,
    `talosctl -n ${node?.ip} get mounts | grep ${volumeName.value}`,
    '',
    '# 3. Lägg diskposten i resources/node-' + node?.name + '.yaml och pusha.',
    '#    Flux applicerar den, sedan:',
    `kubectl -n longhorn-system get nodes.longhorn.io ${node?.name} \\`,
    '  -o json | jq \'.status.diskStatus | keys\'',
    '',
  ].join('\n')
})

const githubUrl = computed(() => {
  if (!selected.value) return ''
  const path = `talos/patches/workers/${selected.value.node.name}/disks`
  const params = new URLSearchParams({
    filename: `${volumeName.value}.yaml`,
    value: talosPatch.value,
  })
  return `https://github.com/simonbrundin/infrastructure/new/main/${path}?${params.toString()}`
})

async function copy(text: string, key: string) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = key
    setTimeout(() => {
      if (copied.value === key) copied.value = null
    }, 1500)
  } catch (err) {
    console.error('Could not copy:', err)
  }
}
</script>

<template>
  <ClientOnly>
    <UDashboardPanel id="diskar">
      <template #header>
        <UDashboardNavbar title="Diskar">
          <template #leading>
            <UDashboardSidebarCollapse />
          </template>
          <template #trailing>
            <div class="flex items-center gap-2">
              <UBadge color="neutral" variant="subtle">
                <UIcon name="i-lucide-hard-drive" class="size-3 mr-1" />
                {{ data?.summary.longhornDisks || 0 }} Longhorn-diskar
              </UBadge>
              <UBadge
                v-if="data?.summary.candidates"
                color="warning"
                variant="subtle"
              >
                <UIcon name="i-lucide-plus-circle" class="size-3 mr-1" />
                {{ data.summary.candidates }} okonfigurerade
              </UBadge>
              <UBadge color="neutral" variant="subtle">
                {{ formatBytes(data?.summary.availableBytes || 0) }} ledigt av
                {{ formatBytes(data?.summary.capacityBytes || 0) }}
              </UBadge>
              <UButton
                variant="ghost"
                size="sm"
                square
                :loading="isRefreshing"
                @click="refreshDisks"
              >
                <UIcon name="i-lucide-refresh-cw" class="size-4" />
              </UButton>
            </div>
          </template>
        </UDashboardNavbar>
      </template>

      <template #body>
        <div v-if="pending" class="flex items-center justify-center h-64">
          <UIcon name="i-lucide-loader" class="size-8 animate-spin text-primary" />
        </div>

        <div
          v-else-if="error"
          class="flex flex-col items-center justify-center h-64 gap-4"
        >
          <UIcon name="i-lucide-alert-circle" class="size-12 text-error" />
          <p class="text-lg font-medium">Kunde inte läsa diskstatus</p>
          <p class="text-muted">{{ error.message }}</p>
          <UButton @click="refreshDisks">Försök igen</UButton>
        </div>

        <div v-else class="p-4 space-y-4">
          <UAlert
            v-for="warning in data?.warnings"
            :key="warning"
            color="warning"
            variant="subtle"
            icon="i-lucide-alert-triangle"
            :title="warning"
          />

          <div class="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <UCard v-for="node in data?.nodes" :key="node.name">
              <template #header>
                <div class="flex items-center justify-between">
                  <div class="flex items-center gap-2">
                    <UIcon name="i-lucide-server" class="size-4 text-muted" />
                    <span class="font-medium">{{ node.name }}</span>
                    <span class="text-xs text-muted">{{ node.ip }}</span>
                  </div>
                  <div class="flex items-center gap-2">
                    <UBadge
                      v-if="node.candidates.length"
                      color="warning"
                      variant="subtle"
                    >
                      {{ node.candidates.length }} att lägga till
                    </UBadge>
                    <UBadge
                      :color="missingPath(node) ? 'warning' : 'success'"
                      variant="subtle"
                    >
                      {{ missingPath(node) ? 'saknar montering' : 'OK' }}
                    </UBadge>
                  </div>
                </div>
              </template>

              <!-- Longhorns disksyn -->
              <div class="space-y-2">
                <p class="text-xs uppercase tracking-wide text-muted">
                  Longhorn
                </p>
                <div
                  v-for="disk in node.longhornDisks"
                  :key="disk.name"
                  class="rounded-md border border-default p-2 text-sm"
                >
                  <div class="flex items-center justify-between">
                    <div class="flex items-center gap-2">
                      <UIcon
                        :name="disk.allowScheduling ? 'i-lucide-check-circle' : 'i-lucide-pause-circle'"
                        :class="disk.allowScheduling ? 'text-success' : 'text-muted'"
                        class="size-4"
                      />
                      <span class="font-medium">{{ disk.name }}</span>
                      <UBadge
                        v-for="tag in disk.tags"
                        :key="tag"
                        size="sm"
                        color="neutral"
                        variant="subtle"
                      >
                        {{ tag }}
                      </UBadge>
                      <UBadge
v-if="!disk.pathExists"
size="sm"
color="warning"
variant="subtle">
                        sökväg saknas
                      </UBadge>
                    </div>
                    <span class="text-xs text-muted">
                      {{ disk.replicaCount }} replikor
                    </span>
                  </div>
                  <div class="mt-1 flex items-center gap-3 text-xs text-muted">
                    <span class="font-mono">{{ disk.path }}</span>
                    <span>{{ formatBytes(disk.storageAvailableBytes) }} ledigt</span>
                    <span>av {{ formatBytes(disk.storageMaximumBytes) }}</span>
                    <UTooltip text="Schemalagt utrymme i procent av diskens max. Över 100 % betyder att volymernas nominella storlek överstiger disken.">
                      <span :class="scheduledPercent(node, disk.name) > 100 ? 'text-warning' : ''">
                        {{ scheduledPercent(node, disk.name) }} % schemalagt
                      </span>
                    </UTooltip>
                  </div>
                </div>
              </div>

              <!-- Fysiska diskar -->
              <div class="mt-4 space-y-2">
                <p class="text-xs uppercase tracking-wide text-muted">
                  Fysiska diskar
                </p>
                <div
                  v-for="disk in node.physical"
                  :key="disk.device"
                  class="rounded-md border border-default p-2 text-sm"
                  :class="disk.unconfigured ? 'border-warning/40 bg-warning/5' : ''"
                >
                  <div class="flex items-center justify-between">
                    <div class="flex items-center gap-2">
                      <UIcon
                        :name="disk.rotational ? 'i-lucide-disc' : 'i-lucide-zap'"
                        class="size-4 text-muted"
                      />
                      <span class="font-mono">{{ disk.device }}</span>
                      <span class="text-xs text-muted">{{ disk.model || 'okänd modell' }}</span>
                      <UBadge size="sm" color="neutral" variant="subtle">
                        {{ disk.prettySize }}
                      </UBadge>
                      <UBadge
                        size="sm"
                        :color="typeColor(disk.diskType)"
                        variant="subtle"
                      >
                        {{ disk.diskType }}
                      </UBadge>
                      <UTooltip :text="`Typ: ${TYPE_SOURCE_LABEL[disk.diskTypeSource]}`">
                        <UIcon
                          name="i-lucide-info"
                          class="size-3.5 text-muted"
                        />
                      </UTooltip>
                      <UTooltip
                        v-if="disk.rotationalDisagrees"
                        text="Talos rapporterar roterande, men disken är SSD/flash. USB-bryggan ljuger om enhetstypen - det är därför typen avleds från taggen och modellnamnet i stället."
                      >
                        <UIcon
                          name="i-lucide-alert-triangle"
                          class="size-3.5 text-warning"
                        />
                      </UTooltip>
                    </div>
                    <UButton
                      v-if="disk.unconfigured"
                      size="xs"
                      color="warning"
                      variant="subtle"
                      icon="i-lucide-plus"
                      @click="openAdd(node, disk)"
                    >
                      Lägg till
                    </UButton>
                    <UBadge
v-else-if="disk.mountedAs"
size="sm"
color="success"
variant="subtle">
                      {{ disk.mountedAs }}
                    </UBadge>
                  </div>
                  <div class="mt-1 flex items-center gap-3 text-xs text-muted">
                    <span v-if="disk.mountPoint" class="font-mono">{{ disk.mountPoint }}</span>
                    <span v-if="disk.usagePercent !== null">
                      {{ disk.usagePercent }} % använt
                    </span>
                    <span v-else-if="disk.unconfigured">inte monterad</span>
                  </div>
                </div>
              </div>
            </UCard>
          </div>
        </div>
      </template>
    </UDashboardPanel>

    <!-- Lägg till disk -->
    <UModal
      :open="selected !== null"
      :title="selected ? `Lägg till disk på ${selected.node.name}` : ''"
      @update:open="(open) => { if (!open) selected = null }"
    >
      <template #body>
        <div v-if="selected" class="space-y-4">
          <UAlert
            v-if="selected.disk.diskType === 'flash'"
            color="error"
            variant="subtle"
            icon="i-lucide-octagon-alert"
            title="Flashminne - bör inte användas som Longhorn-disk"
            description="USB-stickor har långsam slumpmässig I/O och rebuilds hinner timeouta. Klustret har redan två stickor som är avstängda för schemaläggning. Använd en SSD eller rotationsdisk."
          />

          <UAlert
            v-if="aliasOnOtherNodes(selected.node.name, selected.disk.recommendedById ?? '')"
            color="warning"
            variant="subtle"
            icon="i-lucide-alert-triangle"
            title="Bryggaliaset finns på fler noder"
            :description="`Samma USB-id sitter på ${aliasOnOtherNodes(selected.node.name, selected.disk.recommendedById ?? '')}. Använd ata-aliaset om det finns — annars kan selektorn matcha fel disk.`"
          />

          <div class="grid grid-cols-2 gap-3">
            <UFormField label="Volymnamn" help="Monteras på /var/mnt/<namn>">
              <UInput v-model="volumeName" />
            </UFormField>
            <UFormField label="Tagg" help="Styr vilken StorageClass som väljer disken">
              <USelect
                v-model="volumeTag"
                :items="[
                  { label: 'ssd', value: 'ssd' },
                  { label: 'hdd', value: 'hdd' },
                ]"
              />
            </UFormField>
          </div>

          <UFormField label="Disk">
            <div class="text-sm text-muted">
              <span class="font-mono">{{ selected.disk.device }}</span> ·
              {{ selected.disk.prettySize }} · {{ selected.disk.model || 'okänd' }} ·
              {{ selected.disk.diskType }}
              ({{ TYPE_SOURCE_LABEL[selected.disk.diskTypeSource] }})
            </div>
          </UFormField>

          <div v-if="selected.disk.byId.length">
            <p class="text-sm font-medium mb-1">Tillgängliga by-id</p>
            <div class="space-y-1">
              <div
                v-for="entry in selected.disk.byId"
                :key="entry.path"
                class="flex items-center gap-2 text-xs"
              >
                <UBadge
                  size="sm"
                  :color="entry.kind === 'usb' ? 'warning' : entry.kind === 'wwn' ? 'neutral' : 'success'"
                  variant="subtle"
                >
                  {{ entry.kind }}
                </UBadge>
                <span class="font-mono break-all">{{ entry.path }}</span>
              </div>
            </div>
            <p class="text-xs text-muted mt-1">
              <strong>ata</strong>/<strong>nvme</strong> är diskens egen identitet och det som ska
              användas. <strong>usb</strong> är bryggan och kan peka på olika diskar på olika noder.
            </p>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1">
              <p class="text-sm font-medium">
                1. Talos-patch
                <span class="text-xs text-muted font-normal">
                  talos/patches/workers/{{ selected.node.name }}/disks/{{ volumeName }}.yaml
                </span>
              </p>
              <UButton
                size="xs"
                variant="ghost"
                :icon="copied === 'talos' ? 'i-lucide-check' : 'i-lucide-copy'"
                @click="copy(talosPatch, 'talos')"
              >
                Kopiera
              </UButton>
            </div>
            <pre class="rounded-md bg-elevated p-3 text-xs overflow-x-auto">{{ talosPatch }}</pre>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1">
              <p class="text-sm font-medium">
                2. Diskpost
                <span class="text-xs text-muted font-normal">
                  resources/node-{{ selected.node.name }}.yaml → spec.disks
                </span>
              </p>
              <UButton
                size="xs"
                variant="ghost"
                :icon="copied === 'node' ? 'i-lucide-check' : 'i-lucide-copy'"
                @click="copy(nodeEntry, 'node')"
              >
                Kopiera
              </UButton>
            </div>
            <pre class="rounded-md bg-elevated p-3 text-xs overflow-x-auto">{{ nodeEntry }}</pre>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1">
              <p class="text-sm font-medium">3. Kommandon</p>
              <UButton
                size="xs"
                variant="ghost"
                :icon="copied === 'cmd' ? 'i-lucide-check' : 'i-lucide-copy'"
                @click="copy(commands, 'cmd')"
              >
                Kopiera
              </UButton>
            </div>
            <pre class="rounded-md bg-elevated p-3 text-xs overflow-x-auto">{{ commands }}</pre>
          </div>

          <UAlert
            color="neutral"
            variant="subtle"
            icon="i-lucide-info"
            title="Inget skrivs till klustret härifrån"
            description="Vyn genererar bara filerna. Talos-patchen appliceras med kommandot ovan; diskposten går via GitOps och Flux."
          />
        </div>
      </template>

      <template #footer>
        <div class="flex items-center justify-between w-full">
          <UButton color="neutral" variant="ghost" @click="selected = null">
            Stäng
          </UButton>
          <UButton
            v-if="githubUrl"
            :to="githubUrl"
            target="_blank"
            icon="i-lucide-github"
            :disabled="!volumeName"
          >
            Skapa Talos-patch på GitHub
          </UButton>
        </div>
      </template>
    </UModal>

    <template #fallback>
      <div class="flex items-center justify-center h-screen">
        <UIcon name="i-lucide-loader" class="size-8 animate-spin text-primary" />
      </div>
    </template>
  </ClientOnly>
</template>
