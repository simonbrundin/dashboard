<script setup lang="ts">
import type {
  GoldenPathPreview,
  GoldenPathResult,
} from '#shared/types/goldenPath'
import { defaultServiceDomain } from '#shared/utils/goldenPath'

useHead({
  title: 'Skapa tjänst | Katalog | Dashboard',
  meta: [
    {
      name: 'description',
      content:
        'Skapa en ny tjänst från repo-template: nytt repo, Crossplane App och Flux-kustomization via PR.',
    },
  ],
})

const toast = useToast()

const form = reactive({
  name: '',
  description: '',
  domain: '',
  tier: '3',
  visibility: 'private',
  oidc: false,
  oidcClientId: '',
  publicPaths: '',
})

const tierOptions = [
  { label: 'Tier 1 - kritisk', value: '1' },
  { label: 'Tier 2 - viktig', value: '2' },
  { label: 'Tier 3 - stödjande', value: '3' },
  { label: 'Tier 4', value: '4' },
  { label: 'Tier 5', value: '5' },
]

const visibilityOptions = [
  { label: 'Privat GitHub-repo', value: 'private' },
  { label: 'Publik GitHub-repo', value: 'public' },
]

const preview = ref<GoldenPathPreview | null>(null)
const result = ref<GoldenPathResult | null>(null)
const previewPending = ref(false)
const createPending = ref(false)
const confirmOpen = ref(false)
const error = ref<string | null>(null)

const domainPlaceholder = computed(() => {
  const name = form.name.trim()
  return name ? defaultServiceDomain(name) : 'app.simonbrundin.com'
})

const busy = computed(() => previewPending.value || createPending.value)
const formLocked = computed(() => busy.value || result.value !== null)

const confirmDescription = computed(() =>
  preview.value
    ? `Skapar repot ${preview.value.repo} och öppnar en PR i infrastructure. PR:en deployar inget förrän du mergar den.`
    : undefined,
)

watch(form, () => {
  preview.value = null
  result.value = null
  error.value = null
})

function errorMessage(value: unknown): string {
  const err = value as {
    data?: { message?: string; statusMessage?: string }
    message?: string
  }
  return err.data?.message ?? err.data?.statusMessage ?? err.message ?? 'Okänt fel'
}

function payload() {
  return {
    name: form.name,
    description: form.description,
    domain: form.domain,
    tier: form.tier,
    private: form.visibility === 'private',
    oidc: form.oidc,
    oidcClientId: form.oidc ? form.oidcClientId : '',
    publicPaths: form.oidc ? form.publicPaths : '',
  }
}

async function runPreview() {
  if (busy.value) return
  previewPending.value = true
  error.value = null
  preview.value = null
  result.value = null
  try {
    preview.value = await $fetch<GoldenPathPreview>(
      '/api/catalog/golden-path/preview',
      { method: 'POST', body: payload() },
    )
  } catch (value: unknown) {
    error.value = errorMessage(value)
  } finally {
    previewPending.value = false
  }
}

function openConfirm() {
  if (!preview.value || busy.value) return
  confirmOpen.value = true
}

function closeConfirm(open: boolean) {
  if (!open && !createPending.value) confirmOpen.value = false
}

async function runCreate() {
  if (busy.value) return
  createPending.value = true
  error.value = null
  try {
    const created = await $fetch<GoldenPathResult>('/api/catalog/golden-path', {
      method: 'POST',
      body: payload(),
    })
    result.value = created
    preview.value = null
    confirmOpen.value = false
    toast.add({
      title: 'Tjänsten skapad',
      description: created.message,
      color: 'success',
    })
  } catch (value: unknown) {
    confirmOpen.value = false
    error.value = errorMessage(value)
    toast.add({
      title: 'Kunde inte skapa tjänsten',
      description: error.value,
      color: 'error',
    })
  } finally {
    createPending.value = false
  }
}

function resetForm() {
  form.name = ''
  form.description = ''
  form.domain = ''
  form.tier = '3'
  form.visibility = 'private'
  form.oidc = false
  form.oidcClientId = ''
  form.publicPaths = ''
  preview.value = null
  result.value = null
  error.value = null
}
</script>

