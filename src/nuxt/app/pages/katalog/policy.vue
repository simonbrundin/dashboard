<script setup lang="ts">
import type { PolicyOverview, PolicyViolation } from '#shared/types/policies'

useHead({
  title: 'Policy & compliance | Katalog | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Policy & compliance: Kyvernos policy reports med pass, fail, varningar och avvikelser per resurs.',
    },
  ],
})

const { data, error, status, refresh } = await useFetch<PolicyOverview>('/api/policies', {
  lazy: true,
})

const search = ref('')
const resultFilter = ref('all')
const policyFilter = ref('all')

const violations = computed(() => data.value?.violations ?? [])

const resultOptions = [
  { label: 'Alla avvikelser', value: 'all' },
  { label: 'Fail', value: 'fail' },
  { label: 'Error', value: 'error' },
  { label: 'Warn', value: 'warn' },
]

const policyOptions = computed(() => [
  { label: 'Alla policies', value: 'all' },
  ...[...new Set(violations.value.map(violation => violation.policy))]
    .sort((a, b) => a.localeCompare(b))
    .map(policy => ({ label: policy, value: policy })),
])

const filteredViolations = computed(() => {
  const query = search.value.trim().toLowerCase()
  return violations.value.filter((violation) => {
    if (resultFilter.value !== 'all' && violation.result !== resultFilter.value) return false
    if (policyFilter.value !== 'all' && violation.policy !== policyFilter.value) return false
    if (!query) return true
    return [
      violation.namespace,
      violation.resourceKind,
      violation.resourceName,
      violation.policy,
      violation.rule,
      violation.message,
    ]
      .join(' ')
      .toLowerCase()
      .includes(query)
  })
})

const stats = computed(() => {
  const summary = data.value?.summary
  return [
    { label: 'Rapporter', value: summary?.reports ?? 0, icon: 'i-lucide-file-check' },
    { label: 'Pass', value: summary?.pass ?? 0, icon: 'i-lucide-circle-check' },
    { label: 'Fail', value: summary?.fail ?? 0, icon: 'i-lucide-circle-x' },
    { label: 'Error', value: summary?.error ?? 0, icon: 'i-lucide-circle-alert' },
    { label: 'Warn', value: summary?.warn ?? 0, icon: 'i-lucide-triangle-alert' },
    { label: 'Skip', value: summary?.skip ?? 0, icon: 'i-lucide-circle-minus' },
  ]
})

function resultColor(result: PolicyViolation['result']) {
  if (result === 'error') return 'error'
  if (result === 'fail') return 'error'
  return 'warning'
}
</script>

