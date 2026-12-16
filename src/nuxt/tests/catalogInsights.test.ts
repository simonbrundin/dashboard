import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  CatalogOverview,
  CatalogRepository,
  CatalogService,
} from '../shared/types/catalog.ts'
import {
  buildDependencyGraph,
  buildOwnership,
  buildRunbookReport,
  buildScorecard,
  buildServiceDetail,
  catalogComponentPath,
  dependencyGraphToMermaid,
  findDependencyTarget,
  graphDependencies,
} from '../shared/utils/catalogInsights.ts'

function service(
  overrides: Partial<CatalogService> & { name: string },
): CatalogService {
  return {
    id: `flux-system/${overrides.name}`,
    kind: 'Component',
    description: null,
    type: 'service',
    owner: 'simonbrundin',
    lifecycle: 'production',
    system: 'apps',
    tier: null,
    slo: null,
    tags: [],
    links: [],
    dependencies: [],
    icon: 'i-lucide-box',
    namespace: overrides.name,
    kustomization: overrides.name,
    path: 'environments/production',
    repo: null,
    repoUrl: null,
    url: null,
    branch: 'main',
    commit: 'abc1234',
    status: 'Ready',
    healthy: true,
    lastReconciled: null,
    history: [],
    workloads: null,
    security: null,
    previewEnvironments: 0,
    language: null,
    private: false,
    archived: false,
    pushedAt: null,
    ...overrides,
  }
}

function repository(
  overrides: Partial<CatalogRepository> & { name: string },
): CatalogRepository {
  return {
    id: `repository:simonbrundin/${overrides.name}`,
    kind: 'Component',
    description: null,
    type: 'other',
    owner: 'simonbrundin',
    lifecycle: 'experimental',
    system: 'repos',
    icon: 'i-lucide-folder-git-2',
    tags: [],
    links: [],
    repo: `simonbrundin/${overrides.name}`,
    repoUrl: `https://github.com/simonbrundin/${overrides.name}`,
    language: null,
    private: false,
    archived: false,
    pushedAt: null,
    ...overrides,
  }
}

function overview(
  services: CatalogService[] = [],
  repositories: CatalogRepository[] = [],
): CatalogOverview {
  return {
    generatedAt: '2026-12-15T12:00:00.000Z',
    summary: {
      services: services.length,
      healthyServices: services.filter(s => s.healthy).length,
      degradedServices: services.filter(s => !s.healthy).length,
      productionServices: services.filter(s => s.lifecycle === 'production').length,
      dependencies: services.reduce((total, s) => total + s.dependencies.length, 0),
      repositories: repositories.length,
      owners: new Set([...services, ...repositories].map(c => c.owner)).size,
      systems: new Set([...services, ...repositories].map(c => c.system)).size,
    },
    services,
    repositories,
  }
}

test('scorecard poängsätter sju IDP-krav och sorterar sämst först', () => {
  const complete = service({
    name: 'komplett',
    description: 'En komplett tjänst',
    tier: 1,
    healthy: true,
    repo: 'simonbrundin/komplett',
    security: { scannedImages: 1, critical: 0, high: 0, medium: 2, low: 5, unknown: 0, lastScannedAt: '2026-12-16T10:00:00Z', topVulnerabilities: [] },
    links: [
      { kind: 'repo', label: 'GitHub-repo', url: 'https://github.com/simonbrundin/komplett' },
      { kind: 'docs', label: 'Dokumentation', url: 'https://docs.example.com/komplett' },
      { kind: 'runbook', label: 'Runbook', url: 'https://runbook.example.com/komplett' },
    ],
  })
  const broken = service({
    name: 'trasig',
    owner: 'unknown',
    description: null,
    tier: null,
    healthy: false,
    repo: null,
    links: [],
  })

  const scorecard = buildScorecard(overview([complete, broken]))

  assert.equal(scorecard.entries.length, 2)
  assert.equal(scorecard.entries[0]?.name, 'trasig')
  assert.equal(scorecard.entries[0]?.score, 0)
  assert.equal(scorecard.entries[0]?.total, 8)
  assert.equal(scorecard.entries[0]?.percentage, 0)
  assert.equal(scorecard.entries[0]?.checks.every(check => !check.passed), true)

  assert.equal(scorecard.entries[1]?.name, 'komplett')
  assert.equal(scorecard.entries[1]?.percentage, 100)
  assert.equal(scorecard.entries[1]?.checks.every(check => check.passed), true)

  assert.equal(scorecard.summary.services, 2)
  assert.equal(scorecard.summary.averagePercentage, 50)
  assert.equal(scorecard.summary.perfect, 1)
  assert.equal(scorecard.summary.needsAttention, 1)

  const ownerCheck = scorecard.summary.byCheck.find(check => check.id === 'owner')
  assert.deepEqual(ownerCheck, {
    id: 'owner',
    label: 'Ägare',
    passed: 1,
    total: 2,
    percentage: 50,
  })
  assert.equal(scorecard.summary.byCheck.length, 8)
})

