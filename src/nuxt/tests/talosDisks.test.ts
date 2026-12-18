import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  byIdKind,
  deriveDiskType,
  isRealDisk,
  longhornDiskForMount,
  parseCosiResources,
  parseMountUsage,
  physicalDisksByNode,
  pickSelectorAlias,
  queryTalos,
  rotationalDisagrees,
  sameDevice,
  type TalosRunner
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

// ── Regressioner från diskvyn mot riktiga klustret (2026-12-03) ────────────

test('byIdKind klarar hela sökvägen, inte bara det korta namnet', () => {
  // COSI-symlinkarna är fullständiga sökvägar. Att bara matcha "ata-..."
  // gjorde att varje alias klassades som "other" och att inget
  // selektorförslag gavs - trots att enhetstestet med kort namn passerade.
  assert.equal(byIdKind('/dev/disk/by-id/ata-KINGSTON_SA400S37480G_50026B7686FADFDB'), 'ata')
  assert.equal(byIdKind('/dev/disk/by-id/usb-Shenzhen_YongzhenWeiye_DD564198338A1-0:0'), 'usb')
  assert.equal(byIdKind('/dev/disk/by-id/scsi-360000000000000000e00000000020001'), 'path')
  assert.equal(byIdKind('/dev/disk/by-id/mmc-asdfg_0x00002039'), 'other')
})

test('pickSelectorAlias fungerar på by-id-listan som COSI ger den', () => {
  const byId = [
    '/dev/disk/by-diskseq/30',
    '/dev/disk/by-id/ata-KINGSTON_SA400S37480G_50026B7686FADFDB',
    '/dev/disk/by-id/usb-Shenzhen_YongzhenWeiye_DD564198338A1-0:0',
    '/dev/disk/by-id/wwn-0x50026b7686fadfdb'
  ]
    .filter((link) => link.startsWith('/dev/disk/by-id/'))
    .map((link) => ({ path: link, kind: byIdKind(link) }))

  assert.equal(
    pickSelectorAlias(byId),
    '/dev/disk/by-id/ata-KINGSTON_SA400S37480G_50026B7686FADFDB'
  )
})

test('isRealDisk avvisar Longhorns iSCSI-volymer', () => {
  // Longhorn publicerar varje volym som en iSCSI-target. De syns som lokala
  // blockenheter på noden och erbjöds som "okonfigurerade diskar".
  const iscsi = {
    size: 107374182400,
    model: 'VIRTUAL-DISK',
    transport: 'iscsi',
    readonly: false,
    cdrom: false
  }

  assert.equal(isRealDisk('sdc', iscsi), false)
  assert.equal(isRealDisk('sdc', { ...iscsi, transport: 'usb' }), false, 'modellnamnet räcker')
  assert.equal(isRealDisk('sda', { ...iscsi, transport: 'usb', model: 'YongzhenWeiye' }), true)
})

test('deriveDiskType ser igenom USB-bryggans rotational-lögn', () => {
  // Alla USB-diskar i klustret rapporterar rotational: true, även SSD:erna.
  const bridge = (model: string, alias: string) => ({
    model,
    rotational: true,
    transport: 'usb',
    byId: [{ path: `/dev/disk/by-id/${alias}`, kind: byIdKind(`/dev/disk/by-id/${alias}`) }]
  })

  assert.deepEqual(
    deriveDiskType(bridge('YongzhenWeiye', 'ata-Intenso_SSD_Sata_III_2024040210153')),
    { kind: 'ssd', source: 'model' },
    'Intenso SSD bakom brygga'
  )
  assert.deepEqual(
    deriveDiskType(bridge('YongzhenWeiye', 'ata-KINGSTON_SA400S37480G_50026B7686FADFDB')),
    { kind: 'ssd', source: 'model' },
    'Kingston SA400 bakom brygga'
  )
  assert.deepEqual(
    deriveDiskType(bridge('Portable SSD', 'ata-SSD_AA000000000000012811')),
    { kind: 'ssd', source: 'model' },
    'Portable SSD'
  )
  assert.deepEqual(
    deriveDiskType(bridge('My Passport 0748', 'ata-WDC_WD20NMVW-11AV3S4_WD-WX31A5378957')),
    { kind: 'hdd', source: 'model' },
    'WD My Passport är en riktig rotationsdisk'
  )
  assert.deepEqual(
    deriveDiskType(bridge('DataTraveler 3.0', 'usb-Kingston_DataTraveler_3.0_E0D55E-0:0')),
    { kind: 'flash', source: 'model' },
    'USB-sticka'
  )
})