<template>
  <UDashboardPanel id="katalog-skapa">
    <template #header>
      <UDashboardNavbar title="Skapa tjänst">
        <template #leading>
          <UButton
            variant="ghost"
            size="sm"
            icon="i-lucide-arrow-left"
            to="/katalog"
            aria-label="Tillbaka till katalogen"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-3xl p-4 sm:p-6 space-y-6">
        <div v-if="result" class="rounded-lg border border-default p-4 space-y-3">
          <div class="flex items-start gap-2">
            <UIcon name="i-lucide-circle-check" class="size-5 text-success shrink-0 mt-0.5" />
            <p class="font-medium text-highlighted">
              {{ result.message }}
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <UButton
              :to="result.repoUrl"
              target="_blank"
              size="sm"
              variant="subtle"
              color="neutral"
              icon="i-simple-icons-github"
            >
              Öppna repot
            </UButton>
            <UButton
              :to="result.infrastructure.url"
              target="_blank"
              size="sm"
              variant="subtle"
              color="neutral"
              icon="i-lucide-git-pull-request"
            >
              PR #{{ result.infrastructure.prNumber }} i infrastructure
            </UButton>
          </div>
          <ol class="list-decimal space-y-1 pl-5 text-sm text-muted">
            <li v-for="(step, index) in result.nextSteps" :key="index">
              {{ step }}
            </li>
          </ol>
          <UButton
            variant="outline"
            color="neutral"
            size="sm"
            @click="resetForm"
          >
            Skapa en till
          </UButton>
        </div>

        <div class="rounded-lg border border-default p-4 text-sm leading-6">
          <p class="text-muted">
            Skapar ett nytt repo från mallen <code>repo-template</code> (Nuxt + Rust API +
            PostgreSQL via Crossplane App) och öppnar en PR i <code>infrastructure</code> som
            lägger till Flux-kustomizationen. Repot skapas direkt på GitHub; inget deployas
            förrän PR:en mergas. Databasbackup med samma R2-nyckel som övriga appar ingår;
            Zitadel-skydd och publika undantag kan väljas nedan (Zitadel-klienten och
            SOPS-hemligheten skapas manuellt).
          </p>
        </div>

        <div v-if="error" class="flex items-start gap-2 p-3 rounded-lg border border-error/40 bg-error/10 text-sm">
          <UIcon name="i-lucide-circle-x" class="size-4 text-error shrink-0 mt-0.5" />
          <span>{{ error }}</span>
        </div>
        <form v-if="!result" class="space-y-5" @submit.prevent="runPreview">
          <UFormField
            label="Tjänstenamn"
            required
            help="Blir repo, namespace och Flux-kustomization. Gemener, siffror och bindestreck."
          >
            <UInput
              v-model="form.name"
              class="w-full"
              placeholder="t.ex. kaffekalkyl"
              :disabled="formLocked"
            />
          </UFormField>

          <UFormField label="Beskrivning" help="Visas i katalogen och i Flux-kustomizationen.">
            <UTextarea
              v-model="form.description"
              class="w-full"
              :rows="2"
              placeholder="Vad gör tjänsten?"
              :disabled="formLocked"
            />
          </UFormField>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <UFormField label="Domän" :help="`Tomt = ${domainPlaceholder}`">
              <UInput
                v-model="form.domain"
                class="w-full"
                :placeholder="domainPlaceholder"
                :disabled="formLocked"
              />
            </UFormField>
            <UFormField label="Tier">
              <USelect
                v-model="form.tier"
                :items="tierOptions"
                class="w-full"
                :disabled="formLocked"
              />
            </UFormField>
          </div>

          <UFormField label="Synlighet">
            <USelect
              v-model="form.visibility"
              :items="visibilityOptions"
              class="w-full"
              :disabled="formLocked"
            />
          </UFormField>

          <div class="rounded-lg border border-default p-4 space-y-4">
            <div class="space-y-1">
              <UCheckbox
                v-model="form.oidc"
                label="Skydda domänen med Zitadel (OIDC)"
                :disabled="formLocked"
              />
              <p class="text-xs text-muted">
                Av = hela domänen är publik. På = hela domänen kräver inloggning, med
                valfria publika undantag.
              </p>
            </div>
            <template v-if="form.oidc">
              <UFormField
                label="Zitadel clientID"
                required
                help="Numeriskt klient-id från Zitadels OIDC-app. Skapa klienten med redirect URL https://<domän>/oauth2/callback först."
              >
                <UInput
                  v-model="form.oidcClientId"
                  class="w-full"
                  placeholder="t.ex. 404080202956671959"
                  inputmode="numeric"
                  :disabled="formLocked"
                />
              </UFormField>
              <UFormField
                label="Publika undantag"
                help="En sökväg per rad, t.ex. /publik. Tomt = hela domänen kräver inloggning. /_nuxt, /fonts, /images och /favicon.ico görs alltid publika."
              >
                <UTextarea
                  v-model="form.publicPaths"
                  class="w-full"
                  :rows="3"
                  placeholder="/publik"
                  :disabled="formLocked"
                />
              </UFormField>
            </template>
          </div>

          <div class="flex flex-wrap items-center gap-3">
            <UButton
              type="submit"
              icon="i-lucide-eye"
              color="neutral"
              variant="subtle"
              :loading="previewPending"
              :disabled="!form.name.trim() || busy"
            >
              Förhandsgranska
            </UButton>
            <UButton
              icon="i-lucide-git-pull-request"
              :disabled="!preview || busy"
              @click="openConfirm"
            >
              Skapa tjänst
            </UButton>
            <span v-if="!preview" class="text-xs text-muted">
              Förhandsgranska först - knappen låses upp när planen är beräknad.
            </span>
          </div>
        </form>

        <section v-if="preview" class="space-y-4">
          <div class="rounded-lg border border-default p-4 text-sm space-y-2">
            <p class="font-medium text-highlighted">
              Förhandsvisning: {{ preview.name }}
            </p>
            <p class="text-muted">
              Repo: <code>{{ preview.repo }}</code>
              · domän <code>{{ preview.domain }}</code>
              · tier {{ preview.tier }}
              · {{ preview.private ? 'privat' : 'publikt' }}
              · {{ preview.oidc ? 'Zitadel-skyddad' : 'publik (ingen OIDC)' }}
            </p>
            <p v-if="preview.oidc" class="text-muted">
              clientID <code>{{ preview.oidc.clientID }}</code>
              · Secret <code>{{ preview.oidc.clientSecretName }}</code>
              <template v-if="preview.oidc.publicPaths.length">
                · publika undantag <code>{{ preview.oidc.publicPaths.join(', ') }}</code>
              </template>
            </p>
            <div v-if="preview.description" class="text-muted">
              {{ preview.description }}
            </div>
          </div>

          <div class="rounded-lg border border-default p-4 space-y-2">
            <h2 class="text-sm font-medium">
              Nya repot ({{ preview.repoFiles.length }} filer ändras eller läggs till)
            </h2>
            <ul class="text-xs text-muted space-y-1 max-h-64 overflow-y-auto">
              <li v-for="file in preview.repoFiles" :key="file.path" class="flex items-center gap-2">
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{ file.action === 'rewrite' ? 'byter namn' : file.action === 'add' ? 'ny fil' : 'uppdateras' }}
                </UBadge>
                <code class="truncate">{{ file.path }}</code>
              </li>
            </ul>
          </div>

          <div class="rounded-lg border border-default p-4 space-y-2">
            <h2 class="text-sm font-medium">
              Infrastructure ({{ preview.infrastructureFiles.length }} filer, en PR)
            </h2>
            <div
              v-for="file in preview.infrastructureFiles"
              :key="file.path"
              class="rounded-lg border border-default overflow-hidden"
            >
              <div class="flex items-center justify-between gap-2 p-2 text-xs">
                <code class="truncate">{{ file.path }}</code>
                <UBadge color="neutral" variant="subtle" size="xs">
                  {{ file.action === 'create' ? 'ny fil' : 'uppdateras' }}
                </UBadge>
              </div>
              <pre class="p-3 text-xs overflow-x-auto max-h-64 overflow-y-auto border-t border-default">{{ file.content }}</pre>
            </div>
          </div>

          <div class="rounded-lg border border-default p-4 text-sm space-y-2">
            <h2 class="text-sm font-medium">
              Nästa steg
            </h2>
            <ol class="list-decimal space-y-1 pl-5 text-muted">
              <li v-for="(step, index) in preview.nextSteps" :key="index">
                {{ step }}
              </li>
            </ol>
          </div>
        </section>

        <UModal
          :open="confirmOpen"
          title="Skapa tjänsten?"
          :description="confirmDescription"
          @update:open="closeConfirm"
        >
          <template #footer>
            <div class="flex justify-end gap-2 w-full">
              <UButton
                color="neutral"
                variant="ghost"
                :disabled="createPending"
                @click="confirmOpen = false"
              >
                Avbryt
              </UButton>
              <UButton
                icon="i-lucide-plus"
                :loading="createPending"
                @click="runCreate"
              >
                Skapa repo och öppna PR
              </UButton>
            </div>
          </template>
        </UModal>
      </div>
    </template>
  </UDashboardPanel>
</template>
