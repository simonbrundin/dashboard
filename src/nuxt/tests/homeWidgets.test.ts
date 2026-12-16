import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AlertItem } from '../shared/types/alerts.ts'
import type { BackupsResponse } from '../shared/types/backups.ts'
import type { DisksResponse } from '../shared/types/disks.ts'
import type { UptimeKumaMonitor } from '../shared/types/uptimeKuma.ts'
import { summarizeActionableAlerts } from '../shared/utils/alerts.ts'
import { summarizeBackupHealth } from '../shared/utils/backupHealth.ts'
import { summarizeDiskHealth } from '../shared/utils/diskHealth.ts'
import {
  attentionMonitors,
  CERT_WARNING_DAYS,
  monitorExtremes,
} from '../shared/utils/uptimeKuma.ts'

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

function alert(overrides: Partial<AlertItem>): AlertItem {
  return {
    id: 'id',
    alertname: 'Alert',
    severity: 'warning',
    state: 'firing',
    activeAt: null,
    value: null,
    labels: {},
    annotations: {},
    summary: null,
    description: null,
    runbookUrl: null,
    silenced: false,
    inhibited: false,
    silenceIds: [],
    ...overrides,
  }
}

function backups(overrides: Partial<BackupsResponse> = {}): BackupsResponse {
  return {
    generatedAt: '2026-12-16T12:00:00Z',
    longhorn: {
      target: {
        name: 'default',
        url: 's3://bucket@us-west-001/',
        available: true,
        lastSyncedAt: '2026-12-16T11:00:00Z',
      },
      recurringJobs: [],
      volumes: [],
      failedBackups: [],
      summary: {
        backupVolumes: 2,
        currentVolumes: 2,
        orphanBackupVolumes: 0,
        backups: 5,
        storedBytes: 100,
        orphanStoredBytes: 0,
        failedBackups: 0,
      },
    },
    cnpg: {
      clusters: [{
        namespace: 'plan',
        cluster: 'plan-db',
        instances: 1,
        readyInstances: 1,
        schedule: null,
        method: null,
        nextScheduleAt: null,
        lastScheduledAt: null,
        latestSuccessfulAt: '2026-12-16T04:00:00Z',
        latestFailedAt: null,
        latestError: null,
        backupCount: 1,
        failedCount: 0,
        status: 'ok',
      }],
      summary: { clusters: 1, ok: 1, stale: 0, missing: 0, error: 0 },
    },
    errors: [],
    ...overrides,
  }
}

function disks(overrides: Partial<DisksResponse> = {}): DisksResponse {
  return {
    nodes: [],
    summary: {
      nodes: 1,
      physicalDisks: 2,
      longhornDisks: 1,
      candidates: 0,
      capacityBytes: 1000,
      availableBytes: 900,
      scheduledBytes: 100,
      replicaTotal: 3,
    },
    generatedAt: '2026-12-16T12:00:00Z',
    warnings: [],
    ...overrides,
  }
}

test('plockar ut bara monitorer som behöver uppmärksamhet, allvarligast först', () => {
  const monitors = [
    monitor({ id: '1', name: 'api', status: 1, certDaysRemaining: 31 }),
    monitor({ id: '2', name: 'nere', status: 0 }),
    monitor({ id: '3', name: 'cert', status: 1, certDaysRemaining: 5 }),
    monitor({ id: '4', name: 'underhall', status: 3 }),
    monitor({ id: '5', name: 'pending', status: 2 }),
  ]

  assert.deepEqual(
    attentionMonitors(monitors).map((entry) => entry.id),
    ['2', '5', '4', '3'],
  )
  assert.equal(CERT_WARNING_DAYS, 14)
})

