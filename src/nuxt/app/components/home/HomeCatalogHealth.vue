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
  <UCard :ui="{ root: 'flex h-full min-h-0 flex-col', header: 'px-3 py-1.5', body: 'min-h-0 flex-1 overflow-y-auto p-0 sm:p-0' }">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 min-w-0">
          <UIcon name="i-lucide-blocks" class="size-4 text-primary shrink-0" />
          <span class="text-sm font-medium truncate">Kataloghälsa</span>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <template v-if="isLoading">
            <UBadge color="neutral" variant="subtle" size="xs">
              <UIcon name="i-lucide-loader" class="size-3 mr-1 animate-spin" />
              Hämtar
            </UBadge>
          </template>
          <template v-else-if="data">
            <UBadge
              v-if="degradedServices.length"
              color="error"
              variant="subtle"
              size="xs"
            >
              <UIcon name="i-lucide-alert-triangle" class="size-3 mr-1" />
              {{ degradedServices.length }} degraderade
            </UBadge>
            <UBadge
              v-else
              color="success"
              variant="subtle"
              size="xs"
            >
              <UIcon name="i-lucide-check-circle" class="size-3 mr-1" />
              Alla friska
            </UBadge>
          </template>

          <UButton
            to="/katalog"
            variant="ghost"
            size="xs"
            square
            color="neutral"
            icon="i-lucide-arrow-up-right"
            aria-label="Öppna katalog"
            title="Öppna katalog"
          />

          <UButton
            variant="ghost"
            size="xs"
            square
            :loading="isRefreshing"
            aria-label="Uppdatera kataloghälsa"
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
          Kunde inte läsa katalogen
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
      v-else-if="degradedServices.length"
      class="divide-y divide-default"
    >
      <NuxtLink
        v-for="service in degradedServices"
        :key="service.id"
        :to="catalogComponentPath(service.id)"
        class="flex items-center justify-between gap-2 px-3 py-1 hover:bg-elevated/50"
      >
        <div class="flex items-center gap-1.5 min-w-0">
          <UIcon name="i-lucide-circle-x" class="size-3.5 text-error shrink-0" />
          <span class="text-xs font-medium truncate">{{ service.name }}</span>
          <span class="text-[11px] text-muted shrink-0">{{ service.owner }}</span>
        </div>
        <div class="flex items-center gap-1 shrink-0">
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
      class="flex items-center gap-1.5 px-3 py-2 text-xs text-success"
    >
      <UIcon name="i-lucide-check-circle" class="size-3.5 shrink-0" />
      Alla {{ healthyServices.length }} tjänster är friska.
    </div>
  </UCard>
</template>
