<script setup lang="ts">
import type { TalosUpgradeRun } from '#shared/types/talosUpgrade'
import { currentNode, runAgeMinutes, runProgress } from '#shared/utils/talosUpgradeRun'

const props = defineProps<{
  run: TalosUpgradeRun | null
  busy?: boolean
}>()

const emit = defineEmits<{
  cancel: []
  resume: []
  rollback: [nodeId: string]
}>()

// Färger som färdiga klass-strängar: Tailwind genererar inga klasser ur
// sammansatta namn som `text-${color}`.
const STATUS = {
  running: { label: 'Pågår', color: 'warning', icon: 'i-lucide-loader', iconClass: 'text-warning', boxClass: 'bg-warning/10' },
  completed: { label: 'Klar', color: 'success', icon: 'i-lucide-check-circle', iconClass: 'text-success', boxClass: 'bg-success/10' },
  failed: { label: 'Misslyckades', color: 'error', icon: 'i-lucide-x-circle', iconClass: 'text-error', boxClass: 'bg-error/10' },
  cancelled: { label: 'Avbruten', color: 'neutral', icon: 'i-lucide-ban', iconClass: 'text-muted', boxClass: 'bg-naturals-n2' },
  interrupted: { label: 'Tappade kontrollen', color: 'error', icon: 'i-lucide-plug-zap', iconClass: 'text-error', boxClass: 'bg-error/10' },
} as const

const progress = computed(() => (props.run ? runProgress(props.run) : null))
const current = computed(() => (props.run ? currentNode(props.run) : undefined))
const status = computed(() => (props.run ? STATUS[props.run.status] : null))
const age = computed(() => (props.run ? runAgeMinutes(props.run) : 0))
const failedSteps = computed(() => props.run?.steps.filter(step => step.state === 'failed') ?? [])
const showChecks = ref(false)

function formatTime(iso?: string): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('sv-SE')
}

function shortDate(iso?: string): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('sv-SE', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
</script>

<template>
  <UCard v-if="run && status" :class="run.status === 'failed' || run.status === 'interrupted' ? 'border-error/40' : ''">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <div class="p-2 rounded-lg" :class="status.boxClass">
            <UIcon
              :name="status.icon"
              class="size-5"
              :class="[status.iconClass, run.status === 'running' ? 'animate-spin' : '']"
            />
          </div>
          <div>
            <div class="flex items-center gap-2">
              <span class="font-semibold">
                {{ run.kind === 'kubernetes' ? 'Kubernetes-uppgradering' : 'Talos-uppgradering' }}
                till v{{ run.targetVersion }}
              </span>
              <UBadge :color="status.color" variant="subtle" size="sm">
                {{ status.label }}
              </UBadge>
            </div>
            <p class="text-sm text-muted">
              {{ run.phase }} · startad {{ shortDate(run.startedAt) }} · {{ age }} min
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <UButton
            v-if="run.status === 'running'"
            size="sm"
            color="error"
            variant="outline"
            :loading="busy"
            :disabled="run.cancelRequested"
            @click="emit('cancel')"
          >
            <UIcon name="i-lucide-ban" class="size-4 mr-1" />
            {{ run.cancelRequested ? 'Avbrott begärt' : 'Avbryt efter aktuell nod' }}
          </UButton>
          <UButton
            v-else-if="run.kind === 'talos'"
            size="sm"
            :loading="busy"
            @click="emit('resume')"
          >
            <UIcon name="i-lucide-play" class="size-4 mr-1" />
            Återuppta
          </UButton>
        </div>
      </div>
    </template>

    <div class="space-y-4">
      <!-- Förlopp -->
      <div v-if="progress && progress.total > 0" class="space-y-2">
        <div class="flex items-center justify-between text-sm">
          <span class="text-muted">
            {{ progress.done + progress.skipped }} av {{ progress.total }} noder klara
            <span v-if="progress.failed > 0" class="text-error"> · {{ progress.failed }} misslyckade</span>
          </span>
          <span class="font-mono">{{ progress.percent }} %</span>
        </div>
        <UProgress
          :model-value="progress.percent"
          :max="100"
          :color="progress.failed > 0 ? 'error' : run.status === 'completed' ? 'success' : 'primary'"
          size="sm"
        />
      </div>

      <!-- Aktuell nod -->
      <div
        v-if="current && run.status === 'running'"
        class="flex items-center gap-3 p-3 rounded-lg bg-warning/10 border border-warning/20"
      >
        <UIcon name="i-lucide-cpu" class="size-4 text-warning shrink-0" />
        <div class="text-sm">
          <span class="font-medium">{{ current.nodeId }}</span>
          <span class="text-muted"> ({{ current.ip }}) · v{{ current.fromVersion }} → v{{ current.targetVersion }}</span>
          <p class="text-muted">{{ current.message || 'arbetar' }}</p>
        </div>
      </div>

      <!-- Avbrott begärt -->
      <UAlert
        v-if="run.status === 'running' && run.cancelRequested"
        color="warning"
        variant="subtle"
        icon="i-lucide-ban"
        title="Avbrott begärt"
        description="Noden som arbetar just nu slutförs innan körningen stoppar. Resten lämnas orörda."
      />

      <!-- Fel -->
      <UAlert
        v-if="run.error"
        color="error"
        variant="subtle"
        icon="i-lucide-alert-octagon"
        title="Uppgraderingen stannade"
        :description="run.error"
      />

      <!-- Rollback för noder som misslyckats -->
      <div
        v-for="step in failedSteps"
        :key="step.nodeId"
        class="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-error/10 border border-error/20"
      >
        <div class="text-sm">
          <span class="font-medium">{{ step.nodeId }} misslyckades</span>
          <p class="text-muted">{{ step.error }}</p>
        </div>
        <UButton
          size="sm"
          color="error"
          variant="outline"
          :loading="busy"
          @click="emit('rollback', step.nodeId)"
        >
          <UIcon name="i-lucide-undo-2" class="size-4 mr-1" />
          Rulla tillbaka {{ step.nodeId }}
        </UButton>
      </div>

      <!-- Förkontroller -->
      <div v-if="run.checks.length > 0">
        <UButton
          variant="ghost"
          size="xs"
          @click="showChecks = !showChecks"
        >
          <UIcon :name="showChecks ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" class="size-4 mr-1" />
          Förkontroller ({{ run.checks.filter(c => c.ok).length }}/{{ run.checks.length }} OK)
        </UButton>
        <ul v-if="showChecks" class="mt-2 space-y-1 text-sm">
          <li v-for="check in run.checks" :key="check.name" class="flex items-start gap-2">
            <UIcon
              :name="check.ok ? 'i-lucide-check-circle' : 'i-lucide-x-circle'"
              class="size-4 shrink-0 mt-0.5"
              :class="check.ok ? 'text-success' : 'text-error'"
            />
            <span>
              <span class="font-medium">{{ check.name }}</span>
              <span class="text-muted"> - {{ check.detail }}</span>
            </span>
          </li>
        </ul>
      </div>

      <p class="text-xs text-muted">
        Körningen ligger sparad - sidan kan laddas om utan att förloppet tappas.
        Senast uppdaterad {{ formatTime(run.updatedAt) }}.
      </p>
    </div>
  </UCard>
</template>
