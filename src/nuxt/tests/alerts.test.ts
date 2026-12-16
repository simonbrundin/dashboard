import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeSilences,
  alertLabelSignature,
  buildAlertSilenceRequest,
  buildAlertsSummary,
  formatAlertForCopy,
  isValidAlertSilenceId,
  mergeAlerts,
  normalizeSeverity,
  parseAlertSilenceDraft,
  parseAlertmanagerAlerts,
  parseAlertmanagerSilences,
  parsePrometheusAlerts,
  silenceMatchersForScope,
  sortAlerts,
} from '../shared/utils/alerts.ts'

const prometheusPayload = {
  status: 'success',
  data: {
    alerts: [
      {
        labels: {
          alertname: 'KubeJobFailed',
          severity: 'warning',
          namespace: 'stk',
          job_name: 'matchi-verify-29955000',
        },
        annotations: {
          summary: 'Job failed to complete.',
          description: 'Job stk/matchi-verify-29955000 failed.',
          runbook_url: 'https://runbooks.example.com/kubejobfailed',
        },
        state: 'firing',
        activeAt: '2026-12-16T01:00:00Z',
        value: '1e+00',
      },
      {
        labels: { alertname: 'LonghornVolumeBackupStale', severity: 'warning' },
        annotations: { summary: 'Backup is stale.' },
        state: 'pending',
        activeAt: '2026-12-16T02:00:00Z',
        value: '2e+00',
      },
      {
        labels: { alertname: 'Watchdog', severity: 'none' },
        annotations: { summary: 'Always firing.' },
        state: 'firing',
        activeAt: '2026-12-07T18:01:43Z',
      },
      { labels: {}, annotations: {}, state: 'firing' },
    ],
  },
}

const alertmanagerPayload = [
  {
    labels: {
      severity: 'warning',
      namespace: 'stk',
      alertname: 'KubeJobFailed',
      job_name: 'matchi-verify-29955000',
    },
    annotations: {},
    startsAt: '2026-12-16T01:00:00Z',
    endsAt: '2026-12-16T05:00:00Z',
    status: { state: 'suppressed', silencedBy: ['silence-1'], inhibitedBy: [] },
  },
  {
    labels: { alertname: 'AlertmanagerOnlyAlert', severity: 'critical' },
    annotations: { summary: 'Bara i Alertmanager.' },
    startsAt: '2026-12-16T03:00:00Z',
    status: { state: 'active', silencedBy: [], inhibitedBy: ['inhibit-1'] },
  },
  {
    labels: {
      alertname: 'Watchdog',
      severity: 'none',
      prometheus: 'kube-prometheus-stack/kube-prometheus-stack-prometheus',
    },
    annotations: { summary: 'Always firing.' },
    startsAt: '2026-12-07T13:58:13Z',
    status: { state: 'active', silencedBy: [], inhibitedBy: [] },
  },
]

test('tolkar Prometheus-larm och normaliserar allvarlighetsgrad', () => {
  const alerts = parsePrometheusAlerts(prometheusPayload)
  assert.equal(alerts.length, 3)
  assert.equal(normalizeSeverity('CRITICAL'), 'critical')
  assert.equal(normalizeSeverity('warning'), 'warning')
  assert.equal(normalizeSeverity(undefined), 'unknown')

  const job = alerts.find(alert => alert.alertname === 'KubeJobFailed')
  assert.ok(job)
  assert.equal(job.severity, 'warning')
  assert.equal(job.state, 'firing')
  assert.equal(job.summary, 'Job failed to complete.')
  assert.equal(job.runbookUrl, 'https://runbooks.example.com/kubejobfailed')
  assert.equal(job.value, '1e+00')
  assert.equal(job.silenced, false)
  assert.equal(job.id, alertLabelSignature(job.labels))

  const backup = alerts.find(alert => alert.alertname === 'LonghornVolumeBackupStale')
  assert.equal(backup?.state, 'pending')
  assert.equal(backup?.runbookUrl, null)

  assert.deepEqual(parsePrometheusAlerts(null), [])
  assert.deepEqual(parsePrometheusAlerts({ status: 'error' }), [])
  assert.deepEqual(parsePrometheusAlerts({ status: 'success', data: { alerts: 'fel' } }), [])
})

