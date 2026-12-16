import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildCatalog,
  isPreviewKustomization,
  normalizeIconName,
  type CatalogKustomization,
  type CatalogSources,
  type GitHubRepositoryInput,
} from '../server/utils/catalog.ts'
import { repoDocsInfoFromTree } from '../server/utils/docs.ts'

function sources(overrides: Partial<CatalogSources> = {}): CatalogSources {
  return {
    generatedAt: '2026-12-15T12:00:00.000Z',
    kustomizations: [],
    gitRepositories: [],
    routes: [],
    deployments: [],
    namespaces: [],
    databases: [],
    repositories: [],
    ...overrides,
  }
}

function kustomization(
  name: string,
  overrides: {
    labels?: Record<string, string>
    annotations?: Record<string, string>
    spec?: CatalogKustomization['spec']
    status?: CatalogKustomization['status']
  } = {},
): CatalogKustomization {
  return {
    metadata: {
      name,
      namespace: 'flux-system',
      labels: overrides.labels,
      annotations: overrides.annotations,
    },
    spec: {
      sourceRef: { kind: 'GitRepository', name },
      ...overrides.spec,
    },
    status: {
      conditions: [{ type: 'Ready', status: 'True' }],
      ...overrides.status,
    },
  }
}

function githubRepo(
  overrides: Partial<GitHubRepositoryInput> & { name: string; fullName: string },
): GitHubRepositoryInput {
  return {
    description: null,
    url: `https://github.com/${overrides.fullName}`,
    private: false,
    archived: false,
    fork: false,
    language: null,
    defaultBranch: 'main',
    owner: overrides.fullName.split('/')[0] ?? null,
    pushedAt: null,
    topics: [],
    homepage: null,
    ...overrides,
  }
}

test('bygger en tjänst av Flux, Kubernetes och GitHub', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('dashboard', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'dashboard' },
          targetNamespace: 'dashboard',
          path: 'environments/production',
        },
        status: {
          lastAppliedRevision: 'main@sha1:abc1234',
          conditions: [{ type: 'Ready', status: 'True' }],
          inventory: {
            entries: [
              { id: 'dashboard_dashboard-app_apps_Deployment' },
              { id: 'dashboard_dashboard-route_gateway.networking.k8s.io_HTTPRoute' },
            ],
          },
          history: [
            { lastReconciled: '2026-12-15T11:50:00Z', lastReconciledStatus: 'ReconciliationSucceeded' },
          ],
        },
      }),
    ],
    gitRepositories: [
      {
        metadata: { name: 'dashboard', namespace: 'flux-system' },
        spec: { url: 'ssh://git@github.com/simonbrundin/dashboard', ref: { branch: 'main' } },
      },
    ],
    routes: [
      { metadata: { name: 'dashboard-route', namespace: 'dashboard' }, spec: { hostnames: ['dashboard.simonbrundin.com'] } },
    ],
    deployments: [
      { metadata: { name: 'dashboard-app', namespace: 'dashboard' }, spec: { replicas: 1 }, status: { readyReplicas: 1 } },
    ],
    repositories: [
      githubRepo({
        name: 'dashboard',
        fullName: 'simonbrundin/dashboard',
        description: 'Dashboard',
        url: 'https://github.com/simonbrundin/dashboard',
        private: true,
        language: 'TypeScript',
        pushedAt: '2026-12-15T10:00:00Z',
        topics: ['dashboard', 'homelab'],
      }),
    ],
  }))

  assert.equal(overview.generatedAt, '2026-12-15T12:00:00.000Z')
  assert.equal(overview.services.length, 1)
  const service = overview.services[0]!
  assert.equal(service.id, 'flux-system/dashboard')
  assert.equal(service.kind, 'Component')
  assert.equal(service.name, 'dashboard')
  assert.equal(service.description, 'Dashboard')
  assert.equal(service.type, 'service')
  assert.equal(service.owner, 'simonbrundin')
  assert.equal(service.lifecycle, 'production')
  assert.equal(service.system, 'apps')
  assert.equal(service.icon, 'i-lucide-box')
  assert.equal(service.tier, null)
  assert.deepEqual(service.tags, ['dashboard', 'homelab'])
  assert.equal(service.namespace, 'dashboard')
  assert.equal(service.kustomization, 'dashboard')
  assert.equal(service.path, 'environments/production')
  assert.equal(service.repo, 'simonbrundin/dashboard')
  assert.equal(service.repoUrl, 'https://github.com/simonbrundin/dashboard')
  assert.equal(service.url, 'https://dashboard.simonbrundin.com')
  assert.equal(service.branch, 'main')
  assert.equal(service.commit, 'abc1234')
  assert.equal(service.status, 'Ready')
  assert.equal(service.healthy, true)
  assert.equal(service.lastReconciled, '2026-12-15T11:50:00Z')
  assert.deepEqual(service.workloads, { deployments: 1, readyReplicas: 1, desiredReplicas: 1 })
  assert.equal(service.previewEnvironments, 0)
  assert.equal(service.language, 'TypeScript')
  assert.equal(service.private, true)
  assert.equal(service.archived, false)
  assert.equal(service.pushedAt, '2026-12-15T10:00:00Z')
  assert.deepEqual(service.dependencies, [])
  assert.deepEqual(service.links.map(link => link.kind), ['repo', 'url'])
  assert.equal(service.links[0]?.url, 'https://github.com/simonbrundin/dashboard')
  assert.equal(service.links[1]?.url, 'https://dashboard.simonbrundin.com')

  assert.deepEqual(overview.repositories, [])
  assert.deepEqual(overview.summary, {
    services: 1,
    healthyServices: 1,
    degradedServices: 0,
    productionServices: 1,
    dependencies: 0,
    repositories: 0,
    owners: 1,
    systems: 1,
  })
})