<template>
  <UDashboardPanel id="katalog-policy">
    <template #header>
      <UDashboardNavbar title="Policy & compliance">
        <template #leading>
          <UButton
            variant="ghost"
            size="sm"
            icon="i-lucide-arrow-left"
            to="/katalog"
            aria-label="Tillbaka till katalogen"
          />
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
        <p class="font-medium">
          Kunde inte läsa policy reports
        </p>
        <p class="text-sm text-muted max-w-xl text-center">
          {{ error.message }}
        </p>
        <p class="text-xs text-muted max-w-xl text-center">
          I prod kräver vyn att dashboardens ClusterRole har läsrätt på
          <code class="text-xs">policyreports.wgpolicyk8s.io</code> (ligger i
          environments/base/cluster-role.yaml).
        </p>
      </div>

      <div v-else class="flex flex-col gap-8">
        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            Policyöversikten läser Kyvernos PolicyReports live från klustret.
            Rapporterna kommer från den bakgrundsskanning Kyverno kör på alla
            resurser – inget sparas i dashboarden.
          </p>
        </div>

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
          <h2 class="text-lg font-medium mb-3">
            Policies
          </h2>
          <p v-if="!data?.policies.length" class="text-sm text-muted">
            Inga policyer rapporterade ännu.
          </p>
          <div v-else class="overflow-x-auto rounded-lg border border-default">
            <table class="w-full text-sm">
              <thead class="bg-elevated/50 text-xs uppercase text-muted">
                <tr>
                  <th class="text-left font-medium px-4 py-3">
                    Policy
                  </th>
                  <th class="text-right font-medium px-4 py-3">
                    Pass
                  </th>
                  <th class="text-right font-medium px-4 py-3">
                    Fail
                  </th>
                  <th class="text-right font-medium px-4 py-3">
                    Warn
                  </th>
                  <th class="text-right font-medium px-4 py-3">
                    Error
                  </th>
                  <th class="text-right font-medium px-4 py-3">
                    Skip
                  </th>
                  <th class="text-right font-medium px-4 py-3">
                    Totalt
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="policy in data?.policies ?? []"
                  :key="policy.policy"
                  class="hover:bg-elevated/30"
                >
                  <td class="px-4 py-2.5 font-medium text-highlighted">
                    {{ policy.policy }}
                  </td>
                  <td class="px-4 py-2.5 text-right text-success">
                    {{ policy.pass }}
                  </td>
                  <td class="px-4 py-2.5 text-right" :class="policy.fail ? 'text-error font-medium' : 'text-muted'">
                    {{ policy.fail }}
                  </td>
                  <td class="px-4 py-2.5 text-right" :class="policy.warn ? 'text-warning font-medium' : 'text-muted'">
                    {{ policy.warn }}
                  </td>
                  <td class="px-4 py-2.5 text-right" :class="policy.error ? 'text-error font-medium' : 'text-muted'">
                    {{ policy.error }}
                  </td>
                  <td class="px-4 py-2.5 text-right text-muted">
                    {{ policy.skip }}
                  </td>
                  <td class="px-4 py-2.5 text-right font-medium">
                    {{ policy.total }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <div class="flex flex-wrap items-end justify-between gap-3 mb-3">
            <div>
              <h2 class="text-lg font-medium">
                Avvikelser
              </h2>
              <p class="text-sm text-muted">
                {{ filteredViolations.length }} av {{ violations.length }} avvikelser.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <UInput
                v-model="search"
                placeholder="Sök resurs, policy, meddelande..."
                icon="i-lucide-search"
                class="w-64"
              />
              <USelect v-model="resultFilter" :items="resultOptions" class="w-40" />
              <USelect v-model="policyFilter" :items="policyOptions" class="w-56" />
            </div>
          </div>

          <p v-if="!filteredViolations.length" class="text-sm text-muted">
            Inga avvikelser matchar filtren.
          </p>

          <div v-else class="space-y-2">
            <div
              v-for="(violation, index) in filteredViolations"
              :key="`${violation.namespace}-${violation.resourceKind}-${violation.resourceName}-${violation.policy}-${index}`"
              class="p-4 rounded-lg border border-default flex flex-col gap-2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2 min-w-0">
                  <UBadge :color="resultColor(violation.result)" variant="subtle" size="xs">
                    {{ violation.result }}
                  </UBadge>
                  <span class="font-medium text-highlighted">
                    {{ violation.policy }}
                  </span>
                  <span class="text-xs text-muted">
                    {{ violation.rule }}
                  </span>
                </div>
                <div class="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <span class="font-mono">{{ violation.namespace }}</span>
                  <span>·</span>
                  <span>{{ violation.resourceKind }} {{ violation.resourceName }}</span>
                </div>
              </div>
              <p v-if="violation.message" class="text-sm text-muted break-words">
                {{ violation.message }}
              </p>
              <div v-if="violation.severity || violation.category" class="flex flex-wrap items-center gap-1.5">
                <UBadge
v-if="violation.severity"
color="neutral"
variant="subtle"
size="xs">
                  Allvar: {{ violation.severity }}
                </UBadge>
                <UBadge
v-if="violation.category"
color="neutral"
variant="subtle"
size="xs">
                  {{ violation.category }}
                </UBadge>
              </div>
            </div>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
