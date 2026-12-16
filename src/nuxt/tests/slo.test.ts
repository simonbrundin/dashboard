import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CatalogService } from '../shared/types/catalog.ts'
import type { SloBudget } from '../shared/types/slo.ts'
import type { UptimeKumaMonitor } from '../shared/types/uptimeKuma.ts'
import {
  DEFAULT_SLO_TARGET,
  SLO_WINDOW_DAYS,
  buildSloOverview,
  evaluateSlo,
  formatBudgetRemaining,
  formatDowntime,
  hostnameFromUrl,
  sloForService,
  sloStatusLabel,
  sloTargetFor,
} from '../shared/utils/slo.ts'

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
    previewEnvironments: 0,
    language: null,
    private: false,
    archived: false,
    pushedAt: null,
    ...overrides,
  }
}

function monitor(overrides: Partial<UptimeKumaMonitor>): UptimeKumaMonitor {
  return {
    id: '1',
    name: 'api',
    url: 'https://api.example.com',
    status: 1,
    responseTime: null,
    uptime1d: null,
    uptime30d: null,
    uptime365d: null,
    certDaysRemaining: null,
    ...overrides,
  }
}

test('hostnameFromUrl läser värdnamn gemener och utan port', () => {
  assert.equal(hostnameFromUrl('https://Plan.SimonBrundin.com/sida'), 'plan.simonbrundin.com')
  assert.equal(hostnameFromUrl('plan.simonbrundin.com'), 'plan.simonbrundin.com')
  assert.equal(hostnameFromUrl('http://host.example:3001/path'), 'host.example')
  assert.equal(hostnameFromUrl(''), null)
  assert.equal(hostnameFromUrl(null), null)
  assert.equal(hostnameFromUrl('http://'), null)
})

test('sloTargetFor väljer mål per tier och låter annotationen vinna', () => {
  assert.equal(sloTargetFor(1), 99)
  assert.equal(sloTargetFor(2), 98.5)
  assert.equal(sloTargetFor(3), 98)
  assert.equal(sloTargetFor(9), DEFAULT_SLO_TARGET)
  assert.equal(sloTargetFor(null), DEFAULT_SLO_TARGET)
  assert.equal(sloTargetFor(1, 99.9), 99.9)
  assert.equal(sloTargetFor(1, 0), 99)
  assert.equal(sloTargetFor(1, 100), 99)
  assert.equal(sloTargetFor(1, Number.NaN), 99)
})

test('evaluateSlo räknar felbudget mot tillåten nedtid', () => {
  const perfect = evaluateSlo(100, 99)

  // 1 % av 30 dagar = 432 minuter.
  assert.equal(perfect.allowedDowntimeMinutes, 432)
  assert.equal(perfect.downtimeMinutes, 0)
  assert.equal(perfect.budgetUsedRatio, 0)
  assert.equal(perfect.budgetRemainingPercent, 100)
  assert.equal(perfect.status, 'ok')

  const half = evaluateSlo(99.5, 99)
  assert.equal(half.downtimeMinutes, 216)
  assert.equal(half.budgetUsedRatio, 0.5)
  assert.equal(half.budgetRemainingPercent, 50)
  assert.equal(half.status, 'ok')

  const atRisk = evaluateSlo(99.2, 99)
  assert.equal(atRisk.status, 'at-risk')
  assert.equal(Math.round(atRisk.budgetRemainingPercent ?? 0), 20)

  const breached = evaluateSlo(98.5, 99)
  assert.equal(breached.downtimeMinutes, 648)
  assert.equal(breached.budgetUsedRatio, 1.5)
  assert.equal(breached.budgetRemainingPercent, -50)
  assert.equal(breached.status, 'breached')

  const overHundred = evaluateSlo(100.2, 99)
  assert.equal(overHundred.downtimeMinutes, 0)
  assert.equal(overHundred.status, 'ok')
})