test('monitorExtremes hittar sämsta upptid, långsammaste svar och närmaste cert', () => {
  const monitors = [
    monitor({ name: 'a', uptime1d: 99.9, responseTime: 100, certDaysRemaining: 60 }),
    monitor({ name: 'b', uptime1d: 98.1, responseTime: 900, certDaysRemaining: 31 }),
    monitor({ name: 'c', uptime1d: null, responseTime: null, certDaysRemaining: null }),
  ]

  assert.deepEqual(monitorExtremes(monitors), {
    lowestUptime: { name: 'b', value: 98.1 },
    slowest: { name: 'b', value: 900 },
    soonestCert: { name: 'b', value: 31 },
  })
})

test('monitorExtremes ger null för tom lista', () => {
  assert.deepEqual(monitorExtremes([]), {
    lowestUptime: null,
    slowest: null,
    soonestCert: null,
  })
})

test('sammanfattar bara åtgärdbara larm, inte Watchdog', () => {
  const alerts = [
    alert({ alertname: 'Watchdog', severity: 'none', state: 'firing' }),
    alert({ alertname: 'Kritiskt', severity: 'critical', state: 'firing' }),
    alert({ alertname: 'Varning', severity: 'warning', state: 'pending' }),
    alert({ alertname: 'Info', severity: 'info', state: 'firing' }),
  ]

  assert.deepEqual(summarizeActionableAlerts(alerts), {
    total: 3,
    firing: 2,
    pending: 1,
    critical: 1,
    warning: 1,
    info: 1,
    unknown: 0,
  })
})

test('backup-hälsa är grön utan fel och räknar orphans separat', () => {
  const base = backups()
  const response = backups({
    longhorn: {
      ...base.longhorn,
      summary: { ...base.longhorn.summary, orphanBackupVolumes: 2, orphanStoredBytes: 2048 },
    },
  })

  const summary = summarizeBackupHealth(response)

  assert.deepEqual(summary.issues, [])
  assert.equal(summary.longhornOk, true)
  assert.equal(summary.cnpgOk, true)
  assert.equal(summary.targetAvailable, true)
  assert.equal(summary.orphanBackupVolumes, 2)
  assert.equal(summary.orphanStoredBytes, 2048)
  assert.equal(summary.cnpgOkClusters, 1)
})

test('backup-hälsa fångar otillgängligt target, misslyckade och gamla backuper', () => {
  const base = backups()
  const response = backups({
    longhorn: {
      ...base.longhorn,
      target: {
        name: 'default',
        url: 's3://bucket/',
        available: false,
        lastSyncedAt: null,
      },
      failedBackups: [{
        name: 'backup-1',
        volumeName: 'pvc-a',
        state: 'Failed',
        createdAt: '2026-12-16T01:00:00Z',
        messages: ['nätverksfel'],
      }],
      volumes: [{
        volumeName: 'vol-gammal',
        backupVolumeName: 'bv',
        namespace: 'plan',
        pvc: 'plan-db-1',
        workload: 'plan-db',
        storageClassName: 'longhorn',
        lastBackupAt: '2026-12-10T01:00:00Z',
        lastBackupName: 'b',
        backupCount: 1,
        dataStoredBytes: 10,
        sizeBytes: 20,
        orphan: false,
        status: 'stale',
      }],
    },
    cnpg: {
      clusters: [{
        ...base.cnpg.clusters[0]!,
        status: 'missing',
        latestError: 'no backup yet',
      }],
      summary: { clusters: 1, ok: 0, stale: 0, missing: 1, error: 0 },
    },
    errors: ['Longhorn-backuper: timeout'],
  })

  const summary = summarizeBackupHealth(response)

  assert.equal(summary.longhornOk, false)
  assert.equal(summary.cnpgOk, false)
  assert.equal(summary.targetAvailable, false)
  assert.equal(summary.failedBackups, 1)
  assert.deepEqual(
    summary.issues.map((issue) => [issue.tone, issue.title]),
    [
      ['warning', 'En backupkälla kunde inte läsas'],
      ['error', 'Backup-target default är otillgänglig'],
      ['error', 'Misslyckad backup: backup-1'],
      ['warning', 'Longhorn-backup vol-gammal: stale'],
      ['error', 'CNPG-backup plan-db: missing'],
    ],
  )
  assert.equal(summary.issues[1]?.detail, 's3://bucket/')
  assert.equal(summary.issues[4]?.detail, 'no backup yet · plan')
})

