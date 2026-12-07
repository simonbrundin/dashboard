import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  entryForKind,
  formatBytes,
  formatPercent,
  kindForDiskType,
  kindFromName,
  nodeEntryBlock,
  replicaLabel,
  scheduledPercent,
  suggestDiskName,
  typeColor,
} from '../app/utils/disks.ts'

test('formatBytes väljer GB eller TB', () => {
  assert.equal(formatBytes(0), '0 GB')
  assert.equal(formatBytes(512 * 1024 ** 2), '0.5 GB')
  assert.equal(formatBytes(119 * 1024 ** 3), '119 GB')
  assert.equal(formatBytes(2 * 1024 ** 4), '2.0 TB')
})

test('formatPercent rundar bort bruset', () => {
  // Disksidan visade "54.01 % använt" innan den här fanns.
  assert.equal(formatPercent(54.01), '54 %')
  assert.equal(formatPercent(28.45), '28.5 %')
  assert.equal(formatPercent(0), '0 %')
  assert.equal(formatPercent(null), '–')
})

test('replicaLabel böjer replika rätt', () => {
  // "1 replikor" stod på sidan innan.
  assert.equal(replicaLabel(0), '0 replikor')
  assert.equal(replicaLabel(1), '1 replika')
  assert.equal(replicaLabel(2), '2 replikor')
})

test('scheduledPercent räknar nominellt mot diskens max', () => {
  const disk = (scheduled: number, max: number) => ({
    name: 'ssd-1',
    path: '/var/mnt/ssd-1',
    tags: [],
    allowScheduling: true,
    ready: true,
    schedulable: true,
    storageMaximumBytes: max,
    storageAvailableBytes: max,
    storageScheduledBytes: scheduled,
    replicaCount: 0,
    pathExists: true,
  })

  assert.equal(scheduledPercent(disk(0, 100)), 0)
  assert.equal(scheduledPercent(disk(50, 100)), 50)
  // Över 100 % är giltigt och betyder överprovisionering.
  assert.equal(scheduledPercent(disk(189, 100)), 189)
  // Noll max ska inte ge division med noll.
  assert.equal(scheduledPercent(disk(50, 0)), 0)
})

test('typeColor varnar för flash', () => {
  assert.equal(typeColor('ssd'), 'success')
  assert.equal(typeColor('flash'), 'warning')
  assert.equal(typeColor('hdd'), 'neutral')
  assert.equal(typeColor('unknown'), 'neutral')
})

test('kindForDiskType mappar flash till usb', () => {
  // flash och unknown far usb-prefixet: ingen tagg och ingen schemalaggning.
  // Att foresla ssd-1 till en USB-sticka var buggen som gjorde att stickorna
  // blev schemalagda i Longhorn.
  assert.equal(kindForDiskType('ssd'), 'ssd')
  assert.equal(kindForDiskType('hdd'), 'hdd')
  assert.equal(kindForDiskType('flash'), 'usb')
  assert.equal(kindForDiskType('unknown'), 'usb')
})

test('suggestDiskName räknar bara samma prefix', () => {
  assert.equal(suggestDiskName('ssd', []), 'ssd-1')
  assert.equal(suggestDiskName('ssd', ['ssd-1', 'ssd-3']), 'ssd-4')
  // Andra prefix ska inte påverka numreringen.
  assert.equal(suggestDiskName('ssd', ['usb-7', 'hdd-2']), 'ssd-1')
  assert.equal(suggestDiskName('usb', ['usb-1', 'usb-2']), 'usb-3')
  // Namn utan nummer ska inte ge NaN i nästa förslag.
  assert.equal(suggestDiskName('ssd', ['ssd-x']), 'ssd-1')
})

test('entryForKind följer namnkonventionen i infrastructure-repot', () => {
  // Kontraktet i talos/generate-longhorn-nodes.py: prefixet styr tagg och
  // schemaläggbarhet. usb-* har inga taggar och får aldrig schemaläggas.
  assert.deepEqual(entryForKind('/var/mnt/ssd-1', 'usb'), {
    path: '/var/mnt/ssd-1',
    tags: ['usb'],
    allowScheduling: false,
  })
  assert.deepEqual(entryForKind('/var/mnt/ssd-2', 'ssd'), {
    path: '/var/mnt/ssd-2',
    tags: ['ssd'],
    allowScheduling: true,
  })
  assert.deepEqual(entryForKind('/var/mnt/hdd-1', 'hdd'), {
    path: '/var/mnt/hdd-1',
    tags: ['hdd'],
    allowScheduling: true,
  })
})

test('nodeEntryBlock skriver tags bara när det finns några', () => {
  assert.equal(
    nodeEntryBlock('usb-1', entryForKind('/var/mnt/ssd-1', 'usb')),
    [
      '    usb-1:',
      '      path: /var/mnt/ssd-1',
      '      diskType: filesystem',
      '      tags:',
      '        - usb',
      '      allowScheduling: false',
      '      evictionRequested: false',
    ].join('\n'),
  )
  assert.equal(
    nodeEntryBlock('hdd-1', entryForKind('/var/mnt/hdd-1', 'hdd')),
    [
      '    hdd-1:',
      '      path: /var/mnt/hdd-1',
      '      diskType: filesystem',
      '      tags:',
      '        - hdd',
      '      allowScheduling: true',
      '      evictionRequested: false',
    ].join('\n'),
  )
})

test('kindFromName läser prefixet', () => {
  assert.equal(kindFromName('ssd-1'), 'ssd')
  assert.equal(kindFromName('hdd-2'), 'hdd')
  assert.equal(kindFromName('usb-1'), 'usb')
  // Okänt prefix ska inte gissas till ssd - då blir disken schemalagd.
  assert.equal(kindFromName('disk-7'), 'usb')
})
