import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TalosUpgradeRun, TalosUpgradeStep } from '../shared/types/talosUpgrade.ts'
import {
  MAX_LOG_ENTRIES,
  appendLog,
  buildUpgradePlan,
  installerImageForVersion,
  installerImageParts,
  parseInstallImages,
  parseKubernetesNodes,
  parseRunningSchematics,
  parseRwxConsumers,
  parseTalosVersion,
  reconcileRun,
  shortenDetail
} from '../server/utils/talosUpgradePlan.ts'
import {
  nextStepIndex,
  runProgress
} from '#shared/utils/talosUpgradeRun'
import { parseEtcdStatusRows } from '../server/utils/talosEtcd.ts'

// Utdrag ur `talosctl get machineconfig -o yaml -n <alla noder>`: två
// dokument med olika scheman (Pi-overlay respektive Radxa + extensions).
const MACHINECONFIG_YAML = `node: 10.10.10.11
metadata:
    namespace: config
    type: MachineConfigs.config.talos.dev
    id: v1alpha1
spec: |
    version: v1alpha1
    machine:
        install:
            image: factory.talos.dev/metal-installer/ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9:v1.14.1
            diskSelector:
                match: disk.dev_path == "/dev/sda"
---
node: 10.10.10.21
metadata:
    namespace: config
    type: MachineConfigs.config.talos.dev
    id: v1alpha1
spec: |
    version: v1alpha1
    machine:
        install:
            image: factory.talos.dev/metal-installer/b2bda8664a9e63afcddc80b9d351ec25b6c465a5c143383e8aa579278c439b25:v1.14.1
            diskSelector:
                match: disk.serial == "0x00002039"
`

const ETCD_STATUS = `NODE          MEMBER             DB SIZE   IN USE           LEADER             RAFT INDEX   RAFT TERM   RAFT APPLIED INDEX   LEARNER   PROTOCOL   STORAGE   ERRORS
10.10.10.12   83d29f633552cb78   143 MB    46 MB (31.91%)   83d29f633552cb78   17244027     34          17244027             false     3.7.4      3.7.0     `

test('installationsimagen bevarar nodens schema och byter bara tagg', () => {
  const image =
    'factory.talos.dev/metal-installer/ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9:v1.14.1'

  assert.deepEqual(installerImageParts(image), {
    repo: 'factory.talos.dev/metal-installer/ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9',
    schematic: 'ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9'
  })

  assert.equal(
    installerImageForVersion(image, '1.14.7'),
    'factory.talos.dev/metal-installer/ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9:v1.14.7'
  )
  assert.equal(
    installerImageForVersion(image, 'v1.14.7'),
    'factory.talos.dev/metal-installer/ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9:v1.14.7'
  )
})

test('en image som inte är en factory-installer avvisas', () => {
  assert.equal(installerImageForVersion('ghcr.io/siderolabs/installer:v1.14.7', '1.14.7'), undefined)
  assert.equal(installerImageForVersion('factory.talos.dev/metal-installer/inte-hex:v1.14.1', '1.14.7'), undefined)
  assert.deepEqual(installerImageParts(''), undefined)
})

test('installationsimages läses per nod ur machineconfig', () => {
  const images = parseInstallImages(MACHINECONFIG_YAML)

  assert.equal(images.size, 2)
  assert.match(images.get('10.10.10.11') ?? '', /ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9:v1\.14\.1$/)
  assert.match(images.get('10.10.10.21') ?? '', /b2bda8664a9e63afcddc80b9d351ec25b6c465a5c143383e8aa579278c439b25:v1\.14\.1$/)
})

test('image-rader som inte är installer-images ignoreras', () => {
  const images = parseInstallImages(`node: 10.10.10.11
spec: |
    machine:
        kubelet:
            image: ghcr.io/siderolabs/kubelet:v1.37.0
        install:
            image: factory.talos.dev/metal-installer/ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9:v1.14.1
`)

  assert.equal(images.size, 1)
  assert.match(images.get('10.10.10.11') ?? '', /metal-installer/)
})