test('tolkar Alertmanager-larm och silences', () => {
  const amAlerts = parseAlertmanagerAlerts(alertmanagerPayload)
  assert.equal(amAlerts.length, 3)
  assert.deepEqual(amAlerts[0]?.silencedBy, ['silence-1'])
  assert.equal(amAlerts[1]?.inhibitedBy[0], 'inhibit-1')

  const silences = parseAlertmanagerSilences([
    {
      id: 'silence-1',
      matchers: [
        { name: 'alertname', value: 'KubeJobFailed', isRegex: false, isEqual: true },
        { name: 'namespace', value: 'stk', isRegex: true },
      ],
      startsAt: '2026-12-16T00:00:00Z',
      endsAt: '2099-01-01T00:00:00Z',
      createdAt: '2026-12-16T00:00:00Z',
      createdBy: 'simon',
      comment: 'Underhåll',
      status: { state: 'active' },
    },
    {
      id: 'silence-old',
      matchers: [],
      endsAt: '2025-01-01T00:00:00Z',
      createdBy: 'simon',
      comment: 'Gammal',
      status: { state: 'expired' },
    },
    { id: 'icke-silence' },
    { matchers: [] },
  ])

  assert.equal(silences.length, 3)
  assert.deepEqual(silences[0]?.matchers, [
    { name: 'alertname', value: 'KubeJobFailed', isRegex: false, isEqual: true },
    { name: 'namespace', value: 'stk', isRegex: true, isEqual: true },
  ])
  assert.equal(silences[0]?.state, 'active')
  const active = activeSilences(silences, Date.parse('2026-12-16T12:00:00Z'))
  assert.deepEqual(active.map(silence => silence.id), ['silence-1', 'icke-silence'])
  assert.deepEqual(parseAlertmanagerSilences({}), [])
})

test('sätter ihop Prometheus- och Alertmanager-larm utan dubbletter', () => {
  const merged = mergeAlerts(
    parsePrometheusAlerts(prometheusPayload),
    parseAlertmanagerAlerts(alertmanagerPayload),
  )

  assert.equal(merged.length, 4)
  const job = merged.find(alert => alert.alertname === 'KubeJobFailed')
  assert.equal(job?.silenced, true)
  assert.deepEqual(job?.silenceIds, ['silence-1'])
  assert.equal(job?.state, 'firing')

  const only = merged.find(alert => alert.alertname === 'AlertmanagerOnlyAlert')
  assert.ok(only)
  assert.equal(only.severity, 'critical')
  assert.equal(only.state, 'firing')
  assert.equal(only.inhibited, true)
  assert.equal(only.activeAt, '2026-12-16T03:00:00Z')
  assert.equal(only.summary, 'Bara i Alertmanager.')

  const watchdogs = merged.filter(alert => alert.alertname === 'Watchdog')
  assert.equal(watchdogs.length, 1)
})

test('summerar och sorterar larm', () => {
  const merged = mergeAlerts(
    parsePrometheusAlerts(prometheusPayload),
    parseAlertmanagerAlerts(alertmanagerPayload),
  )
  const summary = buildAlertsSummary(merged, [], Date.parse('2026-12-16T12:00:00Z'))
  assert.deepEqual(summary, {
    total: 4,
    firing: 3,
    pending: 1,
    critical: 1,
    warning: 2,
    info: 0,
    none: 1,
    silenced: 1,
    inhibited: 1,
    activeSilences: 0,
  })

  const sorted = sortAlerts(merged)
  assert.deepEqual(sorted.map(alert => [alert.severity, alert.state, alert.alertname]), [
    ['critical', 'firing', 'AlertmanagerOnlyAlert'],
    ['warning', 'firing', 'KubeJobFailed'],
    ['warning', 'pending', 'LonghornVolumeBackupStale'],
    ['none', 'firing', 'Watchdog'],
  ])
})

test('formaterar larminfo för clipboard', () => {
  const merged = mergeAlerts(
    parsePrometheusAlerts(prometheusPayload),
    parseAlertmanagerAlerts(alertmanagerPayload),
  )
  const job = merged.find(alert => alert.alertname === 'KubeJobFailed')
  assert.ok(job)
  const text = formatAlertForCopy(job)

  assert.match(text, /^Larm: KubeJobFailed$/m)
  assert.match(text, /^Allvarlighetsgrad: warning$/m)
  assert.match(text, /^Status: firing$/m)
  assert.match(text, /^Tystad: ja$/m)
  assert.match(text, /^Inhiberad: nej$/m)
  assert.match(text, /^Tystnad-ID:n: silence-1$/m)
  assert.match(text, /^Aktiv sedan: 2026-12-16T01:00:00Z$/m)
  assert.match(text, /^Värde: 1e\+00$/m)
  assert.match(text, /^Sammanfattning: Job failed to complete\.$/m)
  assert.match(text, /^Beskrivning: Job stk\/matchi-verify-29955000 failed\.$/m)
  assert.match(text, /^Runbook: https:\/\/runbooks\.example\.com\/kubejobfailed$/m)
  assert.ok(text.includes('Labels:\nalertname=KubeJobFailed\njob_name=matchi-verify-29955000\nnamespace=stk\nseverity=warning'))
  assert.ok(text.includes('Annotations:\ndescription=Job stk/matchi-verify-29955000 failed.\nrunbook_url=https://runbooks.example.com/kubejobfailed\nsummary=Job failed to complete.'))
})