test('docs-länk genereras när repot har markdown-filer i docs/', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('plan', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'plan' },
          targetNamespace: 'plan',
        },
      }),
    ],
    gitRepositories: [
      {
        metadata: { name: 'plan', namespace: 'flux-system' },
        spec: { url: 'ssh://git@github.com/simonbrundin/plan' },
      },
    ],
    repositories: [
      githubRepo({ name: 'plan', fullName: 'simonbrundin/plan', hasDocs: true }),
    ],
  }))

  const docs = overview.services[0]?.links.find(link => link.kind === 'docs')
  assert.equal(docs?.label, 'Dokumentation')
  assert.equal(docs?.url, '/docs/plan')
})

test('docs-länk utelämnas utan markdown i docs/ och annotation vinner över automatisk länk', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('plan', {
        annotations: {
          'idp.simonbrundin.com/docs': 'https://docs.example.com/plan',
        },
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'plan' },
          targetNamespace: 'plan',
        },
      }),
      kustomization('hitster', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'hitster' },
          targetNamespace: 'hitster',
        },
      }),
    ],
    gitRepositories: [
      {
        metadata: { name: 'plan', namespace: 'flux-system' },
        spec: { url: 'ssh://git@github.com/simonbrundin/plan' },
      },
      {
        metadata: { name: 'hitster', namespace: 'flux-system' },
        spec: { url: 'ssh://git@github.com/simonbrundin/hitster' },
      },
    ],
    repositories: [
      githubRepo({ name: 'plan', fullName: 'simonbrundin/plan', hasDocs: true }),
      githubRepo({ name: 'hitster', fullName: 'simonbrundin/hitster', hasDocs: false }),
    ],
  }))

  const plan = overview.services.find(service => service.name === 'plan')!
  assert.deepEqual(
    plan.links.filter(link => link.kind === 'docs').map(link => link.url),
    ['https://docs.example.com/plan'],
  )

  const hitster = overview.services.find(service => service.name === 'hitster')!
  assert.equal(hitster.links.some(link => link.kind === 'docs'), false)
})