const EXTENSIONS_YAML = `node: 10.10.10.11
metadata:
    namespace: runtime
    type: ExtensionStatuses.runtime.talos.dev
    id: 0
    version: 1
spec:
    image: 0.sqsh
    metadata:
        name: schematic
        version: ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9
---
node: 10.10.10.21
metadata:
    namespace: runtime
    type: ExtensionStatuses.runtime.talos.dev
    id: 0
    version: 1
spec:
    image: 0.sqsh
    metadata:
        name: schematic
        version: 376567988ad370138ad8b2698212367b8edcb69b5fd68c80be1f2ec7d603b4ba
`

test('körda scheman läses per nod ur extension-status', () => {
  const schematics = parseRunningSchematics(EXTENSIONS_YAML)

  assert.equal(schematics.size, 2)
  assert.equal(
    schematics.get('10.10.10.11'),
    'ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9'
  )
  assert.equal(
    schematics.get('10.10.10.21'),
    '376567988ad370138ad8b2698212367b8edcb69b5fd68c80be1f2ec7d603b4ba'
  )
})

test('resursens egen version förväxlas inte med schema-id:t', () => {
  // metadata.version: 1 står före name: schematic - bara version-raden efter
  // namnraden är schema-id:t.
  const schematics = parseRunningSchematics(`node: 10.10.10.13
metadata:
    version: 7
spec:
    metadata:
        name: schematic
        version: 376567988ad370138ad8b2698212367b8edcb69b5fd68c80be1f2ec7d603b4ba
`)

  assert.equal(schematics.get('10.10.10.13'), '376567988ad370138ad8b2698212367b8edcb69b5fd68c80be1f2ec7d603b4ba')
})

test('Talos-versionen läses ur medlemslistans operativsystem', () => {
  assert.equal(parseTalosVersion('Talos (v1.14.7)'), '1.14.7')
  assert.equal(parseTalosVersion('Talos (v1.14.1)'), '1.14.1')
  assert.equal(parseTalosVersion(''), 'unknown')
  assert.equal(parseTalosVersion('Talos (unknown)'), 'unknown')
})

test('planen lägger controlplanes först och hoppar över noder som redan är klara', () => {
  const plan = buildUpgradePlan(
    [
      { nodeId: 'worker-2', ip: '10.10.10.22', role: 'worker', currentVersion: '1.14.1' },
      { nodeId: 'controlplane-2', ip: '10.10.10.12', role: 'controlplane', currentVersion: '1.14.7' },
      { nodeId: 'controlplane-1', ip: '10.10.10.11', role: 'controlplane', currentVersion: '1.14.1' },
      { nodeId: 'worker-1', ip: '10.10.10.21', role: 'worker', currentVersion: '1.14.1' }
    ],
    'v1.14.7'
  )

  assert.deepEqual(
    plan.map((step) => `${step.nodeId}:${step.state}`),
    [
      'controlplane-1:pending',
      'controlplane-2:skipped',
      'worker-1:pending',
      'worker-2:pending'
    ]
  )
  assert.equal(plan[0]?.targetVersion, '1.14.7')
  assert.equal(plan[1]?.message, 'Redan på v1.14.7')
})

test('nästa steg hoppar över klara, övergivna och redan körda noder', () => {
  const steps: TalosUpgradeStep[] = [
    createStep('controlplane-1', 'done'),
    createStep('controlplane-2', 'skipped'),
    createStep('controlplane-3', 'aborted'),
    createStep('worker-1', 'failed'),
    createStep('worker-2', 'pending')
  ]

  assert.equal(nextStepIndex(steps), 3)
  assert.equal(nextStepIndex([createStep('worker-1', 'done')]), -1)
})

test('förloppet räknar klara och överhoppade noder som färdiga', () => {
  const run = createRun([
    createStep('controlplane-1', 'done'),
    createStep('controlplane-2', 'done'),
    createStep('controlplane-3', 'skipped'),
    createStep('worker-1', 'failed'),
    createStep('worker-2', 'pending')
  ])

  assert.deepEqual(runProgress(run), {
    total: 5,
    done: 2,
    failed: 1,
    skipped: 1,
    percent: 60
  })
})

