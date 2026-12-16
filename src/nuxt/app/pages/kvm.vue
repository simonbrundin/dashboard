<script setup lang="ts">
import type {
  KvmAutologinTokenResponse,
  KvmComputer,
  KvmComputersResponse,
  KvmSwitchResponse,
} from '#shared/types/kvm'
import type { PortalRole } from '#shared/types/portalAudit'

interface PortalMe {
  role: PortalRole
}
useHead({
  title: 'KVM | Dashboard',
  meta: [
    { name: 'description', content: 'Byt ingång på HDMI-KVM-switchen och se skärmen via PicoKVM.' },
  ],
})

const config = useRuntimeConfig()
const picokvmUrl = computed(() =>
  String(config.public.picokvmUiUrl || 'https://picokvm.simonbrundin.com/autologin'),
)

const { data, pending, error, refresh } = await useFetch<KvmComputersResponse>('/api/kvm/computers', {
  lazy: true,
  server: false,
})
const { data: me } = await useFetch<PortalMe>('/api/portal/me', { lazy: true, server: false })
const isAdmin = computed(() => me.value?.role === 'admin')
const computers = computed<KvmComputer[]>(() => data.value?.computers ?? [])
const activePort = computed<number | null>(() => data.value?.active ?? null)
const activeComputer = computed<KvmComputer | null>(
  () => computers.value.find(computer => computer.port === activePort.value) ?? null,
)
const switching = ref<string | null>(null)
const refreshing = ref(false)
const actionError = ref<string | null>(null)
const toast = useToast()
const iframeSrc = ref<string | null>(null)

async function loadScreen() {
  actionError.value = null
  iframeSrc.value = null
  try {
    const response = await $fetch<KvmAutologinTokenResponse>('/api/kvm/autologin-token')
    if (!response.ok || !response.token) {
      throw new Error(response.error || 'Kunde inte hamta autologin-token')
    }
    const sep = picokvmUrl.value.includes('?') ? '&' : '?'
    iframeSrc.value = `${picokvmUrl.value}${sep}t=${encodeURIComponent(response.token)}`
  } catch (err) {
    actionError.value = errorText(err)
  }
}
onMounted(() => {
  void loadScreen()
})

async function refreshComputers() {
  refreshing.value = true
  try {
    await refresh()
  } finally {
    refreshing.value = false
  }
}

function errorText(err: unknown): string {
  const e = err as {
    data?: { statusMessage?: string; message?: string }
    message?: string
  }
  return e.data?.statusMessage || e.data?.message || e.message || 'Okänt fel'
}
async function switchTo(computer: KvmComputer) {
  if (!isAdmin.value || switching.value) return
  switching.value = computer.name
  actionError.value = null
  try {
    const result = await $fetch<KvmSwitchResponse>('/api/kvm/switch', {
      method: 'POST',
      body: { name: computer.name },
    })
    if (data.value) {
      data.value = {
        ...data.value,
        active: result.active ?? result.requested ?? data.value.active,
      }
    }
    toast.add({
      title: 'KVM-ingång bytt',
      description: `${computer.name} (port ${computer.port})`,
      color: 'success',
    })
  } catch (err) {
    actionError.value = errorText(err)
    toast.add({
      title: 'Kunde inte byta KVM-ingång',
      description: actionError.value,
      color: 'error',
    })
  } finally {
    switching.value = null
  }
}
</script>
<template>
  <ClientOnly>
    <UDashboardPanel id="kvm" :ui="{ body: 'p-0 gap-0 overflow-hidden' }">
      <template #header>
        <UDashboardNavbar title="KVM">
          <template #leading>
            <UDashboardSidebarCollapse />
          </template>
          <template #trailing>
            <div class="flex items-center gap-2">
              <UBadge v-if="activeComputer" color="success" variant="subtle">
                <UIcon name="i-lucide-monitor-check" class="size-3 mr-1" />
                {{ activeComputer.name }} (port {{ activeComputer.port }})
              </UBadge>
              <UBadge v-else-if="data?.ok" color="neutral" variant="subtle">
                <UIcon name="i-lucide-monitor" class="size-3 mr-1" />
                Aktiv port okänd
              </UBadge>
              <UBadge v-else-if="data && !data.ok" color="error" variant="subtle">
                <UIcon name="i-lucide-alert-circle" class="size-3 mr-1" />
                KVM-API:t svarar inte
              </UBadge>
              <UButton
                variant="ghost"
                size="sm"
                square
                :loading="refreshing"
                @click="refreshComputers"
              >
                <UIcon name="i-lucide-refresh-cw" class="size-4" />
              </UButton>
            </div>
          </template>
        </UDashboardNavbar>
      </template>
      <template #body>
        <div class="flex min-h-0 flex-1 flex-col">
          <section class="border-b border-default p-3 sm:px-4">
            <div v-if="error" class="text-sm text-error">
              Kunde inte läsa datorerna: {{ error.message }}
            </div>
            <div v-else-if="data && !data.ok" class="text-sm text-error">
              Kunde inte läsa datorerna: {{ data.error }}
            </div>
            <div v-else class="flex flex-wrap items-center gap-2">
              <UButton
                v-for="computer in computers"
                :key="computer.name"
                :variant="activePort === computer.port ? 'solid' : 'outline'"
                :color="activePort === computer.port ? 'primary' : 'neutral'"
                :loading="switching === computer.name"
                :disabled="!isAdmin || (switching !== null && switching !== computer.name)"
                :title="isAdmin ? 'Byt ingång' : 'Kräver admin-rollen'"
                @click="switchTo(computer)"
              >
                <UIcon
                  :name="activePort === computer.port ? 'i-lucide-monitor-check' : 'i-lucide-monitor'"
                  class="size-4"
                />
                {{ computer.name }}
                <span class="text-xs opacity-60">{{ computer.port }}</span>
              </UButton>
              <span v-if="pending && !computers.length" class="text-sm text-muted">Läser datorerna…</span>
              <span v-else-if="data?.ok && !computers.length" class="text-sm text-muted">Inga datorer inkopplade</span>
            </div>
            <div v-if="me && !isAdmin" class="mt-2 text-xs text-muted">
              Du är inloggad som läsare - att byta ingång kräver admin-rollen.
            </div>
            <p v-if="actionError" class="mt-2 text-sm text-error">{{ actionError }}</p>
          </section>
          <div class="relative min-h-0 flex-1 bg-black">
            <iframe
              v-if="iframeSrc"
              :src="iframeSrc"
              title="PicoKVM"
              allow="clipboard-read; clipboard-write; fullscreen"
              class="absolute inset-0 h-full w-full border-0"
            />
          </div>
        </div>
      </template>
    </UDashboardPanel>
  </ClientOnly>
</template>
