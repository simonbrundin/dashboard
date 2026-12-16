import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  formatCertDays,
  formatResponseTime,
  formatUptime,
  parsePrometheusMetrics,
  sortMonitorsBySeverity,
  statusLabel,
  summarizeMonitors
} from '../shared/utils/uptimeKuma.ts'
import type { UptimeKumaMonitor } from '../shared/types/uptimeKuma.ts'

/** Antalet blanksteg i formateringen är ett hårt blanksteg, som normaliseras. */
function normalise(text: string): string {
  return text.replace(/\u00a0/g, ' ')
}

const METRICS = `
# HELP monitor_status Monitor Status (1 = UP, 0 = DOWN, 2 = PENDING, 3 = MAINTENANCE)
# TYPE monitor_status gauge
monitor_status{monitor_id="1",monitor_name="api",monitor_url="https://api.example.com",monitor_type="http"} 1
monitor_response_time{monitor_id="1",monitor_name="api",monitor_url="https://api.example.com",monitor_type="http"} 42
monitor_uptime_ratio{monitor_id="1",monitor_name="api",monitor_url="https://api.example.com",window="1d"} 0.9999
monitor_uptime_ratio{monitor_id="1",monitor_name="api",monitor_url="https://api.example.com",window="30d"} 0.99
monitor_uptime_ratio{monitor_id="1",monitor_name="api",monitor_url="https://api.example.com",window="365d"} 0.95
monitor_cert_days_remaining{monitor_id="1",monitor_name="api",monitor_url="https://api.example.com"} 47
monitor_status{monitor_id="2",monitor_name="sajt",monitor_url="https://simonbrundin.com",monitor_type="http"} 0
monitor_response_time{monitor_id="2",monitor_name="sajt",monitor_url="https://simonbrundin.com",monitor_type="http"} 3500
monitor_uptime_ratio{monitor_id="2",monitor_name="sajt",monitor_url="https://simonbrundin.com",window="1d"} 0.5
monitor_status{monitor_id="3",monitor_name="backup",monitor_url="https://backup.example.com",monitor_type="http"} 2
monitor_status{monitor_id="4",monitor_name="planerad",monitor_url="https://planerad.example.com",monitor_type="http"} 3
monitor_cert_is_valid{monitor_id="1",monitor_name="api",monitor_url="https://api.example.com"} 1
`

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
    ...overrides
  }
}

test('läser en monitor per monitor_id ur Prometheus-metrics', () => {
  const { monitors } = parsePrometheusMetrics(METRICS)

  assert.deepEqual(
    monitors.map(entry => entry.id),
    ['1', '2', '3', '4']
  )
})

test('kopplar svarstid, upptid och certdagar till rätt monitor', () => {
  const api = parsePrometheusMetrics(METRICS).monitors.find(entry => entry.id === '1')

  assert.ok(api)
  assert.equal(api.name, 'api')
  assert.equal(api.url, 'https://api.example.com')
  assert.equal(api.status, 1)
  assert.equal(api.responseTime, 42)
  assert.equal(api.uptime1d, 99.99)
  assert.equal(api.uptime30d, 99)
  assert.equal(api.uptime365d, 95)
  assert.equal(api.certDaysRemaining, 47)
})

test('läser upptid per fönster utan att fönstren skriver över varandra', () => {
  const api = parsePrometheusMetrics(METRICS).monitors.find(entry => entry.id === '1')

  assert.equal(api?.uptime1d, 99.99)
  assert.equal(api?.uptime30d, 99)
  assert.equal(api?.uptime365d, 95)
})

test('räknar samman monitorerna per status', () => {
  const { summary } = parsePrometheusMetrics(METRICS)

  assert.deepEqual(summary, {
    total: 4,
    up: 1,
    down: 1,
    pending: 1,
    maintenance: 1
  })
})

test('visar en monitor utan status som väntande i stället för nere', () => {
  const text = 'monitor_response_time{monitor_id="9",monitor_name="okand"} 12'
  const monitor = parsePrometheusMetrics(text).monitors[0]

  assert.equal(monitor?.status, 2)
  assert.equal(monitor?.responseTime, 12)
})

test('hoppar över rader utan monitor_id och kommentarer', () => {
  const text = [
    '# TYPE monitor_status gauge',
    'monitor_status 1',
    'process_cpu_seconds_total 12.5',
    'monitor_status{monitor_id="1",monitor_name="api"} 1'
  ].join('\n')

  assert.equal(parsePrometheusMetrics(text).monitors.length, 1)
})

test('använder monitor_id som namn när namnet saknas', () => {
  const text = 'monitor_status{monitor_id="17"} 1'

  assert.equal(parsePrometheusMetrics(text).monitors[0]?.name, '17')
})

test('sorterar nere först och uppe sist', () => {
  const monitors = [
    monitor({ id: 'up', name: 'a', status: 1 }),
    monitor({ id: 'maintenance', name: 'b', status: 3 }),
    monitor({ id: 'down', name: 'c', status: 0 }),
    monitor({ id: 'pending', name: 'd', status: 2 })
  ]

  assert.deepEqual(
    sortMonitorsBySeverity(monitors).map(entry => entry.id),
    ['down', 'pending', 'maintenance', 'up']
  )
})

test('sorterar monitorer med samma status på namn', () => {
  const monitors = [
    monitor({ id: '1', name: 'zeta' }),
    monitor({ id: '2', name: 'alfa' })
  ]

  assert.deepEqual(
    sortMonitorsBySeverity(monitors).map(entry => entry.name),
    ['alfa', 'zeta']
  )
})

test('muterar inte listan som sorteras', () => {
  const monitors = [
    monitor({ id: 'up', status: 1 }),
    monitor({ id: 'down', status: 0 })
  ]

  sortMonitorsBySeverity(monitors)

  assert.deepEqual(
    monitors.map(entry => entry.id),
    ['up', 'down']
  )
})

test('sammanställer en tom lista till nollor', () => {
  assert.deepEqual(summarizeMonitors([]), {
    total: 0,
    up: 0,
    down: 0,
    pending: 0,
    maintenance: 0
  })
})

test('översätter statuskoder till text', () => {
  assert.equal(statusLabel(0), 'Nere')
  assert.equal(statusLabel(1), 'Uppe')
  assert.equal(statusLabel(2), 'Väntar')
  assert.equal(statusLabel(3), 'Underhåll')
})

test('formaterar svarstid, upptid och certdagar', () => {
  assert.equal(formatResponseTime(42.4), '42 ms')
  assert.equal(formatResponseTime(0.4), '< 1 ms')
  assert.equal(formatResponseTime(null), '–')

  assert.equal(formatUptime(99.99), '99,99 %')
  assert.equal(formatUptime(100), '100 %')
  assert.equal(formatUptime(null), '–')

  assert.equal(formatCertDays(47.6), '48 d')
  assert.equal(formatCertDays(null), '–')

  assert.equal(normalise(formatResponseTime(1234.5)), '1 235 ms')
})
