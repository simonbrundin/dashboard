import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BACKUP_STALE_HOURS,
  buildCnpgBackups,
  buildLonghornBackups,
  parseKubernetesStatus,
} from '../shared/utils/backups.ts'

const NOW = Date.parse('2026-12-16T12:00:00Z')

test('tolkar KubernetesStatus ur Longhorn-labels', () => {
  assert.deepEqual(
    parseKubernetesStatus(JSON.stringify({
      namespace: 'plan',
      pvcName: 'plan-db-2',
      workloadName: 'plan-db',
      workloadType: 'Cluster',
    })),
    {
      namespace: 'plan',
      pvcName: 'plan-db-2',
      workloadName: 'plan-db',
      workloadType: 'Cluster',
    },
  )
  assert.deepEqual(parseKubernetesStatus('inte json'), {})
  assert.deepEqual(parseKubernetesStatus(null), {})
  assert.equal(BACKUP_STALE_HOURS, 26)
})

test('sammanställer Longhorn-backuper med orphan, saknade och gamla backuper', () => {
  const labelA = JSON.stringify({ namespace: 'plan', pvcName: 'plan-db-2', workloadName: 'plan-db' })
  const labelStale = JSON.stringify({ namespace: 'stk', pvcName: 'stk-db-1', workloadName: 'stk-db' })
  const labelOld = JSON.stringify({ namespace: 'gammal', pvcName: 'gammal-pvc', workloadName: 'gammal-app' })

  const result = buildLonghornBackups({
    backups: [
      {
        metadata: { name: 'backup-a', labels: { 'backup-volume': 'pvc-a' } },
        status: { volumeName: 'pvc-a', state: 'Completed', backupCreatedAt: '2026-12-16T03:00:00Z', size: '400' },
      },
      {
        metadata: { name: 'backup-a2', labels: { 'backup-volume': 'pvc-a' } },
        status: { volumeName: 'pvc-a', state: 'Completed', backupCreatedAt: '2026-12-15T03:00:00Z', size: '300' },
      },
      {
        metadata: { name: 'backup-stale' },
        status: { volumeName: 'pvc-stale', state: 'Completed', backupCreatedAt: '2026-12-10T03:00:00Z' },
      },
      {
        metadata: { name: 'backup-bad' },
        status: { volumeName: 'pvc-stale', state: 'Error', backupCreatedAt: '2026-12-14T03:00:00Z', messages: ['S3 403'] },
      },
      {
        metadata: { name: 'backup-old' },
        status: { volumeName: 'pvc-old', state: 'Completed', backupCreatedAt: '2026-12-01T03:00:00Z' },
      },
    ],
    backupVolumes: [
      {
        metadata: { name: 'pvc-a-bv' },
        spec: { volumeName: 'pvc-a' },
        status: { lastBackupAt: '2026-12-16T03:00:00Z', lastBackupName: 'backup-a', dataStored: '1000', size: '5000', storageClassName: 'longhorn', labels: labelA },
      },
      {
        metadata: { name: 'pvc-stale-bv' },
        spec: { volumeName: 'pvc-stale' },
        status: { lastBackupAt: '2026-12-10T03:00:00Z', dataStored: '700', size: '2000', storageClassName: 'longhorn', labels: labelStale },
      },
      {
        metadata: { name: 'pvc-old-bv' },
        spec: { volumeName: 'pvc-old' },
        status: { lastBackupAt: '2026-12-01T03:00:00Z', dataStored: '500', size: '900', storageClassName: 'longhorn', labels: labelOld },
      },
    ],
    volumes: [
      { metadata: { name: 'pvc-a' }, status: { kubernetesStatus: { namespace: 'plan', pvcName: 'plan-db-2', workloadName: 'plan-db' } } },
      { metadata: { name: 'pvc-stale' }, status: { kubernetesStatus: { namespace: 'stk', pvcName: 'stk-db-1', workloadName: 'stk-db' } } },
      { metadata: { name: 'pvc-b' }, status: { kubernetesStatus: { namespace: 'foodflow', pvcName: 'foodflow-db-1', workloadName: 'foodflow-db' } } },
    ],
    targets: [{ metadata: { name: 'default' }, spec: { backupTargetURL: 's3://bucket/' }, status: { available: true, lastSyncedAt: '2026-12-16T01:00:00Z' } }],
    recurringJobs: [{ metadata: { name: 'daily-backup' }, spec: { task: 'backup', cron: '0 3 * * *', retain: 7, concurrency: 1 }, status: { executionCount: 14 } }],
  }, NOW)

  assert.equal(result.target?.available, true)
  assert.deepEqual(result.recurringJobs, [
    { name: 'daily-backup', task: 'backup', cron: '0 3 * * *', retain: 7, concurrency: 1, executionCount: 14 },
  ])
  assert.equal(result.failedBackups.length, 1)
  assert.equal(result.failedBackups[0]?.name, 'backup-bad')
  assert.deepEqual(result.failedBackups[0]?.messages, ['S3 403'])

  const byName = Object.fromEntries(result.volumes.map(volume => [volume.volumeName, volume]))
  assert.equal(byName['pvc-a']?.status, 'ok')
  assert.equal(byName['pvc-a']?.backupCount, 2)
  assert.equal(byName['pvc-a']?.namespace, 'plan')
  assert.equal(byName['pvc-stale']?.status, 'stale')
  assert.equal(byName['pvc-b']?.status, 'missing')
  assert.equal(byName['pvc-b']?.backupVolumeName, null)
  assert.equal(byName['pvc-b']?.namespace, 'foodflow')
  assert.equal(byName['pvc-old']?.orphan, true)
  assert.equal(byName['pvc-old']?.status, 'orphan')

  assert.equal(result.summary.backupVolumes, 3)
  assert.equal(result.summary.currentVolumes, 3)
  assert.equal(result.summary.orphanBackupVolumes, 1)
  assert.equal(result.summary.backups, 5)
  assert.equal(result.summary.storedBytes, 2200)
  assert.equal(result.summary.orphanStoredBytes, 500)
  assert.equal(result.summary.failedBackups, 1)
})

