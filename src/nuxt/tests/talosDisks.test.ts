import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  byIdKind,
  isRealDisk,
  parseCosiResources,
  parseMountUsage,
  pickSelectorAlias,
  sameDevice
} from '../server/utils/talosDisks.ts'

/**
 * Fixturen är klippt ur `talosctl -n 10.10.10.26 get disks -o yaml` - samma
 * fält och samma form som i drift, inklusive att USB-bryggans alias ligger
 * bredvid diskens eget ata-alias.
 */
const DISKS_YAML = `node: 10.10.10.26
metadata:
    namespace: runtime
    type: Disks.block.talos.dev
    id: loop0
    version: 2
spec:
    dev_path: /dev/loop0
    size: 4096
    readonly: true
    cdrom: false
---
node: 10.10.10.26
metadata:
    namespace: runtime
    type: Disks.block.talos.dev
    id: sda
    version: 2
spec:
    dev_path: /dev/sda
    size: 480103981056
    pretty_size: 480 GB
    readonly: false
    cdrom: false
    model: YongzhenWeiye
    transport: usb
    rotational: true
    symlinks:
        - /dev/disk/by-diskseq/30
        - /dev/disk/by-id/ata-KINGSTON_SA400S37480G_50026B7686FADFDB
        - /dev/disk/by-id/usb-Shenzhen_YongzhenWeiye_DD564198338A1-0:0
        - /dev/disk/by-id/wwn-0x50026b7686fadfdb
        - /dev/disk/by-path/platform-xhci-hcd.0.auto-usb-0:1:1.0-scsi-0:0:0:0
        - /dev/disk/by-uuid/47f1cbfe-edbf-48f0-bf1c-b8e9aebf4da1
---
node: 10.10.10.26
metadata:
    namespace: runtime
    type: Disks.block.talos.dev
    id: sdb
    version: 2
spec:
    dev_path: /dev/sdb
    size: 104857600
    readonly: false
    cdrom: true
---
node: 10.10.10.26
metadata:
    namespace: runtime
    type: Disks.block.talos.dev
    id: sdc
    version: 2
spec:
    dev_path: /dev/sdc
    size: 62000000000
    readonly: false
    cdrom: false
    transport: usb
    rotational: false
    symlinks:
        - /dev/disk/by-id/usb-Kingston_DataTraveler_3.0_E0D55E62DBDE188027130071-0:0
`

test('parseCosiResources behåller metadata.id och nod', () => {
  const resources = parseCosiResources(DISKS_YAML)

  assert.equal(resources.length, 4)
  assert.deepEqual(
    resources.map((resource) => resource.id),
    ['loop0', 'sda', 'sdb', 'sdc']
  )
  assert.equal(resources[1]?.node, '10.10.10.26')
  assert.equal(resources[1]?.spec.rotate ?? undefined, undefined)
  assert.equal(resources[1]?.spec.transport, 'usb')
})

test('parseCosiResources tål tom och trasig indata', () => {
  assert.deepEqual(parseCosiResources(''), [])
  assert.deepEqual(parseCosiResources('   \n  '), [])
})

test('isRealDisk filtrerar bort loop, cdrom, readonly och små enheter', () => {
  const byId = new Map(
    parseCosiResources(DISKS_YAML).map((resource) => [resource.id, resource.spec])
  )

  assert.equal(isRealDisk('loop0', byId.get('loop0')!), false, 'loop-enhet')
  assert.equal(isRealDisk('sda', byId.get('sda')!), true, 'riktig disk')
  assert.equal(isRealDisk('sdb', byId.get('sdb')!), false, 'cdrom')
  assert.equal(isRealDisk('', {}), false, 'tomt id')
  // Noderna har virtuella enheter på 105 MB och 1,1 GB som inte är lagring.
  assert.equal(isRealDisk('sdd', { size: 104857600 }), false, '105 MB')
  assert.equal(isRealDisk('sde', { size: 1100000000 }), false, '1,1 GB')
  assert.equal(isRealDisk('sdf', { size: 32 * 1024 ** 3 }), true, '32 GiB')
})

