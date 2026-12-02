import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseMemberBlock, parseMembers } from '../server/utils/talosMembers.ts'
import {
  createCpuUsageTracker,
  parseCosiDocs,
  parseMounts
} from '../server/utils/talosResources.ts'
import { machineCounters } from '../server/utils/talosGrpc.ts'
import { parseEtcdStatus } from '../server/utils/talosEtcd.ts'
import { parseRole } from '../server/utils/talosIdentity.ts'
import {
  talosctlArgs,
  TALOS_ENDPOINTS,
  TALOS_NODES,
  talosInstallerImage,
  talosNodeIp
} from '../server/utils/talos.ts'

const MEMBER_YAML = `node: 10.10.10.11
metadata:
    namespace: cluster
    type: Members.cluster.talos.dev
    id: controlplane-1
    version: 14
    owner: cluster.MemberController
    phase: running
    created: 2026-08-31T17:01:35Z
    updated: 2026-11-26T22:12:11Z
spec:
    nodeId: y9I7JA0oWcToIRLdUhk09sx9BgnFe93sSquf5jHPYnO
    addresses:
        - 10.10.10.11
        - 2a0d:3341:a000:6841:e65f:1ff:fea0:8083
    hostname: controlplane-1
    machineType: controlplane
    operatingSystem: Talos (v1.14.1)
    controlPlane:
        port: 6443
---
node: 10.10.10.21
metadata:
    namespace: cluster
    type: Members.cluster.talos.dev
    id: worker-1
    phase: running
    created: 2026-08-31T17:02:00Z
    updated: 2026-11-26T22:12:11Z
spec:
    nodeId: abc123
    addresses:
        - 10.10.10.21
    hostname: worker-1
    machineType: worker
    operatingSystem: Talos (v1.14.1)
`

test('talosctl-argumenten innehåller config, noder och kommandot', () => {
  const args = talosctlArgs(['get', 'members', '-o', 'yaml'])

  assert.deepEqual(args.slice(0, 2), ['--talosconfig', process.env.HOME + '/.talos/config'])
  assert.equal(args[2], '--nodes')
  assert.equal(args[3], TALOS_ENDPOINTS[0])
  assert.deepEqual(args.slice(4), ['get', 'members', '-o', 'yaml'])
})

test('flera noder anges som en kommaseparerad lista', () => {
  const args = talosctlArgs(['service'], '10.10.10.11,10.10.10.21')

  assert.equal(args[3], '10.10.10.11,10.10.10.21')
  assert.equal(args.filter((a) => a === '--nodes').length, 1)
})

test('nodtabellen är den kanoniska kartan över klustret', () => {
  assert.equal(TALOS_NODES.length, 12)
  assert.equal(talosNodeIp('controlplane-2'), '10.10.10.12')
  assert.equal(talosNodeIp('worker-9'), '10.10.10.29')
  assert.equal(talosNodeIp('finns-inte'), undefined)
})

test('medlemslistan tolkas till en medlem per nod', () => {
  const members = parseMembers(MEMBER_YAML)

  assert.equal(members.length, 2)
  assert.equal(members[0]?.id, 'controlplane-1')
  assert.equal(members[0]?.machineType, 'controlplane')
  assert.equal(members[0]?.ip, '10.10.10.11')
  assert.equal(members[0]?.operatingSystem, 'Talos (v1.14.1)')
  assert.equal(members[0]?.phase, 'running')
  assert.equal(members[0]?.controlPlanePort, 6443)
  assert.equal(members[1]?.id, 'worker-1')
  assert.equal(members[1]?.machineType, 'worker')
  assert.equal(members[1]?.controlPlanePort, undefined)
})

test('ett medlemsblock utan id eller hostname ignoreras', () => {
  assert.equal(parseMemberBlock('hostname: worker-1\n'), null)
  assert.equal(parseMemberBlock('id: worker-1\n'), null)
})

test('resurser utan medlemsmarkörer hoppas över', () => {
  assert.deepEqual(parseMembers('node: 10.10.10.11\nmetadata:\n    namespace: cluster\n'), [])
})

test('COSI-dokument parsas per nod', () => {
  const docs = parseCosiDocs(`node: 10.10.10.11
spec:
    total: 7935600
---
node: 10.10.10.21
spec:
    total: 4000000
`)

  assert.equal(docs.length, 2)
  assert.equal(docs[0]?.node, '10.10.10.11')
  assert.equal(docs[0]?.spec.total, 7935600)
  assert.equal(docs[1]?.node, '10.10.10.21')
})

test('CPU-användning räknas ut som delta mellan två läsningar', () => {
  const tracker = createCpuUsageTracker()

  // Första läsningen saknar referens - ingen användning kan räknas ut.
  assert.equal(tracker(new Map([['10.10.10.11', { busy: 100, total: 200 }]])).size, 0)

  const usage = tracker(new Map([['10.10.10.11', { busy: 150, total: 400 }]]))
  assert.equal(usage.get('10.10.10.11'), 25)
})

