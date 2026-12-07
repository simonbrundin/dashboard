import type { DiskType, LonghornDiskState } from '#shared/types/disks'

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

// ── Namnkonventionen ──────────────────────────────────────────────────────
//
// Prefixet på volymen är kontraktet i infrastructure-repot
// (talos/generate-longhorn-nodes.py): ssd-* får taggen ssd och schemaläggs,
// hdd-* får taggen hdd och schemaläggs, usb-* får taggen usb och schemaläggs
// aldrig. Vyn måste följa samma kontrakt - annars genererar den filer som
// generatorn underkänner, eller som schemalägger en USB-sticka.

export type DiskKind = 'ssd' | 'hdd' | 'usb'

const DISK_KIND_RULES: Record<
  DiskKind,
  { tags: string[]; allowScheduling: boolean }
> = {
  ssd: { tags: ['ssd'], allowScheduling: true },
  hdd: { tags: ['hdd'], allowScheduling: true },
  usb: { tags: ['usb'], allowScheduling: false },
}

/** En post i `spec.disks` på en Longhorn Node. */
export interface DiskEntrySpec {
  path: string
  tags: string[]
  allowScheduling: boolean
}

/**
 * Prefixet som hör till en disktyp.
 *
 * `flash` och `unknown` blir `usb`: en sticka får aldrig heta `ssd-*`, för då
 * blir den taggad som SSD och schemalagd. Okänd typ behandlas lika försiktigt.
 */
export function kindForDiskType(type: DiskType): DiskKind {
  if (type === 'ssd') return 'ssd'
  if (type === 'hdd') return 'hdd'
  return 'usb'
}

/** Prefixet i ett befintligt disknamn. Okänt prefix behandlas som `usb`. */
export function kindFromName(name: string): DiskKind {
  const prefix = name.split('-')[0]
  if (prefix === 'ssd' || prefix === 'hdd' || prefix === 'usb') return prefix
  return 'usb'
}

/** Nästa lediga namn för en typ: `ssd-1`, `ssd-4`, `usb-3`. */
export function suggestDiskName(
  kind: DiskKind,
  existing: readonly string[],
): string {
  const used = existing
    .filter((name) => name.startsWith(`${kind}-`))
    .map((name) => Number.parseInt(name.slice(kind.length + 1), 10))
    .filter((value) => Number.isFinite(value))
  return `${kind}-${Math.max(0, ...used) + 1}`
}

/** Diskposten som hör till ett namn: taggar och schemaläggning enligt prefixet. */
export function entryForKind(path: string, kind: DiskKind): DiskEntrySpec {
  const rule = DISK_KIND_RULES[kind]
  return { path, tags: [...rule.tags], allowScheduling: rule.allowScheduling }
}

/**
 * YAML-posten för `spec.disks` i `resources/node-<nod>.yaml`.
 *
 * `tags` skrivs bara när det finns taggar - en `usb-`-disk ska inte ha en tom
 * tagglista, och `evictionRequested` måste anges eftersom fältet saknar
 * CRD-default.
 */
export function nodeEntryBlock(name: string, entry: DiskEntrySpec): string {
  const lines = [
    `    ${name}:`,
    `      path: ${entry.path}`,
    '      diskType: filesystem',
  ]
  if (entry.tags.length) {
    lines.push('      tags:')
    for (const tag of entry.tags) lines.push(`        - ${tag}`)
  }
  lines.push(`      allowScheduling: ${entry.allowScheduling}`)
  lines.push('      evictionRequested: false')
  return lines.join('\n')
}
