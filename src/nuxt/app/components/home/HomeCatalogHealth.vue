<script setup lang="ts">
import type { CatalogOverview } from '#shared/types/catalog'
import { catalogComponentPath } from '#shared/utils/catalogInsights'

const { data, pending, error, refresh } = await useAsyncData<CatalogOverview>(
  'home-catalog-health',
  () => $fetch('/api/catalog'),
  { server: false },
)

const isRefreshing = ref(false)

async function refreshStatus() {
  isRefreshing.value = true
  try {
    await refresh()
  } catch (err) {
    console.error('Failed to refresh catalog health:', err)
  } finally {
    isRefreshing.value = false
  }
}

const services = computed(() => data.value?.services ?? [])
const degradedServices = computed(() => services.value.filter(service => !service.healthy))
const healthyServices = computed(() => services.value.filter(service => service.healthy))
const isLoading = computed(() => pending.value && !data.value)

const failureMessage = computed(() => {
  if (error.value && !data.value) return 'Anropet till dashboardens API misslyckades.'
  return null
})
</script>

<template>
  <UCard :ui="{ header: 'px-4 py-2.5', body: 'p-0 sm:p-0', footer: 'px-4 py-2' }">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <UIcon name="i-lucide-blocks" class="size-5 text-primary shrink-0" />
          <span class="font-medium truncate">Kataloghälsa</span>
          <span v-if="data" class="text-xs text-muted shrink-0">
            {{ services.length }} tjänster
          </span>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <template v-if="isLoading">
            <UBadge color="neutral" variant="subtle">
              <UIcon name="i-lucide-loader" class="size-3 mr-1 animate-spin" />
              Hämtar
            </UBadge>
          </template>
          <template v-else-if="data">
            <UBadge v-if="degradedServices.length" color="error" variant="subtle">
              <UIcon name="i-lucide-alert-triangle" class="size-3 mr-1" />
              {{ degradedServices.length }} degraderade
            </UBadge>
            <UBadge v-else color="success" variant="subtle">
              <UIcon name="i-lucide-check-circle" class="size-3 mr-1" />
              Alla friska
            </UBadge>
          </template>

          <UButton
            variant="ghost"
            size="sm"
            square
            :loading="isRefreshing"
            aria-label="Uppdatera kataloghälsa"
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
          Kunde inte läsa katalogen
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
      v-else-if="degradedServices.length"
      class="max-h-60 overflow-y-auto divide-y divide-default"
    >
      <NuxtLink
        v-for="service in degradedServices"
        :key="service.id"
        :to="catalogComponentPath(service.id)"
        class="flex items-center justify-between gap-2 px-4 py-1.5 hover:bg-elevated/50"
      >
        <div class="flex items-center gap-2 min-w-0">
          <UIcon name="i-lucide-circle-x" class="size-4 text-error shrink-0" />
          <span class="text-sm font-medium truncate">{{ service.name }}</span>
          <span class="text-xs text-muted shrink-0">{{ service.owner }}</span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <UBadge color="neutral" variant="subtle" size="xs">
            Flux {{ service.status }}
          </UBadge>
          <UBadge
            v-if="service.workloads"
            color="neutral"
            variant="subtle"
            size="xs"
          >
            {{ service.workloads.readyReplicas }}/{{ service.workloads.desiredReplicas }} redo
          </UBadge>
        </div>
      </NuxtLink>
    </div>

    <div
      v-else-if="data"
      class="flex items-center gap-2 px-4 py-2.5 text-xs text-success"
    >
      <UIcon name="i-lucide-check-circle" class="size-4 shrink-0" />
      Alla {{ healthyServices.length }} tjänster är friska.
    </div>

    <template #footer>
      <div class="flex items-center justify-end">
        <UButton
          to="/katalog"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-arrow-up-right"
        >
          Öppna katalog
        </UButton>
      </div>
    </template>
  </UCard>
</template>