test('en körande körning utan livstecken markeras som avbruten', () => {
  const run: TalosUpgradeRun = {
    ...createRun([
      createStep('controlplane-1', 'done'),
      { ...createStep('controlplane-2', 'upgrading'), ip: '10.10.10.12' }
    ]),
    heartbeatAt: '2026-12-02T12:00:00.000Z'
  }

  const { run: reconciled, changed } = reconcileRun(run, {
    now: Date.parse('2026-12-02T12:05:00.000Z'),
    active: false,
    staleMs: 90_000
  })

  assert.equal(changed, true)
  assert.equal(reconciled.status, 'interrupted')
  assert.equal(reconciled.steps[1]?.state, 'pending')
  assert.match(reconciled.error ?? '', /controlplane-2/)
  assert.match(reconciled.log.at(-1)?.message ?? '', /talosctl version -n 10\.10\.10\.12/)
})

test('en körning som processen driver lämnas orörd', () => {
  const run = createRun([createStep('controlplane-1', 'upgrading')])

  const { changed } = reconcileRun(run, {
    now: Date.now(),
    active: true,
    staleMs: 90_000
  })

  assert.equal(changed, false)
})

test('en färsk körning utan ägare lämnas orörd (annan replika kan äga den)', () => {
  const run: TalosUpgradeRun = {
    ...createRun([createStep('controlplane-1', 'upgrading')]),
    heartbeatAt: new Date().toISOString()
  }

  const { changed } = reconcileRun(run, {
    now: Date.now(),
    active: false,
    staleMs: 90_000
  })

  assert.equal(changed, false)
})

test('loggen kapas när den blir för lång', () => {
  const log = 'a'.repeat(MAX_LOG_ENTRIES).split('').map((_, index) => ({
    at: new Date(index * 1000).toISOString(),
    level: 'info' as const,
    message: `rad ${index}`
  }))

  const next = appendLog(log, {
    at: new Date().toISOString(),
    level: 'info' as const,
    message: 'sista'
  })

  assert.equal(next.length, MAX_LOG_ENTRIES)
  assert.equal(next.at(-1)?.message, 'sista')
  assert.equal(next[0]?.message, 'rad 1')
})

test('etcd-statusrader tolkas med hälsa per medlem', () => {
  const rows = parseEtcdStatusRows(ETCD_STATUS)

  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.node, '10.10.10.12')
  assert.equal(rows[0]?.member, '83d29f633552cb78')
  assert.equal(rows[0]?.healthy, true)
  assert.equal(rows[0]?.errors, '')
})

test('etcd-statusrader med fel markeras som ohälsosamma', () => {
  const rows = parseEtcdStatusRows(`${ETCD_STATUS.split('\n')[0]}
10.10.10.13   199a9f61a6dc6e1b   0 B       0 B    -   1   1   1   false   3.7.4   3.7.0   context deadline exceeded`)

  assert.equal(rows[0]?.healthy, false)
  assert.equal(rows[0]?.errors, 'context deadline exceeded')
})

test('långa felmeddelanden kortas men behåller början och slutet', () => {
  const evictions = Array.from({ length: 40 }, (_, index) => `error when evicting pods/"instance-manager-${index}"`).join(' | ')
  const detail = `${evictions} | context deadline exceeded`

  const shortened = shortenDetail(detail)

  assert.ok(shortened.length <= 400, `blev ${shortened.length} tecken`)
  assert.match(shortened, /^error when evicting pods/)
  assert.match(shortened, /context deadline exceeded$/)
  assert.equal(shortenDetail('kort fel'), 'kort fel')
  assert.equal(shortenDetail('  radbrytning\n  här  '), 'radbrytning här')
})

test('Kubernetes-noder tolkas med Ready, version och cordon', () => {
  const nodes = parseKubernetesNodes({
    items: [
      {
        metadata: { name: 'controlplane-1' },
        spec: { unschedulable: true },
        status: {
          nodeInfo: { kubeletVersion: 'v1.37.0' },
          conditions: [
            { type: 'Ready', status: 'True' },
            { type: 'MemoryPressure', status: 'False' }
          ]
        }
      },
      {
        metadata: { name: 'worker-1' },
        status: {
          nodeInfo: { kubeletVersion: 'v1.37.0' },
          conditions: [{ type: 'Ready', status: 'False' }]
        }
      }
    ]
  })

  assert.deepEqual(nodes.get('controlplane-1'), {
    ready: true,
    version: '1.37.0',
    cordoned: true
  })
  assert.deepEqual(nodes.get('worker-1'), {
    ready: false,
    version: '1.37.0',
    cordoned: false
  })
  assert.equal(parseKubernetesNodes(null).size, 0)
})

