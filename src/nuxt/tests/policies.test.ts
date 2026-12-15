import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildPolicyOverview, type PolicyReportRaw } from '../shared/utils/policies.ts'

test('policyöversikten summerar rapporter, policies och avvikelser', () => {
  const reports: PolicyReportRaw[] = [
    {
      metadata: { name: 'report-1', namespace: 'plan' },
      scope: { kind: 'Deployment', name: 'plan-api', namespace: 'plan' },
      results: [
        { policy: 'require-requests-limits', rule: 'validate-resources', result: 'pass', message: 'ok' },
        { policy: 'block-nodeport', rule: 'validate-nodeport', result: 'pass', message: 'ok' },
      ],
    },
    {
      metadata: { name: 'report-2', namespace: 'agentgateway-system' },
      scope: { kind: 'Pod', name: 'agentgateway-db-1', namespace: 'agentgateway-system' },
      results: [
        {
          policy: 'require-requests-limits',
          rule: 'autogen-validate-resources',
          result: 'fail',
          message: 'CPU and memory requests are required',
          severity: 'medium',
          category: 'Best Practices',
        },
      ],
    },
    {
      metadata: { name: 'report-3' },
      scope: { kind: 'Namespace', name: 'default', namespace: 'default' },
      results: [
        { policy: 'cnpg-storage-ssd', rule: 'validate-storage', result: 'warn', message: 'kolla lagring' },
        { policy: 'cnpg-storage-ssd', rule: 'validate-storage', result: 'skip' },
        { policy: 'cnpg-storage-ssd', rule: 'validate-storage', result: 'error', message: 'trasigt' },
      ],
    },
  ]

  const overview = buildPolicyOverview(reports, '2026-12-15T12:00:00.000Z')

  assert.equal(overview.generatedAt, '2026-12-15T12:00:00.000Z')
  assert.deepEqual(overview.summary, {
    reports: 3,
    pass: 2,
    fail: 1,
    warn: 1,
    error: 1,
    skip: 1,
  })

  assert.deepEqual(overview.policies, [
    {
      policy: 'cnpg-storage-ssd',
      pass: 0,
      fail: 0,
      warn: 1,
      error: 1,
      skip: 1,
      total: 3,
    },
    {
      policy: 'require-requests-limits',
      pass: 1,
      fail: 1,
      warn: 0,
      error: 0,
      skip: 0,
      total: 2,
    },
    {
      policy: 'block-nodeport',
      pass: 1,
      fail: 0,
      warn: 0,
      error: 0,
      skip: 0,
      total: 1,
    },
  ])

  assert.equal(overview.violations.length, 3)
  assert.deepEqual(
    overview.violations.map(v => [v.result, v.namespace, v.resourceKind, v.resourceName, v.policy]),
    [
      ['error', 'default', 'Namespace', 'default', 'cnpg-storage-ssd'],
      ['fail', 'agentgateway-system', 'Pod', 'agentgateway-db-1', 'require-requests-limits'],
      ['warn', 'default', 'Namespace', 'default', 'cnpg-storage-ssd'],
    ],
  )
  assert.equal(overview.violations[1]?.message, 'CPU and memory requests are required')
  assert.equal(overview.violations[1]?.severity, 'medium')
  assert.equal(overview.violations[1]?.category, 'Best Practices')
  assert.equal(overview.violations[2]?.message, 'kolla lagring')
})

test('policyöversikten faller tillbaka på summary när results saknas', () => {
  const overview = buildPolicyOverview([
    {
      metadata: { namespace: 'x' },
      summary: { pass: 3, fail: 2, warn: 1 },
      results: [],
    },
  ])

  assert.deepEqual(overview.summary, {
    reports: 1,
    pass: 3,
    fail: 2,
    warn: 1,
    error: 0,
    skip: 0,
  })
  assert.deepEqual(overview.policies, [])
  assert.deepEqual(overview.violations, [])
})

test('policyöversikten tål tomma rapporter', () => {
  const overview = buildPolicyOverview([], '2026-12-15T12:00:00.000Z')
  assert.deepEqual(overview.summary, {
    reports: 0,
    pass: 0,
    fail: 0,
    warn: 0,
    error: 0,
    skip: 0,
  })
  assert.deepEqual(overview.policies, [])
  assert.deepEqual(overview.violations, [])
})
