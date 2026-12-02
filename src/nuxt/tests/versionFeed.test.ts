import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  compareVersionsDesc, kubernetesMinorList, minorOf,
  normalizeVersion, parseStableVersions, selectVersionWindow
} from '../server/utils/versionFeed.ts'

test('normalizeVersion', () => {
  assert.equal(normalizeVersion('v1.14.7'), '1.14.7')
  assert.equal(normalizeVersion('1.15.0-beta.1'), undefined)
  assert.equal(normalizeVersion('v1.14'), undefined)
  assert.equal(normalizeVersion(42), undefined)
})

test('compareVersionsDesc sorterar numeriskt', () => {
  assert.deepEqual(['1.9.0','1.10.2','1.10.10','1.2.0'].sort(compareVersionsDesc), ['1.10.10','1.10.2','1.9.0','1.2.0'])
})

test('minorOf ger major.minor', () => {
  assert.equal(minorOf('1.14.7'), '1.14')
})

test('parseStableVersions filtrerar forhandsslipp och dedupar', () => {
  assert.deepEqual(parseStableVersions(['v1.14.7','v1.15.0-beta.1','v1.14.6','v1.14.7','v1.13.13']), ['1.14.7','1.14.6','1.13.13'])
  assert.deepEqual(parseStableVersions(undefined), [])
})

test('selectVersionWindow tar nyaste patchen per minor', () => {
  assert.deepEqual(selectVersionWindow(['1.14.7','1.14.6','1.14.1','1.13.13','1.13.2','1.12.9','1.12.1']), ['1.14.7','1.13.13','1.12.9'])
})

test('selectVersionWindow med korande version utanfor fonstret', () => {
  assert.deepEqual(selectVersionWindow(['1.14.7','1.14.6','1.13.13','1.12.9'], '1.12.1'), ['1.14.7','1.13.13','1.12.9','1.12.1'])
})

test('selectVersionWindow utan dubblett', () => {
  assert.deepEqual(selectVersionWindow(['1.14.7','1.13.13'], '1.14.7'), ['1.14.7','1.13.13'])
})

test('selectVersionWindow tom lista', () => {
  assert.deepEqual(selectVersionWindow([]), [])
  assert.deepEqual(selectVersionWindow(['1.14.7'], 'unknown'), ['1.14.7'])
})

test('kubernetesMinorList', () => {
  assert.deepEqual(kubernetesMinorList('1.37.3'), ['1.37','1.36','1.35'])
  assert.deepEqual(kubernetesMinorList('1.37.3', 2), ['1.37','1.36'])
  assert.deepEqual(kubernetesMinorList('inte-en-version'), [])
})
