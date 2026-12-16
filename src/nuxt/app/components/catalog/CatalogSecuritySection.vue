<script setup lang="ts">
import type { CatalogSecuritySummary, VulnerabilitySeverity } from '#shared/types/security'

const props = defineProps<{ security: CatalogSecuritySummary | null }>()
const securityStatus = computed(() => {
  const security = props.security
  if (!security) return null
  if (security.critical > 0) return { label: 'Kritiska sårbarheter', color: 'error' as const }
  if (security.high > 0) return { label: 'Höga sårbarheter', color: 'warning' as const }
  return { label: 'Inga kritiska eller höga', color: 'success' as const }
})

const severityCards = computed(() => {
  const security = props.security
  if (!security) return []
  return [
    { label: 'Kritiska', value: security.critical },
    { label: 'Höga', value: security.high },
    { label: 'Medel', value: security.medium },
    { label: 'Låga', value: security.low },
    { label: 'Okända', value: security.unknown },
  ]
})

const securityTotal = computed(() => {
  const security = props.security
  if (!security) return 0
  return security.critical + security.high + security.medium + security.low + security.unknown
})

const severityLabels: Record<VulnerabilitySeverity, string> = {
  CRITICAL: 'Kritisk',
  HIGH: 'Hög',
  MEDIUM: 'Medel',
  LOW: 'Låg',
  UNKNOWN: 'Okänd',
}

function severityColor(severity: VulnerabilitySeverity): 'error' | 'warning' | 'info' | 'neutral' {
  if (severity === 'CRITICAL') return 'error'
  if (severity === 'HIGH') return 'warning'
  if (severity === 'MEDIUM') return 'info'
  return 'neutral'
}
</script>

<template>
  <section>
    <div class="flex items-center justify-between gap-3 mb-3">
      <h2 class="text-lg font-medium">
        Säkerhet
      </h2>
      <UBadge
        v-if="securityStatus"
        :color="securityStatus.color"
        variant="subtle"
        size="xs"
      >
        {{ securityStatus.label }}
      </UBadge>
    </div>
    <template v-if="security">
      <div class="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div
          v-for="item in severityCards"
          :key="item.label"
          class="p-4 rounded-lg border border-default"
        >
          <p class="text-xs text-muted">
            {{ item.label }}
          </p>
          <p class="font-mono text-sm mt-1">
            {{ item.value }}
          </p>
        </div>
      </div>

      <p class="text-xs text-muted mt-2">
        Trivy har skannat {{ security.scannedImages }}
        {{ security.scannedImages === 1 ? 'image' : 'images' }}.
        <template v-if="security.lastScannedAt">
          Senaste skanning {{ security.lastScannedAt.slice(0, 16).replace('T', ' ') }} UTC.
        </template>
      </p>

      <div v-if="security.topVulnerabilities.length" class="mt-4 space-y-2">
        <p class="text-xs text-muted">
          Visar de {{ security.topVulnerabilities.length }} allvarligaste av
          {{ securityTotal }} sårbarheterna.
        </p>
        <div
          v-for="(vulnerability, index) in security.topVulnerabilities"
          :key="`${vulnerability.id}-${vulnerability.packageName}-${index}`"
          class="p-3 rounded-lg border border-default"
        >
          <div class="flex flex-wrap items-center gap-2">
            <UBadge
              :color="severityColor(vulnerability.severity)"
              variant="subtle"
              size="xs"
            >
              {{ severityLabels[vulnerability.severity] }}
            </UBadge>
            <a
              v-if="vulnerability.primaryLink"
              :href="vulnerability.primaryLink"
              target="_blank"
              rel="noopener noreferrer"
              class="font-mono text-xs text-primary hover:underline"
            >
              {{ vulnerability.id }}
            </a>
            <span v-else class="font-mono text-xs">{{ vulnerability.id }}</span>
            <span class="text-xs text-muted">
              {{ vulnerability.packageName }}
              {{ vulnerability.installedVersion }}
            </span>
            <span v-if="vulnerability.fixedVersion" class="text-xs text-success">
              &rarr; {{ vulnerability.fixedVersion }}
            </span>
          </div>
          <p v-if="vulnerability.title" class="text-xs text-muted mt-1">
            {{ vulnerability.title }}
          </p>
        </div>
      </div>
    </template>
    <div v-else class="rounded-lg border border-default p-4 text-sm text-muted">
      Ingen Trivy-rapport har hittats för tjänsten ännu.
      Säkerhetskravet i scorecardet kräver en skanning utan kritiska eller höga sårbarheter.
    </div>
  </section>
</template>