test('deriveDiskType använder rotational när transporten inte är USB', () => {
  assert.deepEqual(
    deriveDiskType({
      model: 'APPLE SSD AP0256M',
      rotational: false,
      transport: 'nvme',
      byId: []
    }),
    { kind: 'ssd', source: 'model' }
  )
  assert.deepEqual(
    deriveDiskType({ model: '', rotational: false, transport: 'mmc', byId: [] }),
    { kind: 'flash', source: 'model' },
    'eMMC räknas som flash'
  )
  assert.deepEqual(
    deriveDiskType({ model: '', rotational: true, transport: 'sata', byId: [] }),
    { kind: 'hdd', source: 'rotational' }
  )
  assert.deepEqual(
    deriveDiskType({ model: '', rotational: true, transport: 'usb', byId: [] }),
    { kind: 'unknown', source: 'unknown' },
    'utan ledtråd bakom USB gissar vi inte'
  )
})

test('deriveDiskType låter Longhorn-taggen vinna', () => {
  const disk = {
    model: 'YongzhenWeiye',
    rotational: true,
    transport: 'usb',
    byId: [{ path: '/dev/disk/by-id/usb-x', kind: 'usb' as const }]
  }

  assert.deepEqual(deriveDiskType(disk, ['ssd']), { kind: 'ssd', source: 'longhorn-tag' })
  assert.deepEqual(deriveDiskType(disk, ['hdd']), { kind: 'hdd', source: 'longhorn-tag' })
  assert.deepEqual(deriveDiskType(disk, ['usb-hdd']), { kind: 'hdd', source: 'longhorn-tag' })
})

test('rotationalDisagrees flaggar bryggans felrapportering', () => {
  assert.equal(rotationalDisagrees({ rotational: true }, 'ssd'), true)
  assert.equal(rotationalDisagrees({ rotational: true }, 'flash'), true)
  assert.equal(rotationalDisagrees({ rotational: true }, 'hdd'), false)
  assert.equal(rotationalDisagrees({ rotational: false }, 'ssd'), false)
})

test('longhornDiskForMount matchar standarddisken under /var', () => {
  // Standarddiskens sökväg är /var/lib/longhorn/ - en katalog inuti
  // monteringen /var. Exakt jämförelse gav pathExists: false på varje nod.
  const disks = {
    'default-disk-b30600000000': { path: '/var/lib/longhorn/' },
    'ssd-1': { path: '/var/mnt/ssd-1' }
  }

  assert.equal(longhornDiskForMount(disks, '/var'), 'default-disk-b30600000000')
  assert.equal(longhornDiskForMount(disks, '/var/mnt/ssd-1'), 'ssd-1')
  assert.equal(longhornDiskForMount(disks, null), null)
  assert.equal(longhornDiskForMount(disks, '/var/mnt/hdd-1'), null, 'ingen prefixmiss')
})

// ── Regressioner från diskvyn 2026-12-18 ────────────────────────────────────

test('longhornDiskForMount låter en egen montering äga sökvägen under /var', () => {
  // /var/mnt/ssd-1 ligger under EPHEMERALs /var men är en egen montering.
  // Utan den kontrollen associerades systemdisken (eMMC på /var) med ssd-1,
  // fick dess tagg och disktyp och visade samma Longhorn-rad två gånger.
  const disks = { 'ssd-1': { path: '/var/mnt/ssd-1' } }
  const mounts = ['/var', '/var/mnt/ssd-1']

  assert.equal(
    longhornDiskForMount(disks, '/var', mounts),
    null,
    'systemdisken ska inte ärva ssd-1'
  )
  assert.equal(longhornDiskForMount(disks, '/var/mnt/ssd-1', mounts), 'ssd-1')
  // Utan kännedom om de andra monteringarna finns inget att jämföra med.
  assert.equal(longhornDiskForMount(disks, '/var'), 'ssd-1')
})