const cnpgCluster = (namespace: string, name: string) => ({
  metadata: { namespace, name },
  spec: { instances: 3 },
  status: { readyInstances: 3 },
})

const cnpgRun = (namespace: string, cluster: string, phase: string, time: string, error?: string) => ({
  metadata: { namespace, name: `backup-${cluster}-${time}`, creationTimestamp: time },
  spec: { cluster: { name: cluster }, method: 'plugin' },
  status: {
    phase,
    stoppedAt: time,
    reconciliationTerminatedAt: time,
    error,
  },
})

test('sammanställer CNPG-backuper och scheman', () => {
  const result = buildCnpgBackups({
    clusters: [
      cnpgCluster('plan', 'plan-db'),
      cnpgCluster('plan', 'plan-agent-db'),
      cnpgCluster('x', 'missing-db'),
      cnpgCluster('y', 'stale-db'),
    ],
    backups: [
      cnpgRun('plan', 'plan-db', 'completed', '2026-12-16T03:00:00Z'),
      cnpgRun('plan', 'plan-db', 'failed', '2026-12-03T03:00:00Z', 'gammalt fel'),
      cnpgRun('plan', 'plan-agent-db', 'completed', '2026-12-16T03:00:00Z'),
      cnpgRun('plan', 'plan-agent-db', 'failed', '2026-12-16T04:00:00Z', 'barman saknas'),
      cnpgRun('y', 'stale-db', 'completed', '2026-12-10T03:00:00Z'),
    ],
    schedules: [
      {
        metadata: { namespace: 'plan', name: 'plan-db-daily' },
        spec: { cluster: { name: 'plan-db' }, schedule: '0 0 5 * * *', method: 'plugin' },
        status: { lastScheduleTime: '2026-12-15T05:00:00Z', nextScheduleTime: '2026-12-16T05:00:00Z' },
      },
    ],
  }, NOW)

  assert.deepEqual(result.summary, {
    clusters: 4,
    ok: 1,
    stale: 1,
    missing: 1,
    error: 1,
  })
  assert.deepEqual(
    result.clusters.map(cluster => [cluster.namespace, cluster.cluster, cluster.status]),
    [
      ['plan', 'plan-agent-db', 'error'],
      ['x', 'missing-db', 'missing'],
      ['y', 'stale-db', 'stale'],
      ['plan', 'plan-db', 'ok'],
    ],
  )
  const plan = result.clusters.find(cluster => cluster.cluster === 'plan-db')
  assert.equal(plan?.backupCount, 1)
  assert.equal(plan?.failedCount, 1)
  assert.equal(plan?.latestError, null)
  const agent = result.clusters.find(cluster => cluster.cluster === 'plan-agent-db')
  assert.equal(agent?.latestError, 'barman saknas')
  assert.equal(plan?.schedule, '0 0 5 * * *')
  assert.equal(plan?.nextScheduleAt, '2026-12-16T05:00:00Z')
})

test('utelämnar CNPG-kluster som är PR-previews ur backup-hälsan', () => {
  const preview = cnpgCluster('plan-pr-333', 'plan-db')
  preview.metadata = { ...preview.metadata, labels: { preview: 'true', 'pr-number': '333' } }
  const result = buildCnpgBackups({
    clusters: [
      preview,
      cnpgCluster('plan', 'plan-db'),
    ],
    backups: [
      cnpgRun('plan', 'plan-db', 'completed', '2026-12-16T03:00:00Z'),
    ],
    schedules: [],
  }, NOW)

  assert.deepEqual(result.summary, { clusters: 1, ok: 1, stale: 0, missing: 0, error: 0 })
  assert.deepEqual(result.clusters.map(cluster => cluster.namespace), ['plan'])
})
