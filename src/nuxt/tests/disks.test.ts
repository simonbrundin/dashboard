import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  formatBytes,
  formatPercent,
  replicaLabel,
  scheduledPercent,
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