test('queryTalos läser hela batchen när den lyckas', async () => {
  const calls: string[] = []
  const run: TalosRunner = async (_args, nodes) => {
    calls.push(nodes ?? '')
    return { success: true, stdout: 'batch', stderr: '' }
  }
  const parse = () =>
    new Map([
      ['10.10.10.21', ['a']],
      ['10.10.10.23', ['b']]
    ])

  const result = await queryTalos(['10.10.10.21', '10.10.10.23'], ['get', 'mounts'], parse, run)

  assert.deepEqual(calls, ['10.10.10.21,10.10.10.23'])
  assert.deepEqual(result.byNode.get('10.10.10.21'), ['a'])
  assert.deepEqual(result.byNode.get('10.10.10.23'), ['b'])
  assert.deepEqual(result.failures, [])
})

test('queryTalos frågar varje nod när en nod i batchen är nere', async () => {
  // talosctl avbryter hela anropet (exit 1, tom stdout) när en nod inte
  // svarar. Då ska övriga noder fortfarande läsas och den döda rapporteras.
  const calls: string[] = []
  const run: TalosRunner = async (_args, nodes) => {
    calls.push(nodes ?? '')
    if (nodes === '10.10.10.21,10.10.10.23') {
      return {
        success: false,
        stdout: '',
        stderr: '10.10.10.23: error getting server version: no route to host'
      }
    }
    if (nodes === '10.10.10.21') {
      return { success: true, stdout: 'ok-21', stderr: '' }
    }
    return {
      success: false,
      stdout: '',
      stderr: '10.10.10.23: error getting server version: no route to host\nandra raden'
    }
  }
  const parse = (output: string) =>
    new Map(
      output === 'ok-21' ? [['10.10.10.21', ['a']]] : []
    )

  const result = await queryTalos(['10.10.10.21', '10.10.10.23'], ['get', 'disks'], parse, run)

  assert.deepEqual(calls, ['10.10.10.21,10.10.10.23', '10.10.10.21', '10.10.10.23'])
  assert.deepEqual(result.byNode.get('10.10.10.21'), ['a'])
  assert.equal(result.byNode.has('10.10.10.23'), false)
  assert.deepEqual(result.failures, [
    { ip: '10.10.10.23', message: '10.10.10.23: error getting server version: no route to host' }
  ])
})

test('physicalDisksByNode rapporterar noden som inte svarade', async () => {
  // Felet som gjorde att hela diskvyn visade "saknar montering" 2026-12-17
  // och 2026-12-18: en tyst tom lista för alla noder i stället för en varning.
  const run: TalosRunner = async (_args, nodes) => {
    if (nodes?.includes(',')) {
      return { success: false, stdout: '', stderr: '10.10.10.23: no route to host' }
    }
    if (nodes === '10.10.10.26') {
      return { success: true, stdout: DISKS_YAML, stderr: '' }
    }
    return { success: false, stdout: '', stderr: '10.10.10.23: no route to host' }
  }

  const result = await physicalDisksByNode(['10.10.10.26', '10.10.10.23'], run)

  assert.deepEqual(
    result.byNode.get('10.10.10.26')?.map((disk) => disk.device),
    ['sda', 'sdc']
  )
  assert.deepEqual(result.failures.map((failure) => failure.ip), ['10.10.10.23'])
})

test('queryTalos ger inga anrop för en tom nodlista', async () => {
  let calls = 0
  const run: TalosRunner = async () => {
    calls++
    return { success: true, stdout: '', stderr: '' }
  }

  const result = await queryTalos<string>([], ['get', 'disks'], () => new Map(), run)

  assert.equal(calls, 0)
  assert.equal(result.byNode.size, 0)
  assert.deepEqual(result.failures, [])
})
