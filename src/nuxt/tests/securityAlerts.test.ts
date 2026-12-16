import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SecurityAlertServiceSource } from '../shared/types/securityAlerts.ts'
import {
  buildSecurityAlertService,
  buildSecurityAlertsOverview,
  formatSecurityAlertsForCopy,
  formatSecurityFindingForCopy,
  formatSecurityServiceForCopy,
} from '../shared/utils/securityAlerts.ts'
import {
  buildSecurityIndex,
  type TrivyVulnerabilityReportRaw,
} from '../shared/utils/security.ts'

const service: SecurityAlertServiceSource = {
  id: 'flux-system/dashboard',
  name: 'dashboard',
  owner: 'simonbrundin',
  description: 'Dashboard',
  namespace: 'dashboard',
  namespaces: ['dashboard', 'shared'],
  kustomization: 'dashboard',
  kustomizationNamespace: 'flux-system',
  path: 'environments/production',
  repo: 'simonbrundin/dashboard',
  repoUrl: 'https://github.com/simonbrundin/dashboard',
  branch: 'main',
  commit: 'abc1234',
  url: 'https://dashboard.simonbrundin.com',
}

const reports: TrivyVulnerabilityReportRaw[] = [
  {
    metadata: { namespace: 'dashboard' },
    report: {
      updateTimestamp: '2026-12-16T21:00:00Z',
      artifact: { repository: 'simonbrundin/dashboard', digest: 'sha256:d', tag: 'abc1234' },
      summary: { criticalCount: 1, highCount: 1, mediumCount: 1 },
      vulnerabilities: [
        {
          vulnerabilityID: 'CVE-1',
          resource: 'openssl',
          installedVersion: '1.0',
          fixedVersion: '2.0',
          severity: 'CRITICAL',
          title: 'Broken crypto',
          primaryLink: 'https://example.com/CVE-1',
          score: 9.8,
        },
        {
          vulnerabilityID: 'CVE-2',
          resource: 'tar',
          installedVersion: '7.5.22',
          severity: 'HIGH',
        },
        {
          vulnerabilityID: 'CVE-3',
          resource: 'low-risk',
          installedVersion: '1',
          severity: 'MEDIUM',
        },
      ],
    },
  },
  {
    metadata: { namespace: 'shared' },
    report: {
      artifact: { repository: 'simonbrundin/worker', digest: 'sha256:s', tag: 'worker1' },
      summary: { highCount: 1 },
      vulnerabilities: [
        {
          vulnerabilityID: 'CVE-2',
          resource: 'tar',
          installedVersion: '7.5.22',
          severity: 'HIGH',
        },
      ],
    },
  },
  {
    metadata: { namespace: 'other' },
    report: {
      artifact: { repository: 'ignored', digest: 'sha256:o' },
      summary: { criticalCount: 5 },
      vulnerabilities: [
        { vulnerabilityID: 'CVE-IGNORED', resource: 'x', severity: 'CRITICAL' },
      ],
    },
  },
]

test('sammanfattar bara kritiska och höga fynd per tjänst', () => {
  const index = buildSecurityIndex(reports)
  const alerts = buildSecurityAlertService(service, index)

  assert.equal(alerts.findings.length, 2)
  assert.equal(alerts.summary.critical, 1)
  assert.equal(alerts.summary.high, 1)
  assert.equal(alerts.summary.occurrencesCritical, 1)
  assert.equal(alerts.summary.occurrencesHigh, 2)
  assert.equal(alerts.summary.scannedImages, 2)
  assert.equal(alerts.summary.lastScannedAt, '2026-12-16T21:00:00Z')
  assert.equal(alerts.findings[0]?.vulnerabilityId, 'CVE-1')
  assert.equal(alerts.findings[0]?.severity, 'CRITICAL')
  assert.equal(alerts.findings[0]?.fixedVersion, '2.0')
  assert.deepEqual(alerts.findings[0]?.images, ['simonbrundin/dashboard:abc1234'])

  const high = alerts.findings[1]
  assert.equal(high?.vulnerabilityId, 'CVE-2')
  assert.equal(high?.fixedVersion, null)
  assert.deepEqual(high?.images, ['simonbrundin/dashboard:abc1234', 'simonbrundin/worker:worker1'])
  assert.deepEqual(high?.namespaces, ['dashboard', 'shared'])
})

test('overview filtrerar bort tjänster utan varningar och summerar', () => {
  const index = buildSecurityIndex(reports)
  const quiet: SecurityAlertServiceSource = {
    ...service,
    id: 'flux-system/quiet',
    name: 'quiet',
    namespaces: ['quiet'],
  }
  const overview = buildSecurityAlertsOverview([quiet, service], index, '2026-12-16T22:00:00Z')

  assert.equal(overview.generatedAt, '2026-12-16T22:00:00Z')
  assert.equal(overview.services.length, 1)
  assert.equal(overview.services[0]?.name, 'dashboard')
  assert.deepEqual(overview.summary, {
    services: 1,
    findings: 2,
    critical: 1,
    high: 1,
    occurrencesCritical: 1,
    occurrencesHigh: 2,
  })
})

test('kopieringstexten för en varning innehåller all agentinformation', () => {
  const index = buildSecurityIndex(reports)
  const alerts = buildSecurityAlertService(service, index)
  const text = formatSecurityFindingForCopy(alerts, alerts.findings[0]!)

  assert.match(text, /Trivy-sårbarhet att åtgärda/)
  assert.match(text, /Tjänst: dashboard \(flux-system\/dashboard\)/)
  assert.match(text, /Kustomization: dashboard \(namespace flux-system\), path environments\/production/)
  assert.match(text, /Repo: simonbrundin\/dashboard \(https:\/\/github\.com\/simonbrundin\/dashboard\)/)
  assert.match(text, /Branch\/commit: main@abc1234/)
  assert.match(text, /Allvarlighet: Kritisk \(CRITICAL\)/)
  assert.match(text, /Sårbarhet: CVE-1/)
  assert.match(text, /Paket: openssl/)
  assert.match(text, /Installerad version: 1\.0/)
  assert.match(text, /Fixad version: 2\.0/)
  assert.match(text, /CVSS: 9\.8/)
  assert.match(text, /Berörda images: simonbrundin\/dashboard:abc1234/)
  assert.match(text, /Uppgift till agent: Hjälp mig åtgärda sårbarheten/)
})

test('kopieringstexter för tjänst och hela översikten', () => {
  const index = buildSecurityIndex(reports)
  const overview = buildSecurityAlertsOverview([service], index, '2026-12-16T22:00:00Z')
  const serviceText = formatSecurityServiceForCopy(overview.services[0]!)

  assert.match(serviceText, /1 kritiska och 1 höga unika varningar/)
  assert.match(serviceText, /1 kritiska\/2 höga träffar över 2 skannade images/)
  assert.match(serviceText, /CVE-1/)
  assert.match(serviceText, /CVE-2/)
  assert.match(serviceText, /Uppgift till agent: Hjälp mig prioritera/)

  const allText = formatSecurityAlertsForCopy(overview)
  assert.match(allText, /Trivy-säkerhetsvarningar — kritiska och höga/)
  assert.match(allText, /1 kritiska och 1 höga unika varningar i 1 tjänster/)
  assert.match(allText, /dashboard/)
})