test('disk-hälsa räknar utnyttjande och är grön när allt är friskt', () => {
  const response = disks({
    nodes: [{
      name: 'worker-1',
      ip: '10.10.10.21',
      longhornReady: true,
      physical: [],
      longhornDisks: [],
      candidates: [],
    }],
  })

  const summary = summarizeDiskHealth(response)

  assert.deepEqual(summary.issues, [])
  assert.equal(summary.usedBytes, 100)
  assert.equal(summary.usedPercent, 10)
  assert.equal(summary.freePercent, 90)
  assert.equal(summary.nodes, 1)
  assert.equal(summary.replicas, 3)
})

test('disk-hälsa fångar varningar, otillgängliga diskar och fulla diskar', () => {
  const response = disks({
    warnings: ['noden worker-2 svarar inte'],
    summary: {
      nodes: 2,
      physicalDisks: 3,
      longhornDisks: 2,
      candidates: 1,
      capacityBytes: 1000,
      availableBytes: 50,
      scheduledBytes: 900,
      replicaTotal: 10,
    },
    nodes: [
      {
        name: 'worker-1',
        ip: '10.10.10.21',
        longhornReady: true,
        longhornDisks: [{
          name: 'ssd-1',
          path: '/var/mnt/ssd-1',
          tags: ['ssd'],
          allowScheduling: true,
          ready: true,
          schedulable: true,
          storageMaximumBytes: 100,
          storageAvailableBytes: 90,
          storageScheduledBytes: 10,
          replicaCount: 2,
          pathExists: false,
        }],
        physical: [{
          device: 'sda',
          sizeBytes: 100,
          prettySize: '100 GB',
          model: 'SSD',
          serial: 'x',
          rotational: false,
          transport: 'sata',
          byId: [],
          recommendedById: null,
          mountedAs: 'ssd-1',
          mountPoint: '/var/mnt/ssd-1',
          filesystem: 'xfs',
          availableGb: 10,
          usagePercent: 92.4,
          longhornDisk: 'ssd-1',
          systemDisk: false,
          diskType: 'ssd',
          diskTypeSource: 'longhorn-tag',
          rotationalDisagrees: false,
          unconfigured: false,
        }],
        candidates: [],
      },
      {
        name: 'worker-2',
        ip: '10.10.10.22',
        longhornReady: false,
        longhornDisks: [{
          name: 'ssd-1',
          path: '/var/mnt/ssd-1',
          tags: ['ssd'],
          allowScheduling: true,
          ready: false,
          schedulable: false,
          storageMaximumBytes: 100,
          storageAvailableBytes: 0,
          storageScheduledBytes: 0,
          replicaCount: 0,
          pathExists: true,
        }],
        physical: [],
        candidates: [],
      },
    ],
  })

  const summary = summarizeDiskHealth(response)

  assert.deepEqual(
    summary.issues.map((issue) => [issue.tone, issue.title]),
    [
      ['warning', 'noden worker-2 svarar inte'],
      ['error', 'worker-1: ssd-1 saknar sökvägen /var/mnt/ssd-1'],
      ['warning', 'worker-1: sda är 92 % full'],
      ['error', 'Longhorn-noden worker-2 är inte Ready'],
      ['error', 'worker-2: Longhorn-disken ssd-1 är inte redo'],
      ['warning', 'Lite fritt Longhorn-utrymme kvar (5 %)'],
    ],
  )
  assert.equal(summary.freePercent, 5)
  assert.equal(summary.candidates, 1)
})