test('CPU-delta klipps till 0-100 procent', () => {
  const tracker = createCpuUsageTracker()
  tracker(new Map([['n', { busy: 0, total: 100 }]]))

  const usage = tracker(new Map([['n', { busy: 500, total: 200 }]]))
  assert.equal(usage.get('n'), 100)
})

test('en oförändrad mätning bär vidare föregående användning', () => {
  const tracker = createCpuUsageTracker()
  tracker(new Map([['n', { busy: 10, total: 100 }]]))
  tracker(new Map([['n', { busy: 30, total: 200 }]]))

  const usage = tracker(new Map([['n', { busy: 30, total: 200 }]]))
  assert.equal(usage.get('n'), 20)
})

test('mounts-tabellen tolkas med rätt kolumnindelning', () => {
  const disks = parseMounts(`NODE FILESYSTEM SIZE(GB) USED(GB) AVAILABLE(GB) PERCENT USED MOUNTED ON
10.10.10.11 /dev/sda6 125.66 5.90 119.76 4.69% /var
10.10.10.11 tmpfs 0.50 0.10 0.40 20.00% /run
10.10.10.21 /dev/sda6 125.66 20.00 105.66 15.92% /var
`)

  const controlPlane = disks.get('10.10.10.11')
  assert.equal(controlPlane?.length, 1, 'tmpfs ska filtreras bort')
  assert.equal(controlPlane?.[0]?.filesystem, '/dev/sda6')
  assert.equal(controlPlane?.[0]?.size, 125.66)
  assert.equal(controlPlane?.[0]?.used, 5.9)
  assert.equal(controlPlane?.[0]?.available, 119.76)
  assert.equal(controlPlane?.[0]?.usagePercent, 4.7)
  assert.equal(controlPlane?.[0]?.mountPoint, '/var')
  assert.equal(disks.get('10.10.10.21')?.length, 1)
})

test('MachineService-svaret blir räknare', () => {
  const counters = machineCounters(
    { readSectors: '11549', writeSectors: '630393646' },
    { rxBytes: '165487365216', txBytes: '208062722237' }
  )

  assert.deepEqual(counters, {
    readSectors: 11549,
    writeSectors: 630393646,
    rxBytes: 165487365216,
    txBytes: 208062722237
  })
})

test('etcd-statusen tolkas med rätt kolumner', () => {
  const health = parseEtcdStatus(`NODE          MEMBER             DB SIZE   IN USE           LEADER             RAFT INDEX   RAFT TERM   RAFT APPLIED INDEX   LEARNER   PROTOCOL   STORAGE   ERRORS
10.10.10.11   50b0f7c3297c1e4e   126 MB    44 MB (35.30%)   199a9f61a6dc6e1b   16134815     29          16134815             false     3.7.1      3.7.0
`)

  assert.equal(health.healthy, true)
  assert.equal(health.memberHealthy, true)
  assert.equal(health.leader, '199a9f61a6dc6e1b')
})

test('etcd-status med fel rapporteras som ohälsosam', () => {
  const health = parseEtcdStatus(`NODE          MEMBER             DB SIZE   IN USE           LEADER             RAFT INDEX   RAFT TERM   RAFT APPLIED INDEX   LEARNER   PROTOCOL   STORAGE   ERRORS
10.10.10.11   50b0f7c3297c1e4e   126 MB    44 MB (35.30%)   199a9f61a6dc6e1b   16134815     29          16134815             false     3.7.1      3.7.0     raft: no leader
`)

  assert.equal(health.healthy, false)
  assert.equal(health.memberHealthy, true)
})

test('tom etcd-status ger ingen medlem', () => {
  assert.deepEqual(parseEtcdStatus(''), {
    healthy: false,
    memberHealthy: false
  })
})

test('rollen plockas ut ur certifikatets subject', () => {
  assert.equal(parseRole('O=os:admin'), 'os:admin')
  assert.equal(parseRole('CN=admin,O=os:operator'), 'os:operator')
  assert.equal(parseRole('CN=admin'), '')
})

test('varje nod får sin egen installationsbild - aldrig en gemensam schematic', () => {
  const images = TALOS_NODES.map((node) => talosInstallerImage(node.id))

  // Fyra plattformar i klustret: RPi4, Rock4C+, Rock4SE och Mac mini (amd64).
  assert.equal(new Set(images).size, 4)
  assert.ok(
    talosInstallerImage('controlplane-1')?.endsWith(
      'ee21ef4a5ef808a9b7484cc0dda0f25075021691c8c09a276591eedb638ea1f9'
    )
  )
  assert.equal(talosInstallerImage('finns-inte'), undefined)
})
