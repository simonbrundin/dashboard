<script setup lang="ts">
import type {
  DisksNode,
  DisksResponse,
  LonghornDiskState,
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

/** Longhorn-posten som hör till en fysisk disk, om någon. */
function longhornDiskOf(node: DisksNode, disk: PhysicalDisk) {
  if (!disk.longhornDisk) return null
  return (
    node.longhornDisks.find((entry) => entry.name === disk.longhornDisk) ?? null
  )
}

/** Longhorn-poster som inte matchar någon fysisk disk på noden. */
function longhornWithoutDisk(node: DisksNode) {
  const matched = new Set(
    node.physical.map((disk) => disk.longhornDisk).filter(Boolean),
  )
  return node.longhornDisks.filter((entry) => !matched.has(entry.name))
}

/** Diskar där Longhorn-postens sökväg inte finns - väntar på montering. */
function missingPath(node: DisksNode): boolean {
  return node.longhornDisks.some((disk) => !disk.pathExists)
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
      node.physical.some((disk) =>
        disk.byId.some((entry) => entry.path === alias),
      ),
    )
    .map((node) => node.name)

  return others.length ? others.join(', ') : null
}

// ── Lägg till disk ────────────────────────────────────────────────────────

const selected = ref<{ node: DisksNode; disk: PhysicalDisk } | null>(null)
const volumeName = ref('')
const volumeKind = ref<DiskKind>('ssd')
const copied = ref<string | null>(null)

function openAdd(node: DisksNode, disk: PhysicalDisk) {
  selected.value = { node, disk }
  // Prefixet följer disktypen: en USB-sticka ska heta usb-N, inte ssd-N. Det
  // var buggen som gjorde att stickorna blev taggade som SSD:er och
  // schemalagda i Longhorn.
  volumeKind.value = kindForDiskType(disk.diskType)
  volumeName.value = suggestName(node, disk)
  copied.value = null
}

/** Föreslår `ssd-N`/`hdd-N`/`usb-N` utifrån vad noden redan har. */
function suggestName(node: DisksNode, disk: PhysicalDisk): string {
  return suggestDiskName(
    kindForDiskType(disk.diskType),
    node.longhornDisks.map((entry) => entry.name),
  )
}

/** Byter man typ i dialogen ska namnförslaget följa med. */
watch(volumeKind, (kind) => {
  if (!selected.value) return
  volumeName.value = suggestDiskName(
    kind,
    selected.value.node.longhornDisks.map((entry) => entry.name),
  )
})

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
  if (!volumeName.value) return ''
  return nodeEntryBlock(
    volumeName.value,
    entryForKind(`/var/mnt/${volumeName.value}`, volumeKind.value),
  )
})

/** Flash med en schemaläggbar typ är kombinationen som inte får ske. */
const flashScheduled = computed(
  () => selected.value?.disk.diskType === 'flash' && volumeKind.value !== 'usb',
)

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
    "  -o json | jq '.status.diskStatus | keys'",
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

// ── Byt namn ──────────────────────────────────────────────────────────────
//
// Namnet finns i två lager, och bara det ena är datafritt:
//
//   1. Longhorn-postens namn (`spec.disks`-nyckeln). Identiteten är diskUUID
//      i longhorn-disk.cfg, inte namnet - att byta nyckel rör ingen data och
//      kan göras även med replikor på disken.
//   2. Talos-volymnamnet, som sätter monteringen `/var/mnt/<namn>`. Att byta
//      det kräver att Talos provisionerar om disken, alltså att den töms.
//
// Dialogen här gör bara (1) och säger det rakt ut. Att byta (2) på en
// disk med data förstör den.

const renaming = ref<{ node: DisksNode; disk: LonghornDiskState } | null>(null)
const renameName = ref('')

function openRename(node: DisksNode, disk: LonghornDiskState) {
  renaming.value = { node, disk }
  renameName.value = disk.name
  copied.value = null
}

/** Prefixet i det nya namnet styr tagg och schemaläggning, enligt kontraktet. */
const renameEntry = computed(() => {
  const disk = renaming.value?.disk
  if (!disk || !renameName.value) return null
  return entryForKind(disk.path, kindFromName(renameName.value))
})

/** Vad bytet faktiskt ändrar utöver namnet - visas så inget sker i smyg. */
const renameChanges = computed(() => {
  const disk = renaming.value?.disk
  const entry = renameEntry.value
  if (!disk || !entry) return []
  const changes: string[] = []
  if (entry.tags.join(',') !== disk.tags.join(',')) {
    changes.push(
      `taggar: ${disk.tags.join(', ') || 'inga'} → ${entry.tags.join(', ') || 'inga'}`,
    )
  }
  if (entry.allowScheduling !== disk.allowScheduling) {
    changes.push(
      `allowScheduling: ${disk.allowScheduling} → ${entry.allowScheduling}`,
    )
  }
  return changes
})