test('byIdKind skiljer diskens identitet från bryggans', () => {
  assert.equal(byIdKind('ata-KINGSTON_SA400S37480G_50026B7686FADFDB'), 'ata')
  assert.equal(byIdKind('nvme-eui.002538'), 'nvme')
  assert.equal(byIdKind('usb-Shenzhen_YongzhenWeiye_DD564198338A1-0:0'), 'usb')
  assert.equal(byIdKind('wwn-0x50026b7686fadfdb'), 'wwn')
  assert.equal(byIdKind('uuid-47f1cbfe'), 'uuid')
  assert.equal(byIdKind('diskseq-30'), 'diskseq')
})

test('pickSelectorAlias väljer diskens eget alias före bryggans', () => {
  const byId = [
    byIdKind('wwn-0x50026b7686fadfdb') && {
      path: '/dev/disk/by-id/wwn-0x50026b7686fadfdb',
      kind: byIdKind('wwn-0x50026b7686fadfdb')
    },
    {
      path: '/dev/disk/by-id/usb-Shenzhen_YongzhenWeiye_DD564198338A1-0:0',
      kind: byIdKind('usb-Shenzhen_YongzhenWeiye_DD564198338A1-0:0')
    },
    {
      path: '/dev/disk/by-id/ata-KINGSTON_SA400S37480G_50026B7686FADFDB',
      kind: byIdKind('ata-KINGSTON_SA400S37480G_50026B7686FADFDB')
    }
  ] as const

  assert.equal(
    pickSelectorAlias(byId),
    '/dev/disk/by-id/ata-KINGSTON_SA400S37480G_50026B7686FADFDB',
    'ata-aliaset ska vinna över usb-bryggans'
  )
})

test('pickSelectorAlias faller tillbaka på usb när disken saknar eget alias', () => {
  const byId = [
    {
      path: '/dev/disk/by-id/usb-Kingston_DataTraveler_3.0_E0D55E62DBDE188027130071-0:0',
      kind: byIdKind('usb-Kingston_DataTraveler_3.0_E0D55E62DBDE188027130071-0:0')
    }
  ] as const

  assert.equal(
    pickSelectorAlias(byId),
    '/dev/disk/by-id/usb-Kingston_DataTraveler_3.0_E0D55E62DBDE188027130071-0:0'
  )
  assert.equal(pickSelectorAlias([]), null)
})

test('parseMountUsage tolkar tabellen från talosctl mounts', () => {
  const output = [
    'NODE          FILESYSTEM   SIZE(GB)   USED(GB)   AVAILABLE(GB)   PERCENT USED   MOUNTED ON',
    '10.10.10.26   /dev/sda     447.1      24.4       400.6           5.46           /var/mnt/ssd-1',
    '10.10.10.26   /dev/sdc     57.3       4.5        52.8            7.85           /var',
    '10.10.10.26   none         1.0        0.0        1.0             0.00           /tmp'
  ].join('\n')

  const usage = parseMountUsage(output).get('10.10.10.26')

  assert.equal(usage?.length, 2, 'rader utan /dev/-filsystem ska hoppas över')
  assert.equal(usage?.[0]?.mountPoint, '/var/mnt/ssd-1')
  assert.equal(usage?.[0]?.availableGb, 400.6)
})

test('sameDevice känner igen partitioner på samma disk', () => {
  assert.equal(sameDevice('sda', '/dev/sda'), true)
  assert.equal(sameDevice('sda', '/dev/sda1'), true)
  assert.equal(sameDevice('mmcblk1', '/dev/mmcblk1p6'), true)
  assert.equal(sameDevice('sda', '/dev/sdb1'), false)
  assert.equal(sameDevice('sda', 'none'), false)
  // /dev/sda10 ska inte förväxlas med /dev/sda1
  assert.equal(sameDevice('sda', '/dev/sda10'), true)
  assert.equal(sameDevice('sda', '/dev/sdab'), false)
})
