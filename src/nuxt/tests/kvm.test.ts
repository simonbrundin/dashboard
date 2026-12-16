import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createPicokvmAutologinToken,
  extractPicokvmAuthToken,
  KvmUpstreamError,
  loginPicokvm,
  parseKvmActivePort,
  parseKvmPorts,
  parseKvmSwitchResult,
  verifyPicokvmAutologinToken,
} from '../server/utils/kvm.ts'

test('parseKvmPorts sorterar på port och hoppar över ogiltiga värden', () => {
  const computers = parseKvmPorts({
    ok: true,
    ports: { 'worker-2': 2, pxe: '16', 'worker-1': 1, broken: null, zero: 0 },
  })
  assert.deepEqual(computers, [
    { name: 'worker-1', port: 1 },
    { name: 'worker-2', port: 2 },
    { name: 'pxe', port: 16 },
  ])
  assert.deepEqual(parseKvmPorts({ ok: false }), [])
  assert.deepEqual(parseKvmPorts(null), [])
})

test('parseKvmActivePort läser aktiv port men inte felaktiga svar', () => {
  assert.equal(parseKvmActivePort({ ok: true, active: 3 }), 3)
  assert.equal(parseKvmActivePort({ ok: true, active: '4' }), 4)
  assert.equal(parseKvmActivePort({ ok: false, active: 3 }), null)
  assert.equal(parseKvmActivePort({ ok: true, active: null }), null)
})

test('parseKvmSwitchResult behåller requested och felmeddelande', () => {
  assert.deepEqual(parseKvmSwitchResult({ ok: true, requested: 3, active: 3 }), {
    ok: true,
    requested: 3,
    active: 3,
    error: undefined,
  })
  assert.deepEqual(parseKvmSwitchResult({ ok: false, error: 'serien svarar inte' }), {
    ok: false,
    requested: null,
    active: null,
    error: 'serien svarar inte',
  })
  assert.equal(parseKvmSwitchResult('nope').ok, false)
})
test('extractPicokvmAuthToken tar authToken ur Set-Cookie-listor', () => {
  assert.equal(
    extractPicokvmAuthToken(['session=1; Path=/', 'authToken=abc123; Path=/; HttpOnly']),
    'abc123',
  )
  assert.equal(extractPicokvmAuthToken('other=1; Path=/, authToken=xyz; Path=/'), 'xyz')
  assert.equal(extractPicokvmAuthToken(null), null)
  assert.equal(extractPicokvmAuthToken(['session=1; Path=/']), null)
})

test('loginPicokvm postar lösenordet och läser authToken', async () => {
  let calledUrl = ''
  let calledBody = ''
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calledUrl = String(url)
    calledBody = String(init?.body ?? '')
    return {
      ok: true,
      status: 200,
      headers: {
        getSetCookie: () => ['session=1; Path=/', 'authToken=hemlig; Path=/; HttpOnly'],
      },
    } as unknown as Response
  }) as unknown as typeof fetch

  const token = await loginPicokvm('http://10.10.10.81/', 'pw', fetchImpl)
  assert.equal(token, 'hemlig')
  assert.equal(calledUrl, 'http://10.10.10.81/auth/login-local')
  assert.deepEqual(JSON.parse(calledBody), { password: 'pw' })
})
test('loginPicokvm kastar KvmUpstreamError när token saknas', async () => {
  const fetchImpl = (async () => ({
    ok: true,
    status: 200,
    headers: { getSetCookie: () => ['session=1; Path=/'] },
  })) as unknown as typeof fetch

  await assert.rejects(
    () => loginPicokvm('http://10.10.10.81', 'pw', fetchImpl),
    KvmUpstreamError,
  )
})

test('loginPicokvm kastar KvmUpstreamError vid HTTP-fel', async () => {
  const fetchImpl = (async () => ({
    ok: false,
    status: 401,
    headers: { getSetCookie: () => [] },
  })) as unknown as typeof fetch

  await assert.rejects(
    () => loginPicokvm('http://10.10.10.81', 'pw', fetchImpl),
    KvmUpstreamError,
  )
})

test('autologin-token verifieras, avvisar manipulerade och utgångna tokens', () => {
  const secret = 'hemligt'
  const now = 1_700_000_000_000
  const token = createPicokvmAutologinToken(secret, now, 60_000)

  assert.equal(verifyPicokvmAutologinToken(token, secret, now + 1), true)
  assert.equal(verifyPicokvmAutologinToken(token, secret, now + 60_001), false)
  assert.equal(verifyPicokvmAutologinToken(token, 'annan', now), false)
  assert.equal(verifyPicokvmAutologinToken(`${token}x`, secret, now), false)
  assert.equal(verifyPicokvmAutologinToken('slöjd', secret, now), false)
  assert.equal(verifyPicokvmAutologinToken(token, '', now), false)
})
