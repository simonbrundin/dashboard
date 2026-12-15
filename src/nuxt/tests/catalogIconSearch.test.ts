import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  mergeCatalogIcons,
  parseIconifyIcon,
  searchCatalogIcons,
} from '../server/utils/catalogIconSearch.ts'

function jsonFetch(payload: unknown, calls?: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    calls?.push(String(input))
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
}

test('söker Lucide lokalt och returnerar collection:name', async () => {
  const results = await searchCatalogIcons('rocket', 72, jsonFetch({ icons: [] }))
  const rocket = results.find(option => option.icon === 'lucide:rocket')
  assert.ok(rocket)
  assert.equal(rocket.name, 'rocket')
  assert.equal(rocket.collection, 'lucide')
  assert.ok(results.some(option => option.icon === 'simple-icons:rocket'))
})

test('söker alla Iconify-samlingar och dedupliserar mot lokala träffar', async () => {
  const calls: string[] = []
  const results = await searchCatalogIcons(
    'rocket',
    72,
    jsonFetch({ icons: ['material-symbols:rocket', 'lucide:rocket', 'ogiltig'] }, calls),
  )

  assert.equal(calls.length, 1)
  assert.match(calls[0]!, /api\.iconify\.design\/search/)
  assert.match(calls[0]!, /query=rocket/)
  assert.ok(results.some(option => option.icon === 'material-symbols:rocket'))
  assert.equal(results.filter(option => option.icon === 'lucide:rocket').length, 1)
  assert.ok(!results.some(option => option.name === 'ogiltig'))
})

test('faller tillbaka på lokala ikoner om Iconify-sökningen misslyckas', async () => {
  const failingFetch = (async () => {
    throw new Error('nätverk nere')
  }) as typeof fetch

  const results = await searchCatalogIcons('github', 72, failingFetch)
  assert.ok(results.some(option => option.icon === 'simple-icons:github'))
})

test('tom sökning ger featured och anropar inte Iconify', async () => {
  let called = false
  const fetchSpy = (async () => {
    called = true
    return new Response('{}')
  }) as typeof fetch

  const results = await searchCatalogIcons('', 72, fetchSpy)
  assert.equal(called, false)
  assert.ok(results.length > 0)
  assert.ok(results.some(option => option.icon === 'lucide:server'))
})

test('parseIconifyIcon och mergeCatalogIcons', () => {
  assert.deepEqual(parseIconifyIcon('material-symbols:rocket'), {
    icon: 'material-symbols:rocket',
    name: 'rocket',
    collection: 'material-symbols',
  })
  assert.equal(parseIconifyIcon('utan-kolon'), null)
  assert.equal(parseIconifyIcon('mdi:'), null)
  assert.equal(parseIconifyIcon('bad prefix:rocket'), null)

  const merged = mergeCatalogIcons(
    [
      [{ icon: 'lucide:rocket', name: 'rocket', collection: 'lucide' }],
      [
        { icon: 'lucide:rocket', name: 'rocket', collection: 'lucide' },
        { icon: 'mdi:rocket', name: 'rocket', collection: 'mdi' },
      ],
    ],
    10,
  )
  assert.deepEqual(merged.map(option => option.icon), ['lucide:rocket', 'mdi:rocket'])
  assert.equal(mergeCatalogIcons([merged], 1).length, 1)
})