test('runbook-länkar genereras från docs/runbook.md och tjänstespecifik fil vinner', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('homelab', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'homelab' },
          targetNamespace: 'arr-stack',
        },
      }),
      kustomization('jellyfin', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'homelab' },
          targetNamespace: 'arr-stack',
        },
      }),
      kustomization('hitster', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'hitster' },
          targetNamespace: 'hitster',
        },
      }),
      kustomization('bootstrap', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'infrastructure' },
        },
      }),
    ],
    gitRepositories: [
      {
        metadata: { name: 'homelab', namespace: 'flux-system' },
        spec: { url: 'ssh://git@github.com/simonbrundin/homelab' },
      },
      {
        metadata: { name: 'hitster', namespace: 'flux-system' },
        spec: { url: 'ssh://git@github.com/simonbrundin/hitster' },
      },
      {
        metadata: { name: 'infrastructure', namespace: 'flux-system' },
        spec: { url: 'https://github.com/simonbrundin/infrastructure' },
      },
    ],
    repositories: [
      githubRepo({
        name: 'homelab',
        fullName: 'simonbrundin/homelab',
        hasRunbook: true,
        serviceRunbooks: ['jellyfin', 'homelab'],
      }),
      githubRepo({ name: 'hitster', fullName: 'simonbrundin/hitster', hasRunbook: true }),
      githubRepo({
        name: 'infrastructure',
        fullName: 'simonbrundin/infrastructure',
        serviceRunbooks: ['gateway'],
      }),
    ],
  }))

  const runbookUrl = (name: string) =>
    overview.services.find(service => service.name === name)?.links.find(link => link.kind === 'runbook')?.url

  assert.equal(runbookUrl('homelab'), '/docs/homelab/runbook/homelab')
  assert.equal(runbookUrl('jellyfin'), '/docs/homelab/runbook/jellyfin')
  assert.equal(runbookUrl('hitster'), '/docs/hitster/runbook')
  assert.equal(runbookUrl('bootstrap'), undefined)
})

test('runbook-annotation vinner över automatisk runbook', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('plan', {
        annotations: {
          'idp.simonbrundin.com/runbook': 'https://runbook.example.com/plan',
        },
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'plan' },
          targetNamespace: 'plan',
        },
      }),
    ],
    gitRepositories: [
      {
        metadata: { name: 'plan', namespace: 'flux-system' },
        spec: { url: 'https://github.com/simonbrundin/plan' },
      },
    ],
    repositories: [
      githubRepo({ name: 'plan', fullName: 'simonbrundin/plan', hasRunbook: true }),
    ],
  }))

  const runbooks = overview.services[0]!.links.filter(link => link.kind === 'runbook')
  assert.deepEqual(runbooks.map(link => link.url), ['https://runbook.example.com/plan'])
})

test('repoDocsInfoFromTree skiljer dokumentation från runbook', () => {
  const info = (paths: string[]) =>
    repoDocsInfoFromTree(paths.map(path => ({ path, type: 'blob' })))

  assert.deepEqual(info(['docs/runbook.md']), {
    hasDocs: false,
    hasRunbook: true,
    serviceRunbooks: [],
  })
  assert.deepEqual(info(['docs/runbook.md', 'docs/guide.md']), {
    hasDocs: true,
    hasRunbook: true,
    serviceRunbooks: [],
  })
  assert.deepEqual(info(['docs/runbook/jellyfin.md', 'docs/runbook/homelab.mdx']), {
    hasDocs: false,
    hasRunbook: false,
    serviceRunbooks: ['homelab', 'jellyfin'],
  })
  assert.deepEqual(info(['docs/runbook/notes/deep.md']), {
    hasDocs: false,
    hasRunbook: false,
    serviceRunbooks: [],
  })
})