test('scorecard hanterar en tom katalog', () => {
  const scorecard = buildScorecard(overview())
  assert.deepEqual(scorecard.entries, [])
  assert.equal(scorecard.summary.averagePercentage, null)
  assert.equal(scorecard.summary.services, 0)
  assert.equal(scorecard.summary.byCheck.every(check => check.percentage === null), true)
})

test('ägarskapet grupperar tjänster och repon per ägare', () => {
  const ownership = buildOwnership(overview(
    [
      service({
        name: 'alpha',
        owner: 'team-a',
        healthy: true,
        links: [
          { kind: 'docs', label: 'Dokumentation', url: 'https://docs.example.com/alpha' },
          { kind: 'runbook', label: 'Runbook', url: 'https://runbook.example.com/alpha' },
        ],
      }),
      service({
        name: 'beta',
        owner: 'team-a',
        healthy: false,
        tier: 2,
      }),
      service({
        name: 'gamma',
        owner: 'team-b',
        healthy: true,
        lifecycle: 'deprecated',
      }),
      service({
        name: 'okänd-tjänst',
        owner: '',
        healthy: true,
      }),
    ],
    [
      repository({ name: 'dotfiles', owner: 'simonbrundin' }),
      repository({ name: 'labb', owner: 'team-b' }),
    ],
  ))

  assert.equal(ownership.summary.owners, 4)
  assert.equal(ownership.summary.components, 6)
  assert.equal(ownership.summary.unowned, 1)

  const teamA = ownership.groups.find(group => group.owner === 'team-a')
  assert.ok(teamA)
  assert.equal(teamA.services, 2)
  assert.equal(teamA.healthyServices, 1)
  assert.equal(teamA.degradedServices, 1)
  assert.equal(teamA.production, 2)
  assert.equal(teamA.docs, 1)
  assert.equal(teamA.runbooks, 1)
  assert.deepEqual(teamA.components.map(component => component.name), ['alpha', 'beta'])

  const unowned = ownership.groups.find(group => group.owner === 'okänd')
  assert.ok(unowned)
  assert.equal(unowned.components[0]?.name, 'okänd-tjänst')

  // Tjänster sorteras före repon inom samma ägare.
  const teamB = ownership.groups.find(group => group.owner === 'team-b')
  assert.ok(teamB)
  assert.deepEqual(teamB.components.map(component => component.kind), ['service', 'repository'])
  assert.equal(teamB.components[1]?.healthy, null)
  assert.equal(teamB.components[1]?.tier, null)
})

test('runbookrapporten skiljer på runbook, docs och saknade länkar', () => {
  const report = buildRunbookReport(overview([
    service({
      name: 'alpha',
      links: [
        { kind: 'docs', label: 'Dokumentation', url: 'https://docs.example.com/alpha' },
        { kind: 'runbook', label: 'Runbook', url: 'https://runbook.example.com/alpha' },
      ],
    }),
    service({
      name: 'beta',
      links: [
        { kind: 'docs', label: 'Dokumentation', url: 'https://docs.example.com/beta' },
      ],
    }),
    service({ name: 'gamma' }),
  ]))

  assert.deepEqual(report.runbooks.map(entry => entry.serviceName), ['alpha'])
  assert.deepEqual(
    report.missingRunbooks.map(entry => [entry.serviceName, entry.docsUrl]),
    [
      ['beta', 'https://docs.example.com/beta'],
      ['gamma', null],
    ],
  )
  assert.deepEqual(report.docs.map(entry => entry.serviceName), ['alpha', 'beta'])
  assert.deepEqual(report.missingDocs.map(entry => entry.serviceName), ['gamma'])
})