test('evaluateSlo hanterar saknad mätning och ogiltigt mål', () => {
  const unknown = evaluateSlo(null, 99)
  assert.equal(unknown.status, 'unknown')
  assert.equal(unknown.downtimeMinutes, null)
  assert.equal(unknown.budgetUsedRatio, null)
  assert.equal(unknown.budgetRemainingPercent, null)
  assert.equal(unknown.allowedDowntimeMinutes, 432)

  assert.equal(evaluateSlo(undefined, 99).status, 'unknown')
  assert.equal(evaluateSlo(Number.NaN, 99).status, 'unknown')

  const fallback = evaluateSlo(100, 0)
  assert.equal(fallback.target, DEFAULT_SLO_TARGET)
  assert.equal(fallback.allowedDowntimeMinutes, 864)
  assert.equal(SLO_WINDOW_DAYS, 30)
})

test('budgetgränserna: exakt 75 % är i riskzonen, över 100 % är överskriden', () => {
  // 99,25 % mot 99 % ger 0,75 av budgeten förbrukad (324 av 432 minuter).
  assert.equal(evaluateSlo(99.25, 99).status, 'at-risk')
  // 99 % mot 99 % ger 1,0 av budgeten förbrukad - ännu inte överskriden.
  assert.equal(evaluateSlo(99, 99).status, 'at-risk')
  // 98,99 % ger strax över 1,0.
  assert.equal(evaluateSlo(98.99, 99).status, 'breached')
})

test('buildSloOverview matchar monitorer mot tjänster och sorterar problem först', () => {
  const services = [
    service({ name: 'plan', url: 'https://plan.simonbrundin.com', tier: 1 }),
    service({
      name: 'dashboard',
      url: 'https://dashboard.simonbrundin.com',
      tier: 2,
      slo: 99.9,
    }),
    service({ name: 'matchmaker', url: 'https://matchmaker.simonbrundin.com', tier: 2 }),
    service({ name: 'bootstrap', url: null, tier: 1 }),
  ]

  const monitors = [
    monitor({
      id: '1',
      name: 'Plan',
      url: 'https://plan.simonbrundin.com',
      uptime1d: 99.9,
      uptime30d: 98.8,
      uptime365d: 98.8,
      certDaysRemaining: 30,
    }),
    monitor({
      id: '2',
      name: 'Dashboard',
      url: 'https://dashboard.simonbrundin.com',
      uptime30d: 99.92,
    }),
    monitor({
      id: '3',
      name: 'Bazarr',
      url: 'https://bazarr.simonbrundin.com',
      uptime30d: 99,
    }),
    monitor({
      id: '4',
      name: 'Utan mätning',
      url: 'https://unknown.simonbrundin.com',
    }),
    monitor({
      id: '5',
      name: 'Cert snart',
      url: 'https://certsoon.simonbrundin.com',
      uptime30d: 99.98,
      certDaysRemaining: 10,
    }),
  ]

  const overview = buildSloOverview(services, monitors, '2026-12-16T12:00:00.000Z')

  assert.equal(overview.generatedAt, '2026-12-16T12:00:00.000Z')
  assert.deepEqual(
    overview.rows.map(row => row.name),
    ['Plan', 'Dashboard', 'Utan mätning', 'Bazarr', 'Cert snart'],
  )

  const plan = overview.rows[0]!
  assert.deepEqual(plan.service, {
    id: 'flux-system/plan',
    name: 'plan',
    tier: 1,
  })
  assert.equal(plan.budget.target, 99)
  assert.equal(plan.budget.status, 'breached')
  assert.equal(plan.uptime1d, 99.9)
  assert.equal(plan.uptime365d, 98.8)
  assert.equal(plan.hostname, 'plan.simonbrundin.com')

  const dashboard = overview.rows[1]!
  // Annotationen slo=99.9 vinner över tier 2 (98,5).
  assert.equal(dashboard.budget.target, 99.9)
  assert.equal(dashboard.budget.status, 'at-risk')

  assert.equal(overview.rows[2]!.service, null)
  assert.equal(overview.rows[2]!.budget.status, 'unknown')

  // Bazarr hör inte till en katalogtjänst och får standardmålet.
  assert.equal(overview.rows[3]!.budget.target, DEFAULT_SLO_TARGET)
  assert.equal(overview.rows[3]!.budget.status, 'ok')

  assert.equal(overview.rows[4]!.budget.status, 'ok')

  assert.deepEqual(overview.unmonitoredServices, [
    {
      id: 'flux-system/matchmaker',
      name: 'matchmaker',
      url: 'https://matchmaker.simonbrundin.com',
      owner: 'simonbrundin',
      tier: 2,
      target: 98.5,
    },
  ])

  assert.equal(overview.summary.monitors, 5)
  assert.equal(overview.summary.servicesWithMonitor, 2)
  assert.equal(overview.summary.servicesWithoutMonitor, 1)
  assert.equal(overview.summary.breached, 1)
  assert.equal(overview.summary.atRisk, 1)
  assert.equal(overview.summary.ok, 2)
  assert.equal(overview.summary.unknown, 1)
  assert.equal(overview.summary.certsExpiring, 1)
  assert.deepEqual(overview.summary.soonestCert, { name: 'Cert snart', daysRemaining: 10 })
  assert.ok(
    overview.summary.averageUptime30d !== null
    && Math.abs(overview.summary.averageUptime30d - 99.425) < 1e-9,
  )
})

