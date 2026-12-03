import type { LonghornDiskState } from '#shared/types/disks'

/**
 * Formatering för diskvyn.
 *
 * Ligger här i stället för i sidan eftersom både sidan och DiskLonghornRow
 * behöver dem. `app/utils` auto-importeras av Nuxt.
 */

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 GB'
  const gb = bytes / 1024 ** 3
  if (gb >= 1000) return `${(gb / 1000).toFixed(1)} TB`
  return `${gb.toFixed(gb < 10 ? 1 : 0)} GB`
}

/** Procent med högst en decimal - "54 %" i stället för "54.01 %". */
export function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '–'
  const rounded = Math.round(value * 10) / 10
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} %`
}

/** "1 replika" men "3 replikor". */
export function replicaLabel(count: number): string {
  return count === 1 ? '1 replika' : `${count} replikor`
}

/**
 * Schemalagt utrymme i procent av diskens max.
 *
 * Över 100 % betyder att volymernas nominella storlek överstiger diskens
 * fysiska - Longhorn räknar nominellt, inte faktiskt använt.
 */
export function scheduledPercent(disk: LonghornDiskState): number {
  if (!disk.storageMaximumBytes) return 0
  return Math.round(
    (disk.storageScheduledBytes / disk.storageMaximumBytes) * 100,
  )
}

/** Färg på typbadgen. Flash varnas eftersom det inte bör användas. */
export function typeColor(type: string): 'success' | 'warning' | 'neutral' {
  if (type === 'ssd') return 'success'
  if (type === 'flash') return 'warning'
  return 'neutral'
}

/** Etikett för varifrån disktypen kommer - så gissning inte ser ut som fakta. */
export const TYPE_SOURCE_LABEL: Record<string, string> = {
  'longhorn-tag': 'enligt Longhorn-taggen',
  model: 'enligt diskens modellnamn',
  rotational: 'enligt rotational (ingen USB-brygga)',
  unknown: 'kunde inte avgöras',
}