test('beroendegrafen löser tjänster, databaser och externa beroenden', () => {
  const gateway = service({
    name: 'gateway',
    id: 'flux-system/gateway',
    dependencies: [
      { kind: 'component', name: 'bootstrap' },
      { kind: 'database', name: 'gateway-db', detail: 'PostgreSQL · 1 instans' },
    ],
  })
  const plan = service({
    name: 'plan',
    id: 'flux-system/plan',
    dependencies: [
      { kind: 'component', name: 'gateway' },
      { kind: 'component', name: 'plan' },
      { kind: 'database', name: 'gateway-db' },
    ],
  })

  const graph = buildDependencyGraph(overview([gateway, plan]))
  assert.deepEqual(
    graph.nodes.map(node => [node.kind, node.label]),
    [
      ['service', 'gateway'],
      ['service', 'plan'],
      ['database', 'gateway-db'],
      ['external', 'bootstrap'],
    ],
  )
  assert.deepEqual(
    graph.edges.map(edge => [edge.from, edge.to, edge.kind]),
    [
      ['flux-system/gateway', 'database:gateway-db', 'database'],
      ['flux-system/gateway', 'external:bootstrap', 'component'],
      ['flux-system/plan', 'flux-system/gateway', 'component'],
      ['flux-system/plan', 'database:gateway-db', 'database'],
    ],
  )

  const mermaid = dependencyGraphToMermaid(graph)
  assert.match(mermaid, /^flowchart LR/m)
  assert.match(mermaid, /n0\["gateway"\]/)
  assert.match(mermaid, /n2\[\("gateway-db"\)\]/)
  assert.match(mermaid, /n3\(\["bootstrap"\]\)/)
  assert.match(mermaid, /n1 --> n0/)
  assert.doesNotMatch(mermaid, /n1 --> n1/)
})

test('beroendegrafen markerar degraderade tjänster i Mermaid', () => {
  const graph = buildDependencyGraph(overview([
    service({ name: 'trasig', healthy: false }),
  ]))
  const mermaid = dependencyGraphToMermaid(graph)
  assert.match(mermaid, /\["trasig · degraderad"\]/)
})

test('flux-ordning (dependsOn) filtreras bort ur beroendegrafen', () => {
  const plan = service({
    name: 'plan',
    dependencies: [
      { kind: 'component', name: 'bootstrap', origin: 'flux' },
      { kind: 'component', name: 'gateway', origin: 'annotation' },
      { kind: 'database', name: 'plan-db', origin: 'database' },
    ],
  })

  const graph = buildDependencyGraph(overview([plan]))
  assert.deepEqual(
    graph.nodes.map(node => [node.kind, node.label]),
    [
      ['service', 'plan'],
      ['database', 'plan-db'],
      ['external', 'gateway'],
    ],
  )
  assert.deepEqual(
    graph.edges.map(edge => [edge.from, edge.to, edge.kind]),
    [
      ['flux-system/plan', 'database:plan-db', 'database'],
      ['flux-system/plan', 'external:gateway', 'component'],
    ],
  )
  assert.deepEqual(graphDependencies(plan).map(dependency => dependency.name), ['gateway', 'plan-db'])
})

test('tjänstedetaljen visar beroenden, reverse-beroenden och sökbara mål', () => {
  const gateway = service({
    name: 'gateway',
    id: 'flux-system/gateway',
    dependencies: [
      { kind: 'database', name: 'gateway-db', detail: 'PostgreSQL · 2 instanser' },
    ],
  })
  const plan = service({
    name: 'plan',
    id: 'flux-system/plan',
    kustomization: 'plan-kustomization',
    dependencies: [{ kind: 'component', name: 'gateway' }],
  })

  const detail = buildServiceDetail(overview([gateway, plan]), 'flux-system/gateway')
  assert.ok(detail)
  assert.equal(detail.service.name, 'gateway')
  assert.deepEqual(detail.dependencies, [
    { name: 'gateway-db', kind: 'database', detail: 'PostgreSQL · 2 instanser', targetId: null },
  ])
  assert.deepEqual(detail.dependents, [
    { id: 'flux-system/plan', name: 'plan', owner: 'simonbrundin', healthy: true },
  ])
  assert.equal(buildServiceDetail(overview([gateway, plan]), 'plan')?.dependencies[0]?.targetId, 'flux-system/gateway')
  assert.equal(buildServiceDetail(overview([gateway, plan]), 'finns-inte'), null)

  const services = [gateway, plan]
  assert.equal(findDependencyTarget(services, 'gateway')?.id, 'flux-system/gateway')
  assert.equal(findDependencyTarget(services, 'plan-kustomization')?.id, 'flux-system/plan')
  assert.equal(findDependencyTarget(services, 'flux-system/plan')?.id, 'flux-system/plan')
  assert.equal(findDependencyTarget(services, 'nope'), null)
  assert.equal(catalogComponentPath('flux-system/gateway'), '/katalog/flux-system/gateway')
})