test('annotationer under idp.simonbrundin.com överstyr metadata', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('plan', {
        labels: { 'idp.simonbrundin.com/owner': 'label-owner' },
        annotations: {
          'idp.simonbrundin.com/owner': 'team-plan',
          'idp.simonbrundin.com/system': 'planering',
          'idp.simonbrundin.com/lifecycle': 'experimental',
          'idp.simonbrundin.com/type': 'website',
          'idp.simonbrundin.com/icon': 'rocket',
          'idp.simonbrundin.com/tier': '2',
          'idp.simonbrundin.com/slo': '99,9%',
          'idp.simonbrundin.com/tags': 'internt, viktigt, planning',
          'idp.simonbrundin.com/depends-on': 'zitadel, gateway',
          'idp.simonbrundin.com/docs': 'https://docs.example.com/plan',
          'idp.simonbrundin.com/runbook': 'https://runbook.example.com/plan',
          'idp.simonbrundin.com/description': 'Planeringsverktyget',
        },
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'plan' },
          targetNamespace: 'plan',
          dependsOn: [{ name: 'bootstrap' }],
        },
        status: {
          conditions: [{ type: 'Ready', status: 'True' }],
        },
      }),
    ],
    gitRepositories: [
      {
        metadata: { name: 'plan', namespace: 'flux-system' },
        spec: { url: 'ssh://git@github.com/simonbrundin/plan', ref: { branch: 'main' } },
      },
    ],
    databases: [
      { metadata: { name: 'plan-db', namespace: 'plan' }, spec: { instances: 1 } },
    ],
    repositories: [
      githubRepo({
        name: 'plan',
        fullName: 'simonbrundin/plan',
        description: 'Rust-planerare',
        topics: ['plan', 'planning'],
      }),
    ],
  }))

  const service = overview.services[0]!
  assert.equal(service.owner, 'team-plan')
  assert.equal(service.system, 'planering')
  assert.equal(service.lifecycle, 'experimental')
  assert.equal(service.type, 'website')
  assert.equal(service.icon, 'i-lucide-rocket')
  assert.equal(service.tier, 2)
  assert.equal(service.slo, 99.9)
  assert.equal(service.description, 'Planeringsverktyget')
  assert.deepEqual(service.tags, ['plan', 'planning', 'internt', 'viktigt'])
  assert.deepEqual(service.dependencies, [
    { kind: 'component', name: 'bootstrap', origin: 'flux' },
    { kind: 'component', name: 'zitadel', origin: 'annotation' },
    { kind: 'component', name: 'gateway', origin: 'annotation' },
    {
      kind: 'database',
      name: 'plan-db',
      detail: 'PostgreSQL · 1 instans',
      origin: 'database',
    },
  ])
  assert.equal(service.links.find(link => link.kind === 'docs')?.url, 'https://docs.example.com/plan')
  assert.equal(service.links.find(link => link.kind === 'runbook')?.url, 'https://runbook.example.com/plan')
})

test('slo-annotationen tolkar procent och ignorerar ogiltiga värden', () => {
  const serviceWithSlo = (slo: string | undefined) =>
    buildCatalog(sources({
      kustomizations: [
        kustomization('plan', {
          annotations: slo === undefined ? {} : { 'idp.simonbrundin.com/slo': slo },
        }),
      ],
    })).services[0]!

  assert.equal(serviceWithSlo('99.95').slo, 99.95)
  assert.equal(serviceWithSlo('99,9%').slo, 99.9)
  assert.equal(serviceWithSlo('99.9 %').slo, 99.9)
  assert.equal(serviceWithSlo('0').slo, null)
  assert.equal(serviceWithSlo('100').slo, null)
  assert.equal(serviceWithSlo('abc').slo, null)
  assert.equal(serviceWithSlo(undefined).slo, null)
})

test('plattformskustomizationer blir platform och tar inte med kluster-workloads', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('bootstrap', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'flux-system' },
          path: 'infrastructure-flux/operators',
        },
      }),
      kustomization('flux-system', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'flux-system' },
          path: 'infrastructure-flux',
        },
      }),
      kustomization('plan', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'plan' },
          targetNamespace: 'plan',
          path: 'environments/prod',
        },
      }),
      kustomization('plan-preview', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'plan-previews' },
          path: 'environments/pr',
        },
      }),
    ],
    gitRepositories: [
      {
        metadata: { name: 'flux-system', namespace: 'flux-system' },
        spec: { url: 'https://github.com/simonbrundin/infrastructure' },
      },
      {
        metadata: { name: 'plan', namespace: 'flux-system' },
        spec: { url: 'ssh://git@github.com/simonbrundin/plan', ref: { branch: 'main' } },
      },
      {
        metadata: { name: 'plan-previews', namespace: 'flux-system' },
        spec: { url: 'https://github.com/simonbrundin/plan', ref: { branch: 'previews' } },
      },
    ],
    deployments: [
      { metadata: { name: 'flux-controller', namespace: 'flux-system' }, spec: { replicas: 1 }, status: { readyReplicas: 1 } },
    ],
    namespaces: [
      { metadata: { name: 'flux-system' } },
      { metadata: { name: 'plan-pr-142' } },
      { metadata: { name: 'plan-pr-143' } },
    ],
  }))

  assert.deepEqual(overview.services.map(service => service.name), ['bootstrap', 'plan'])

  const bootstrap = overview.services.find(service => service.name === 'bootstrap')!
  assert.equal(bootstrap.type, 'platform')
  assert.equal(bootstrap.icon, 'i-lucide-server')
  assert.equal(bootstrap.system, 'platform')
  assert.equal(bootstrap.owner, 'platform')
  assert.equal(bootstrap.path, 'infrastructure-flux/operators')
  assert.equal(bootstrap.healthy, true)
  assert.equal(bootstrap.workloads, null)

  const plan = overview.services.find(service => service.name === 'plan')!
  assert.equal(plan.icon, 'i-lucide-box')
  assert.equal(plan.previewEnvironments, 2)
})

