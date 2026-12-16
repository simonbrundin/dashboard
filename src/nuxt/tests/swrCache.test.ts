import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSwrCache } from '../server/utils/swrCache.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flush() {
  await new Promise(resolve => setTimeout(resolve, 0))
}

test('cachar värdet under TTL', async () => {
  let clock = 0
  let calls = 0
  const cache = createSwrCache({ now: () => clock })
  const loader = async () => {
    calls++
    return calls
  }

  assert.equal(await cache.cached('k', loader, 1000), 1)
  clock = 500
  assert.equal(await cache.cached('k', loader, 1000), 1)
  assert.equal(calls, 1)
})

test('utgånget värde returneras direkt och uppdateras i bakgrunden', async () => {
  let clock = 0
  let calls = 0
  const next = deferred<number>()
  const cache = createSwrCache({ now: () => clock })
  const loader = () => {
    calls++
    return calls === 1 ? Promise.resolve(1) : next.promise
  }

  assert.equal(await cache.cached('k', loader, 1000), 1)
  clock = 2000

  // Svaret kommer från gamla värdet utan att vänta på nätverket.
  assert.equal(await cache.cached('k', loader, 1000), 1)
  assert.equal(calls, 2)

  next.resolve(2)
  await flush()
  assert.equal(await cache.cached('k', loader, 1000), 2)
  assert.equal(calls, 2)
})

test('samtidiga anrop delar en pågående uppdatering', async () => {
  let clock = 0
  let calls = 0
  const next = deferred<number>()
  const cache = createSwrCache({ now: () => clock })
  const loader = () => {
    calls++
    return calls === 1 ? Promise.resolve(1) : next.promise
  }

  await cache.cached('k', loader, 1000)
  clock = 2000

  const [a, b] = await Promise.all([
    cache.cached('k', loader, 1000),
    cache.cached('k', loader, 1000),
  ])
  assert.deepEqual([a, b], [1, 1])
  assert.equal(calls, 2)

  next.resolve(2)
  await flush()
})

test('misslyckad bakgrundsuppdatering behåller gamla värdet och backar av', async () => {
  let clock = 0
  let calls = 0
  const failing = deferred<number>()
  const cache = createSwrCache({ now: () => clock })
  const loader = () => {
    calls++
    if (calls === 1) return Promise.resolve(1)
    if (calls === 2) return failing.promise
    return Promise.resolve(2)
  }
  const ttl = 120_000

  await cache.cached('k', loader, ttl)
  clock = ttl + 1
  assert.equal(await cache.cached('k', loader, ttl), 1)
  assert.equal(calls, 2)

  failing.reject(new Error('källan nere'))
  await flush()

  // Under backoffen svarar cachen med gamla värdet utan ny hämtning.
  assert.equal(await cache.cached('k', loader, ttl), 1)
  assert.equal(calls, 2)

  clock += 60_001
  assert.equal(await cache.cached('k', loader, ttl), 1)
  assert.equal(calls, 3)
  await flush()
  assert.equal(await cache.cached('k', loader, ttl), 2)
})

test('misslyckad första hämtning kastas och görs om nästa gång', async () => {
  let calls = 0
  const cache = createSwrCache({ now: () => 0 })
  const loader = () => {
    calls++
    return calls === 1 ? Promise.reject(new Error('nere')) : Promise.resolve(7)
  }

  await assert.rejects(cache.cached('k', loader, 1000), /nere/)
  assert.equal(await cache.cached('k', loader, 1000), 7)
  assert.equal(calls, 2)
})