test('silenceMatchersForScope bygger matchers för valt omfång', () => {
  const labels = { alertname: 'KubeJobFailed', namespace: 'stk', severity: 'warning' }

  assert.deepEqual(silenceMatchersForScope(labels, 'alertname'), [
    { name: 'alertname', value: 'KubeJobFailed', isRegex: false, isEqual: true },
  ])
  assert.deepEqual(silenceMatchersForScope(labels, 'namespace'), [
    { name: 'alertname', value: 'KubeJobFailed', isRegex: false, isEqual: true },
    { name: 'namespace', value: 'stk', isRegex: false, isEqual: true },
  ])
  assert.deepEqual(silenceMatchersForScope(labels, 'instance'), [
    { name: 'alertname', value: 'KubeJobFailed', isRegex: false, isEqual: true },
    { name: 'namespace', value: 'stk', isRegex: false, isEqual: true },
    { name: 'severity', value: 'warning', isRegex: false, isEqual: true },
  ])
})

test('parseAlertSilenceDraft validerar och normaliserar', () => {
  const parsed = parseAlertSilenceDraft({
    labels: { alertname: 'KubeJobFailed', namespace: 'stk' },
    scope: 'namespace',
    durationMinutes: 60,
    comment: '  Underhåll  ',
  })
  if (!parsed.ok) throw new Error(parsed.error)
  assert.deepEqual(parsed.value, {
    scope: 'namespace',
    durationMinutes: 60,
    comment: 'Underhåll',
    labels: { alertname: 'KubeJobFailed', namespace: 'stk' },
  })

  const defaultComment = parseAlertSilenceDraft({
    labels: { alertname: 'X' },
    durationMinutes: 15,
  })
  if (!defaultComment.ok) throw new Error(defaultComment.error)
  assert.equal(defaultComment.value.comment, 'Tystad från dashboarden')
  assert.equal(defaultComment.value.scope, 'instance')

  assert.equal(parseAlertSilenceDraft(null).ok, false)
  assert.equal(parseAlertSilenceDraft({ labels: {}, durationMinutes: 15 }).ok, false)
  assert.equal(parseAlertSilenceDraft({ labels: { alertname: 'X' }, durationMinutes: 0 }).ok, false)
  assert.equal(parseAlertSilenceDraft({ labels: { alertname: 'X' }, durationMinutes: 7 * 24 * 60 + 1 }).ok, false)
  assert.equal(parseAlertSilenceDraft({ labels: { alertname: 'X' }, scope: 'namespace', durationMinutes: 15 }).ok, false)
  assert.equal(parseAlertSilenceDraft({ labels: { 'bad label': 'x', alertname: 'X' }, durationMinutes: 15 }).ok, false)
})

test('buildAlertSilenceRequest sätter start och slut utifrån varaktigheten', () => {
  const draft = {
    scope: 'alertname' as const,
    durationMinutes: 90,
    comment: 'Test',
    labels: { alertname: 'KubeJobFailed' },
  }
  const now = Date.parse('2026-12-16T12:00:00Z')

  assert.deepEqual(buildAlertSilenceRequest(draft, 'simon@example.com', now), {
    matchers: [
      { name: 'alertname', value: 'KubeJobFailed', isRegex: false, isEqual: true },
    ],
    startsAt: '2026-12-16T12:00:00.000Z',
    endsAt: '2026-12-16T13:30:00.000Z',
    createdBy: 'simon@example.com',
    comment: 'Test',
  })
})

test('isValidAlertSilenceId accepterar bara säkra id:n', () => {
  assert.equal(isValidAlertSilenceId('5d8d7c1a-2b3c-4d5e-8f90-1234567890ab'), true)
  assert.equal(isValidAlertSilenceId('abc-123'), true)
  assert.equal(isValidAlertSilenceId(''), false)
  assert.equal(isValidAlertSilenceId('../../api'), false)
  assert.equal(isValidAlertSilenceId('a b'), false)
  assert.equal(isValidAlertSilenceId(123), false)
})