test('dåliga replikor eller icke-Ready Flux gör tjänsten degraderad', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('foodflow', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'foodflow' },
          targetNamespace: 'foodflow',
        },
        status: {
          conditions: [{ type: 'Ready', status: 'True' }],
          inventory: { entries: [{ id: 'foodflow_foodflow-app_apps_Deployment' }] },
        },
      }),
      kustomization('hitster', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'hitster' },
          targetNamespace: 'hitster',
        },
        status: {
          conditions: [{ type: 'Ready', status: 'False' }],
          inventory: { entries: [{ id: 'hitster_hitster-app_apps_Deployment' }] },
        },
      }),
    ],
    deployments: [
      { metadata: { name: 'foodflow-app', namespace: 'foodflow' }, spec: { replicas: 1 }, status: { readyReplicas: 0 } },
      { metadata: { name: 'hitster-app', namespace: 'hitster' }, spec: { replicas: 1 }, status: { readyReplicas: 1 } },
    ],
  }))

  assert.equal(overview.services.length, 2)
  const foodflow = overview.services.find(service => service.name === 'foodflow')!
  assert.equal(foodflow.status, 'Ready')
  assert.equal(foodflow.healthy, false)
  assert.deepEqual(foodflow.workloads, { deployments: 1, readyReplicas: 0, desiredReplicas: 1 })

  const hitster = overview.services.find(service => service.name === 'hitster')!
  assert.equal(hitster.status, 'NotReady')
  assert.equal(hitster.healthy, false)

  assert.equal(overview.summary.healthyServices, 0)
  assert.equal(overview.summary.degradedServices, 2)
})

test('repon som inte deployas blir komponenter i katalogen', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('dashboard', {
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'dashboard' },
          targetNamespace: 'dashboard',
        },
      }),
    ],
    gitRepositories: [
      {
        metadata: { name: 'dashboard', namespace: 'flux-system' },
        spec: { url: 'ssh://git@github.com/simonbrundin/dashboard' },
      },
    ],
    repositories: [
      githubRepo({
        name: 'dashboard',
        fullName: 'simonbrundin/dashboard',
        pushedAt: '2026-12-15T10:00:00Z',
      }),
      githubRepo({
        name: 'dotfiles',
        fullName: 'simonbrundin/dotfiles',
        description: 'Mina dotfiles',
        language: 'Shell',
        pushedAt: '2026-12-14T00:00:00Z',
        topics: ['dotfiles'],
        homepage: 'https://example.com/dotfiles',
      }),
      githubRepo({
        name: 'agents',
        fullName: 'simonbrundin/agents',
        archived: true,
        pushedAt: '2025-01-01T00:00:00Z',
      }),
    ],
  }))

  assert.equal(overview.services.length, 1)
  assert.deepEqual(overview.repositories.map(repository => repository.name), ['dotfiles', 'agents'])

  const dotfiles = overview.repositories[0]!
  assert.equal(dotfiles.kind, 'Component')
  assert.equal(dotfiles.type, 'other')
  assert.equal(dotfiles.owner, 'simonbrundin')
  assert.equal(dotfiles.lifecycle, 'experimental')
  assert.equal(dotfiles.system, 'repos')
  assert.equal(dotfiles.icon, 'i-lucide-folder-git-2')
  assert.equal(dotfiles.repo, 'simonbrundin/dotfiles')
  assert.deepEqual(dotfiles.tags, ['dotfiles'])
  assert.deepEqual(dotfiles.links.map(link => link.kind), ['repo', 'homepage'])

  const agents = overview.repositories[1]!
  assert.equal(agents.lifecycle, 'deprecated')

  assert.equal(overview.summary.repositories, 2)
  assert.equal(overview.summary.owners, 1)
})