function createStep(nodeId: string, state: TalosUpgradeStep['state']): TalosUpgradeStep {
  return {
    nodeId,
    ip: '10.10.10.11',
    role: nodeId.startsWith('controlplane') ? 'controlplane' : 'worker',
    fromVersion: '1.14.1',
    targetVersion: '1.14.7',
    state,
    attempts: 0
  }
}

function createRun(steps: TalosUpgradeStep[]): TalosUpgradeRun {
  return {
    id: 'run-1',
    kind: 'talos',
    status: 'running',
    phase: 'Uppgraderar',
    targetVersion: '1.14.7',
    steps,
    log: [],
    checks: [],
    currentStepIndex: 0,
    startedAt: '2026-12-02T12:00:00.000Z',
    updatedAt: '2026-12-02T12:00:00.000Z',
    heartbeatAt: '2026-12-02T12:00:00.000Z',
    cancelRequested: false
  }
}

test('parseRwxConsumers plockar bara poddar med RWX-volymer', () => {
  const pods = {
    items: [
      {
        metadata: { name: 'bazarr-abc', namespace: 'arr-stack' },
        spec: {
          volumes: [
            { persistentVolumeClaim: { claimName: 'arr-stack-media' } },
            { persistentVolumeClaim: { claimName: 'bazarr-config' } }
          ]
        }
      },
      {
        metadata: { name: 'prowlarr-abc', namespace: 'arr-stack' },
        spec: { volumes: [{ persistentVolumeClaim: { claimName: 'prowlarr-config' } }] }
      },
      {
        metadata: { name: 'no-volume', namespace: 'arr-stack' },
        spec: { volumes: [{ emptyDir: {} }] }
      }
    ]
  }
  const pvcs = {
    items: [
      { metadata: { name: 'arr-stack-media', namespace: 'arr-stack' }, spec: { accessModes: ['ReadWriteMany'] } },
      { metadata: { name: 'bazarr-config', namespace: 'arr-stack' }, spec: { accessModes: ['ReadWriteOnce'] } },
      { metadata: { name: 'prowlarr-config', namespace: 'arr-stack' }, spec: { accessModes: ['ReadWriteOnce'] } }
    ]
  }

  assert.deepEqual(parseRwxConsumers(pods, pvcs), [
    { namespace: 'arr-stack', name: 'bazarr-abc', claim: 'arr-stack-media' }
  ])
})

test('parseRwxConsumers tar en pod en gang aven om den har flera RWX-volymer', () => {
  const pods = {
    items: [
      {
        metadata: { name: 'calibre-abc', namespace: 'calibre' },
        spec: {
          volumes: [
            { persistentVolumeClaim: { claimName: 'shelfmark-books' } },
            { persistentVolumeClaim: { claimName: 'cwa-library' } }
          ]
        }
      }
    ]
  }
  const pvcs = {
    items: [
      { metadata: { name: 'shelfmark-books', namespace: 'calibre' }, spec: { accessModes: ['ReadWriteMany'] } },
      { metadata: { name: 'cwa-library', namespace: 'calibre' }, spec: { accessModes: ['ReadWriteMany'] } }
    ]
  }

  assert.equal(parseRwxConsumers(pods, pvcs).length, 1)
})

test('parseRwxConsumers tål tomma och saknade listor', () => {
  assert.deepEqual(parseRwxConsumers(null, null), [])
  assert.deepEqual(parseRwxConsumers({ items: [] }, { items: [] }), [])

  // PVC i en annan namespace far inte matcha en pod med samma claim-namn.
  const pods = {
    items: [{ metadata: { name: 'p', namespace: 'a' }, spec: { volumes: [{ persistentVolumeClaim: { claimName: 'data' } }] } }]
  }
  const pvcs = {
    items: [{ metadata: { name: 'data', namespace: 'b' }, spec: { accessModes: ['ReadWriteMany'] } }]
  }

  assert.deepEqual(parseRwxConsumers(pods, pvcs), [])
})
