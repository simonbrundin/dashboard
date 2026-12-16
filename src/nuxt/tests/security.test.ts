import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildSecurityIndex,
  securityPasses,
  securitySummaryForNamespaces,
  type TrivyVulnerabilityReportRaw,
} from '../shared/utils/security.ts'

test('bygger index per namespace och behaller senaste bilden', () => {
  const reports: TrivyVulnerabilityReportRaw[] = [
    {
      metadata: { namespace: 'plan', creationTimestamp: '2026-12-16T08:00:00Z' },
      report: {
        updateTimestamp: '2026-12-16T08:00:00Z',
        artifact: { repository: 'ghcr.io/simon/plan', digest: 'sha256:aaa', tag: '1' },
        summary: { criticalCount: 1, highCount: 2 },
        vulnerabilities: [
          {
            vulnerabilityID: 'CVE-1',
            resource: 'openssl',
            installedVersion: '1.0',
            fixedVersion: '1.1',
            severity: 'CRITICAL',
            title: 'Old',
            primaryLink: 'https://example.com',
          },
        ],
      },
    },
    {
      metadata: { namespace: 'plan', creationTimestamp: '2026-12-16T10:00:00Z' },
      report: {
        updateTimestamp: '2026-12-16T10:00:00Z',
        artifact: { repository: 'ghcr.io/simon/plan', digest: 'sha256:aaa', tag: '1' },
        summary: { criticalCount: 0, highCount: 1, mediumCount: 1 },
        vulnerabilities: [
          {
            vulnerabilityID: 'CVE-2',
            resource: 'zlib',
            installedVersion: '1',
            severity: 'HIGH',
          },
        ],
      },
    },
    {
      metadata: { namespace: 'plan' },
      report: {
        artifact: { repository: 'redis', tag: '7' },
        summary: { mediumCount: 1 },
        vulnerabilities: [],
      },
    },
  ]

  const index = buildSecurityIndex(reports)
  const plan = index.get('plan')
  assert.ok(plan)
  assert.equal(plan.scannedImages, 2)
  assert.deepEqual(
    [plan.critical, plan.high, plan.medium, plan.low, plan.unknown],
    [0, 1, 2, 0, 0],
  )
  assert.equal(plan.lastScannedAt, '2026-12-16T10:00:00Z')
  assert.equal(plan.vulnerabilities.length, 1)
  assert.equal(plan.vulnerabilities[0]?.id, 'CVE-2')
  assert.equal(plan.vulnerabilities[0]?.fixedVersion, null)
})

test('sammanfattar flera namespaces och behaller bara topplistan', () => {
  const reports: TrivyVulnerabilityReportRaw[] = [
    {
      metadata: { namespace: 'a' },
      report: {
        artifact: { repository: 'app-a', digest: 'sha256:a' },
        summary: { criticalCount: 1, mediumCount: 1 },
        vulnerabilities: [
          { vulnerabilityID: 'CVE-A', resource: 'x', installedVersion: '1', fixedVersion: '2', severity: 'CRITICAL' },
          { vulnerabilityID: 'CVE-M', resource: 'y', installedVersion: '1', severity: 'MEDIUM' },
        ],
      },
    },
    {
      metadata: { namespace: 'b' },
      report: {
        artifact: { repository: 'app-b', digest: 'sha256:b' },
        summary: { highCount: 1 },
        vulnerabilities: [
          { vulnerabilityID: 'CVE-B', resource: 'z', installedVersion: '1', severity: 'HIGH' },
        ],
      },
    },
  ]

  const index = buildSecurityIndex(reports)
  const summary = securitySummaryForNamespaces(index, ['b', 'a', 'a'], 1)
  assert.ok(summary)
  assert.equal(summary.scannedImages, 2)
  assert.deepEqual(
    [summary.critical, summary.high, summary.medium, summary.low, summary.unknown],
    [1, 1, 1, 0, 0],
  )
  assert.equal(summary.topVulnerabilities.length, 1)
  assert.equal(summary.topVulnerabilities[0]?.id, 'CVE-A')
  assert.equal(securitySummaryForNamespaces(index, ['saknas']), null)
})

test('securityPasses kraver skanning utan kritiska eller hoga', () => {
  const clean = {
    scannedImages: 1,
    critical: 0,
    high: 0,
    medium: 3,
    low: 5,
    unknown: 0,
    lastScannedAt: null,
    topVulnerabilities: [],
  }
  assert.equal(securityPasses(clean), true)
  assert.equal(securityPasses({ ...clean, critical: 1 }), false)
  assert.equal(securityPasses({ ...clean, high: 1 }), false)
  assert.equal(securityPasses({ ...clean, scannedImages: 0 }), false)
  assert.equal(securityPasses(null), false)
})