test('ikonnamn normaliseras till Iconify-namn', () => {
  assert.equal(normalizeIconName('rocket'), 'i-lucide-rocket')
  assert.equal(normalizeIconName('layout-dashboard'), 'i-lucide-layout-dashboard')
  assert.equal(normalizeIconName('i-lucide-rocket'), 'i-lucide-rocket')
  assert.equal(normalizeIconName('lucide:rocket'), 'lucide:rocket')
  assert.equal(normalizeIconName('simple-icons:github'), 'simple-icons:github')
  assert.equal(
    normalizeIconName('material-symbols:rocket'),
    'material-symbols:rocket',
  )
  assert.equal(normalizeIconName('  '), null)
  assert.equal(normalizeIconName(undefined), null)
  assert.equal(normalizeIconName('inte en ikon!'), null)
  assert.equal(normalizeIconName('lucide:'), null)
  assert.equal(normalizeIconName('lucide:rocket:extra'), null)
})

test('ikon-overrides från dashboardens databas vinner över annotation och standard', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('dashboard', {
        annotations: { 'idp.simonbrundin.com/icon': 'database' },
        spec: {
          sourceRef: { kind: 'GitRepository', name: 'dashboard' },
          targetNamespace: 'dashboard',
        },
      }),
    ],
    gitRepositories: [
      {
        metadata: { name: 'dashboard', namespace: 'flux-system' },
        spec: { url: 'ssh://git@github.com/simonbrundin/dashboard' },
      },
    ],
    repositories: [
      githubRepo({ name: 'dotfiles', fullName: 'simonbrundin/dotfiles' }),
    ],
    iconOverrides: {
      'flux-system/dashboard': 'i-lucide-rocket',
      'repository:simonbrundin/dotfiles': 'i-simple-icons-github',
    },
  }))

  assert.equal(overview.services[0]?.icon, 'i-lucide-rocket')
  assert.equal(overview.repositories[0]?.icon, 'i-simple-icons-github')
})

test('preview-kustomizationer känns igen på namn, path eller branch', () => {
  assert.equal(isPreviewKustomization(kustomization('plan-preview')), true)
  assert.equal(isPreviewKustomization(kustomization('plan-previews')), true)
  assert.equal(
    isPreviewKustomization(kustomization('plan', { spec: { path: 'environments/pr' } })),
    true,
  )
  assert.equal(
    isPreviewKustomization(kustomization('plan', { spec: { path: 'environments/prod' } }), {
      metadata: { name: 'plan', namespace: 'flux-system' },
      spec: { url: 'https://github.com/simonbrundin/plan', ref: { branch: 'previews' } },
    }),
    true,
  )
  assert.equal(
    isPreviewKustomization(kustomization('plan', { spec: { path: 'environments/prod' } }), {
      metadata: { name: 'plan', namespace: 'flux-system' },
      spec: { url: 'https://github.com/simonbrundin/plan', ref: { branch: 'main' } },
    }),
    false,
  )
})


test('sakerhetssammanfattningen foljer workload-namespaces', () => {
  const overview = buildCatalog(sources({
    kustomizations: [
      kustomization('dashboard', {
        spec: { sourceRef: { kind: 'GitRepository', name: 'dashboard' }, targetNamespace: 'dashboard' },
        status: {
          conditions: [{ type: 'Ready', status: 'True' }],
          inventory: { entries: [
            { id: 'dashboard_dashboard-app_apps_Deployment' },
          ] },
        },
      }),
      kustomization('api', {
        spec: { sourceRef: { kind: 'GitRepository', name: 'api' }, targetNamespace: 'api' },
        status: { conditions: [{ type: 'Ready', status: 'True' }] },
      }),
    ],
    vulnerabilityReports: [
      { metadata: { namespace: 'dashboard' }, report: { artifact: { repository: 'app', digest: 'sha256:d' }, summary: { highCount: 1, mediumCount: 2 }, vulnerabilities: [{ vulnerabilityID: 'CVE-1', severity: 'HIGH', resource: 'lib', installedVersion: '1', fixedVersion: '2' }] } },
      { metadata: { namespace: 'api' }, report: { artifact: { repository: 'api', digest: 'sha256:a' }, summary: { highCount: 1 } } },
    ],
  }))

  const dashboard = overview.services.find(service => service.name === 'dashboard')
  assert.ok(dashboard)
  assert.equal(dashboard.security?.scannedImages, 1)
  assert.deepEqual(
    [dashboard.security?.critical, dashboard.security?.high, dashboard.security?.medium],
    [0, 1, 2],
  )
  assert.equal(dashboard.security?.topVulnerabilities[0]?.id, 'CVE-1')
  const api = overview.services.find(service => service.name === 'api')
  assert.equal(api?.security?.high, 1)
})