test('buildSloOverview ger tomma sammanfattningar utan tjänster och monitorer', () => {
  const overview = buildSloOverview([], [], '2026-12-16T12:00:00.000Z')

  assert.deepEqual(overview.rows, [])
  assert.deepEqual(overview.unmonitoredServices, [])
  assert.equal(overview.summary.averageUptime30d, null)
  assert.equal(overview.summary.soonestCert, null)
  assert.equal(overview.summary.monitors, 0)
})

test('sloForService hittar monitorn för tjänstens URL och räknar budget', () => {
  const plan = service({ name: 'plan', url: 'https://plan.simonbrundin.com', tier: 1 })
  const monitors = [
    monitor({
      id: '1',
      name: 'Plan',
      url: 'https://plan.simonbrundin.com',
      uptime30d: 99.5,
    }),
  ]

  const result = sloForService(plan, monitors)
  assert.ok(result)
  assert.equal(result.hostname, 'plan.simonbrundin.com')
  assert.equal(result.target, 99)
  assert.equal(result.monitor?.id, '1')
  assert.equal(result.budget?.status, 'ok')
  assert.equal(result.budget?.downtimeMinutes, 216)
})

test('sloForService visar mål men ingen budget när monitorn saknas', () => {
  const matchmaker = service({
    name: 'matchmaker',
    url: 'https://matchmaker.simonbrundin.com',
    tier: 2,
  })

  const result = sloForService(matchmaker, [])
  assert.ok(result)
  assert.equal(result.target, 98.5)
  assert.equal(result.monitor, null)
  assert.equal(result.budget, null)
})

test('sloForService returnerar null för tjänster utan URL', () => {
  const bootstrap = service({ name: 'bootstrap', url: null, tier: 1 })
  assert.equal(sloForService(bootstrap, []), null)
})

test('formaterar nedtid som minuter och timmar', () => {
  assert.equal(formatDowntime(null), '–')
  assert.equal(formatDowntime(0.4), '< 1 min')
  assert.equal(formatDowntime(43.2), '43 min')
  assert.equal(formatDowntime(60), '1 h')
  assert.equal(formatDowntime(135), '2 h 15 min')
})

test('formaterar felbudget kvar och överskriden budget', () => {
  const budget = (remaining: number | null): SloBudget => ({
    target: 99,
    allowedDowntimeMinutes: 432,
    downtimeMinutes: null,
    budgetUsedRatio: null,
    budgetRemainingPercent: remaining,
    status: 'ok',
  })

  assert.equal(formatBudgetRemaining(budget(null)), '–')
  assert.equal(formatBudgetRemaining(budget(50)), '50 % kvar')
  assert.equal(formatBudgetRemaining(budget(-50)), 'Över budget')
})

test('statusetiketter', () => {
  assert.equal(sloStatusLabel('ok'), 'Inom budget')
  assert.equal(sloStatusLabel('at-risk'), 'I riskzonen')
  assert.equal(sloStatusLabel('breached'), 'Över budget')
  assert.equal(sloStatusLabel('unknown'), 'Ingen mätdata')
})