/** Namnet får inte krocka med en annan disk på samma nod. */
const renameConflict = computed(() => {
  const context = renaming.value
  if (!context || !renameName.value) return null
  if (renameName.value === context.disk.name) return null
  const taken = context.node.longhornDisks.some(
    (entry) => entry.name === renameName.value,
  )
  return taken ? `Det finns redan en disk som heter ${renameName.value}` : null
})

const renameBlock = computed(() => {
  if (!renameName.value || !renameEntry.value) return ''
  return nodeEntryBlock(renameName.value, renameEntry.value)
})

/** Riktningen på en ändrad schemaläggning - de två fallen har olika risk. */
const renameScheduling = computed(() => {
  const disk = renaming.value?.disk
  const entry = renameEntry.value
  if (!disk || !entry || entry.allowScheduling === disk.allowScheduling) {
    return null
  }
  return entry.allowScheduling ? 'on' : 'off'
})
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
          <UIcon
            name="i-lucide-loader"
            class="size-8 animate-spin text-primary"
          />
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
                      v-if="node.talosError"
                      color="warning"
                      variant="subtle"
                    >
                      Talos svarar inte
                    </UBadge>
                    <UBadge
                      v-else
                      :color="missingPath(node) ? 'warning' : 'success'"
                      variant="subtle"
                    >
                      {{ missingPath(node) ? 'saknar montering' : 'OK' }}
                    </UBadge>
                  </div>
                </div>
              </template>

              <!-- Fysiska diskar först. Longhorn-posten är en egenskap hos
                   disken, inte en egen enhet - därför nestlas den. -->
              <UAlert
                v-if="node.talosError"
                color="warning"
                variant="subtle"
                icon="i-lucide-alert-triangle"
                title="Talos svarade inte för noden"
                :description="`Nodens fysiska diskar och monteringar kunde inte läsas, så de kan inte jämföras med Longhorn. ${node.talosError}`"
                class="mb-4"
              />

              <div v-if="!node.talosError" class="space-y-2">
                <p class="text-xs uppercase tracking-wide text-muted">
                  Fysiska diskar
                </p>

                <div
                  v-for="disk in node.physical"
                  :key="disk.device"
                  class="rounded-md border p-2 text-sm"
                  :class="
                    disk.unconfigured
                      ? 'border-warning/40 bg-warning/5'
                      : 'border-default'
                  "
                >
                  <div
                    class="flex flex-wrap items-center justify-between gap-2"
                  >
                    <div class="flex flex-wrap items-center gap-2">
                      <UIcon
                        :name="
                          disk.rotational ? 'i-lucide-disc' : 'i-lucide-zap'
                        "
                        class="size-4 text-muted"
                      />
                      <span class="font-mono">{{ disk.device }}</span>
                      <span class="text-xs text-muted">
                        {{ disk.model || 'okänd modell' }}
                      </span>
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
                      <UTooltip
                        :text="`Typ: ${TYPE_SOURCE_LABEL[disk.diskTypeSource]}`"
                      >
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
                      <UBadge
                        v-if="disk.systemDisk"
                        size="sm"
                        color="neutral"
                        variant="subtle"
                      >
                        systemdisk
                      </UBadge>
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
                  </div>

                  <div
                    class="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted"
                  >
                    <span v-if="disk.mountPoint" class="font-mono">
                      {{ disk.mountPoint }}
                    </span>
                    <span v-else-if="disk.unconfigured">inte monterad</span>
                    <span v-if="disk.usagePercent !== null">
                      {{ formatPercent(disk.usagePercent) }} använt
                    </span>
                    <UTooltip
                      v-if="
                        disk.mountedAs &&
                        disk.longhornDisk &&
                        disk.longhornDisk !== disk.mountedAs
                      "
                      :text="`Longhorn-posten heter ${disk.longhornDisk} men Talos-volymen (och därför monteringen) heter ${disk.mountedAs}. Prefixet i Longhorn-namnet styr tagg och schemaläggning, så namnet följer disktypen medan monteringen behåller sitt. Att byta monteringsnamnet kräver att disken töms.`"
                    >
                      <UBadge size="sm" color="neutral" variant="subtle">
                        namn ≠ montering
                      </UBadge>
                    </UTooltip>
                  </div>

                  <DiskLonghornRow
                    v-if="longhornDiskOf(node, disk)"
                    :disk="longhornDiskOf(node, disk)!"
                    renamable
                    class="mt-2 ml-1 border-l-2 border-default pl-2"
                    @rename="openRename(node, longhornDiskOf(node, disk)!)"
                  />
                  <p
                    v-else
                    class="mt-2 ml-1 border-l-2 border-default pl-2 text-xs text-muted"
                  >
                    Inte inkopplad i Longhorn
                  </p>
                </div>
              </div>

              <!-- Longhorn-poster som inte hör till någon fysisk disk, t.ex.
                   en sökväg som inte är monterad på noden. När Talos inte
                   svarade är det okänt - visa posterna utan varningsfärg. -->
              <div
                v-if="longhornWithoutDisk(node).length"
                class="mt-4 space-y-2"
              >
                <p
                  class="text-xs uppercase tracking-wide"
                  :class="node.talosError ? 'text-muted' : 'text-warning'"
                >
                  {{
                    node.talosError
                      ? 'Longhorn-diskar'
                      : 'Longhorn utan fysisk disk'
                  }}
                </p>
                <DiskLonghornRow
                  v-for="disk in longhornWithoutDisk(node)"
                  :key="disk.name"
                  :disk="disk"
                  :path-unknown="Boolean(node.talosError)"
                  standalone
                  renamable
                  class="rounded-md border p-2"
                  :class="
                    node.talosError
                      ? 'border-default'
                      : 'border-warning/40 bg-warning/5'
                  "
                  @rename="openRename(node, disk)"
                />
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
      @update:open="
        (open) => {
          if (!open) selected = null
        }
      "
    >
      <template #body>
        <div v-if="selected" class="space-y-4">
          <UAlert
            v-if="flashScheduled"
            color="error"
            variant="subtle"
            icon="i-lucide-octagon-alert"
            title="Flashminne får inte schemaläggas"
            description="Du har valt ssd eller hdd på en USB-sticka. Namnprefixet styr taggen och allowScheduling, så stickan skulle bli taggad som SSD och få replikor - det var så immich-library och arr-stack-media föll isär. Byt till usb."
          />
          <UAlert
            v-else-if="selected.disk.diskType === 'flash'"
            color="neutral"
            variant="subtle"
            icon="i-lucide-info"
            title="Flashminne - läggs till som usb"
            :description="`Volymen blir ${volumeName}: taggen usb och allowScheduling false. USB-stickor har långsam slumpmässig I/O, så de ska inte bära replikor. Byt disk om du vill ha lagring som går att schemalägga.`"
          />

          <UAlert
            v-if="
              aliasOnOtherNodes(
                selected.node.name,
                selected.disk.recommendedById ?? '',
              )
            "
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
            <UFormField
              label="Typ"
              help="Prefixet styr tagg och schemaläggning"
            >
              <USelect
                v-model="volumeKind"
                :items="[
                  { label: 'ssd - taggas ssd, schemaläggs', value: 'ssd' },
                  { label: 'hdd - taggas hdd, schemaläggs', value: 'hdd' },
                  { label: 'usb - taggas usb, ej schemalagd', value: 'usb' },
                ]"
              />
            </UFormField>
          </div>

          <UFormField label="Disk">
            <div class="text-sm text-muted">
              <span class="font-mono">{{ selected.disk.device }}</span> ·
              {{ selected.disk.prettySize }} ·
              {{ selected.disk.model || 'okänd' }} ·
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
                  :color="
                    entry.kind === 'usb'
                      ? 'warning'
                      : entry.kind === 'wwn'
                        ? 'neutral'
                        : 'success'
                  "
                  variant="subtle"
                >
                  {{ entry.kind }}
                </UBadge>
                <span class="font-mono break-all">{{ entry.path }}</span>
              </div>
            </div>
            <p class="text-xs text-muted mt-1">
              <strong>ata</strong>/<strong>nvme</strong> är diskens egen
              identitet och det som ska användas. <strong>usb</strong> är
              bryggan och kan peka på olika diskar på olika noder.
            </p>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1">
              <p class="text-sm font-medium">
                1. Talos-patch
                <span class="text-xs text-muted font-normal">
                  talos/patches/workers/{{ selected.node.name }}/disks/{{
                    volumeName
                  }}.yaml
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
            <pre class="rounded-md bg-elevated p-3 text-xs overflow-x-auto">{{
              talosPatch
            }}</pre>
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
            <pre class="rounded-md bg-elevated p-3 text-xs overflow-x-auto">{{
              nodeEntry
            }}</pre>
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
            <pre class="rounded-md bg-elevated p-3 text-xs overflow-x-auto">{{
              commands
            }}</pre>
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

    <!-- Byt namn på Longhorn-posten. Bara `spec.disks`-nyckeln byts, aldrig
         monteringen: den senare kräver att Talos provisionerar om disken. -->
    <UModal
      :open="renaming !== null"
      :title="
        renaming ? `Byt namn på ${renaming.disk.name} (${renaming.node.name})` : ''
      "
      @update:open="
        (open) => {
          if (!open) renaming = null
        }
      "
    >
      <template #body>
        <div v-if="renaming" class="space-y-4">
          <UAlert
            color="neutral"
            variant="subtle"
            icon="i-lucide-info"
            title="Två lager, bara det ena byts här"
            description="Longhorn-postens namn är datafritt att byta: identiteten är diskens UUID i longhorn-disk.cfg, inte namnet. Men Longhorns webhook vägrar byta namn på en disk som bär replikor - den måste först stängas av och tömmas, och för enkelreplikerade volymer finns ingen källa att bygga om från. Monteringens namn (/var/mnt/...) lämnas alltid orört: att byta det kräver att Talos provisionerar om disken, alltså att den töms."
          />

          <UAlert
            v-if="(renaming?.disk.replicaCount ?? 0) > 0"
            color="error"
            variant="subtle"
            icon="i-lucide-octagon-alert"
            :title="`Kan inte döpas om: disken bär ${replicaLabel(renaming?.disk.replicaCount ?? 0)}`"
            description="Longhorn avvisar namnbytet med 'Please disable the disk and remove all replicas and backing images first'. Byt namn först när disken ändå ska tömmas - eller låt namnet stå; det är taggen, inte namnet, som styr schemaläggningen."
          />

          <div class="grid grid-cols-2 gap-3">
            <UFormField label="Nuvarande namn">
              <UInput :model-value="renaming.disk.name" disabled />
            </UFormField>
            <UFormField
              label="Nytt namn"
              help="Prefixet (ssd-/hdd-/usb-) styr tagg och schemaläggning"
            >
              <UInput v-model="renameName" />
            </UFormField>
          </div>

          <UAlert
            v-if="renameConflict"
            color="error"
            variant="subtle"
            icon="i-lucide-octagon-alert"
            :title="renameConflict"
          />

          <div class="text-sm text-muted space-y-1">
            <p>
              Sökväg <span class="font-mono">{{ renaming.disk.path }}</span>
              · {{ replicaLabel(renaming.disk.replicaCount) }}
            </p>
            <p>
              Idag: taggar
              {{ renaming.disk.tags.join(', ') || 'inga' }} ·
              allowScheduling {{ renaming.disk.allowScheduling }}
            </p>
          </div>

          <UAlert
            v-if="renameChanges.length"
            color="warning"
            variant="subtle"
            icon="i-lucide-alert-triangle"
            title="Det här ändras utöver namnet"
            :description="renameChanges.join(' · ')"
          />

          <UAlert
            v-if="renameScheduling === 'on'"
            color="error"
            variant="subtle"
            icon="i-lucide-octagon-alert"
            title="Disken blir schemaläggbar"
            description="Med ssd-/hdd-prefix får disken en tagg och allowScheduling true, och Longhorn kan lägga nya replikor här. Gör det bara om disken tål det - en USB-sticka gör det inte."
          />
          <UAlert
            v-else-if="renameScheduling === 'off'"
            color="warning"
            variant="subtle"
            icon="i-lucide-circle-pause"
            title="Disken slutar schemaläggas"
            description="Nya replikor placeras inte här. Replikor som redan ligger kvar flyttas inte automatiskt - de blir kvar tills de byggs om eller evakueras."
          />

          <div>
            <div class="flex items-center justify-between mb-1">
              <p class="text-sm font-medium">
                Diskposten
                <span class="text-xs text-muted font-normal">
                  resources/node-{{ renaming.node.name }}.yaml → spec.disks
                </span>
              </p>
              <UButton
                size="xs"
                variant="ghost"
                :icon="copied === 'rename' ? 'i-lucide-check' : 'i-lucide-copy'"
                @click="copy(renameBlock, 'rename')"
              >
                Kopiera
              </UButton>
            </div>
            <pre class="rounded-md bg-elevated p-3 text-xs overflow-x-auto">{{
              renameBlock
            }}</pre>
          </div>

          <UAlert
            color="neutral"
            variant="subtle"
            icon="i-lucide-git-pull-request"
            title="Bytet går via GitOps"
            description="Ersätt den gamla posten med den här i resources/node-<nod>.yaml och committa. Flux applicerar den; att patcha Node-CR:n direkt med kubectl gör att nästa reconcile skriver tillbaka den gamla posten."
          />
        </div>
      </template>

      <template #footer>
        <div class="flex items-center justify-between w-full">
          <UButton color="neutral" variant="ghost" @click="renaming = null">
            Stäng
          </UButton>
          <UButton
            :disabled="
              !renameName || !!renameConflict || (renaming?.disk.replicaCount ?? 0) > 0
            "
            icon="i-lucide-check"
            @click="copy(renameBlock, 'rename')"
          >
            Kopiera diskposten
          </UButton>
        </div>
      </template>
    </UModal>

    <template #fallback>
      <div class="flex items-center justify-center h-screen">
        <UIcon
          name="i-lucide-loader"
          class="size-8 animate-spin text-primary"
        />
      </div>
    </template>
  </ClientOnly>
</template>
