import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'
import {
  PORTAL_ACTION_LABELS,
  parsePortalAdminList,
  parsePortalAuditQuery,
  portalActionLabel,
  portalCan,
  resolvePortalRole,
} from '../shared/utils/portalAuth.ts'
import {
  decodeJwtToken,
  identityFromClaims,
  validateIdTokenClaims,
} from '../shared/utils/portalIdentity.ts'
import {
  clearJwksCache,
  loadJwks,
  verifyIdTokenWithKeys,
  type PortalJwk,
} from '../server/utils/portalIdentity.ts'

const ISSUER = 'https://auth.simonbrundin.com'
const AUDIENCE = '392027778305753717'

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function makeToken(
  payload: Record<string, unknown>,
  options: {
    kid?: string
    privateKey: ReturnType<typeof generateKeyPairSync>['privateKey']
    header?: Record<string, unknown>
  },
): string {
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: options.kid ?? 'key-1',
    ...options.header,
  }
  const signingInput = `${base64urlJson(header)}.${base64urlJson(payload)}`
  const signature = sign('RSA-SHA256', Buffer.from(signingInput), options.privateKey)
    .toString('base64url')
  return `${signingInput}.${signature}`
}

function testKey(kid = 'key-1') {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const publicJwk = pair.publicKey.export({ format: 'jwk' }) as Record<string, unknown>
  const jwk: PortalJwk = {
    kty: 'RSA',
    kid,
    alg: 'RS256',
    use: 'sig',
    n: String(publicJwk.n),
    e: String(publicJwk.e),
  }
  return { privateKey: pair.privateKey, jwk }
}

function validClaims(nowSeconds: number): Record<string, unknown> {
  return {
    iss: ISSUER,
    sub: '346062090475757945',
    aud: AUDIENCE,
    exp: nowSeconds + 300,
    iat: nowSeconds - 10,
    email: 'simonbrundin@gmail.com',
    preferred_username: 'simonbrundin',
    name: 'Simon Brundin',
  }
}

test('parsePortalAdminList trimmar, sänker bokstäver och tar bort dubbletter', () => {
  assert.deepEqual(
    parsePortalAdminList(' SimonBrundin@gmail.com , simonbrundin, , SIMONBRUNDIN@gmail.com '),
    ['simonbrundin@gmail.com', 'simonbrundin'],
  )
  assert.deepEqual(parsePortalAdminList(undefined), [])
  assert.deepEqual(parsePortalAdminList(''), [])
})

test('resolvePortalRole: admin matchar e-post, användarnamn eller sub', () => {
  const admins = ['simonbrundin@gmail.com']

  assert.equal(
    resolvePortalRole({ email: 'simonbrundin@gmail.com', username: 'simonbrundin', subject: '1' }, admins),
    'admin',
  )
  assert.equal(
    resolvePortalRole({ email: 'NyAnvändare@example.com', username: 'ny', subject: '2' }, admins),
    'viewer',
  )

  assert.equal(resolvePortalRole({ username: 'Alice', subject: '3' }, ['alice']), 'admin')
  assert.equal(resolvePortalRole({ subject: '42' }, ['42']), 'admin')
  assert.equal(resolvePortalRole({ email: 'a@b.c' }, []), 'viewer')
})

test('portalCan kräver admin för alla skrivande åtgärder', () => {
  assert.equal(portalCan('admin', 'talos.reboot'), true)
  assert.equal(portalCan('viewer', 'talos.reboot'), false)
  assert.equal(portalCan('anonymous', 'catalog.reconcile'), false)
  assert.equal(portalCan('admin', 'models.import'), true)
})

test('portalActionLabel har svensk etikett och faller tillbaka på id', () => {
  assert.equal(portalActionLabel('catalog.rollback'), PORTAL_ACTION_LABELS['catalog.rollback'])
  assert.equal(portalActionLabel('okänd.åtgärd'), 'okänd.åtgärd')
})

test('parsePortalAuditQuery begränsar limit, offset och validerar status', () => {
  assert.deepEqual(parsePortalAuditQuery({}), { limit: 100, offset: 0 })
  assert.deepEqual(parsePortalAuditQuery({ limit: '500', offset: '-3' }), { limit: 200, offset: 0 })
  assert.deepEqual(parsePortalAuditQuery({ limit: '0', offset: 'abc' }), { limit: 1, offset: 0 })
  assert.deepEqual(
    parsePortalAuditQuery({ limit: '25', offset: '10', status: 'denied', action: 'talos.reboot', actor: ' simon ' }),
    { limit: 25, offset: 10, status: 'denied', action: 'talos.reboot', actor: 'simon' },
  )
  assert.deepEqual(parsePortalAuditQuery({ status: ' påhittad ' }), { limit: 100, offset: 0 })
})

test('decodeJwtToken dekodar header och payload med UTF-8', () => {
  const token = `${base64urlJson({ alg: 'RS256', kid: 'k1' })}.${base64urlJson({ name: 'Åsa Öberg', sub: '1' })}.sig`
  const decoded = decodeJwtToken(token)
  assert.ok(decoded)
  assert.equal(decoded.header.alg, 'RS256')
  assert.equal(decoded.payload.name, 'Åsa Öberg')

  assert.equal(decodeJwtToken('inte-en-jwt'), null)
  assert.equal(decodeJwtToken('a.b'), null)
  assert.equal(decodeJwtToken('a.b.c'), null)
  assert.equal(decodeJwtToken('.e30.sig'), null)
})

test('validateIdTokenClaims kontrollerar issuer, audience, exp, nbf och sub', () => {
  const now = 1_700_000_000
  const valid = validClaims(now)

  assert.deepEqual(validateIdTokenClaims(valid, { issuer: ISSUER, audience: AUDIENCE, nowSeconds: now }), { ok: true })

  assert.equal(
    validateIdTokenClaims({ ...valid, iss: 'https://fel.example' }, { issuer: ISSUER, audience: AUDIENCE, nowSeconds: now }).ok,
    false,
  )
  assert.equal(
    validateIdTokenClaims({ ...valid, aud: 'annan-klient' }, { issuer: ISSUER, audience: AUDIENCE, nowSeconds: now }).ok,
    false,
  )
  assert.deepEqual(
    validateIdTokenClaims({ ...valid, aud: ['annan-klient', AUDIENCE] }, { issuer: ISSUER, audience: AUDIENCE, nowSeconds: now }),
    { ok: true },
  )
  assert.equal(
    validateIdTokenClaims({ ...valid, exp: now - 120 }, { issuer: ISSUER, audience: AUDIENCE, nowSeconds: now }).ok,
    false,
  )
  assert.equal(
    validateIdTokenClaims({ ...valid, nbf: now + 300 }, { issuer: ISSUER, audience: AUDIENCE, nowSeconds: now }).ok,
    false,
  )
  assert.equal(
    validateIdTokenClaims({ ...valid, sub: undefined }, { issuer: ISSUER, audience: AUDIENCE, nowSeconds: now }).ok,
    false,
  )
  assert.deepEqual(
    validateIdTokenClaims({ ...valid, iss: `${ISSUER}/` }, { issuer: ISSUER, audience: AUDIENCE, nowSeconds: now }),
    { ok: true },
  )
})

test('identityFromClaims plockar sub, e-post, användarnamn och visningsnamn', () => {
  const identity = identityFromClaims({
    sub: '123',
    email: 'simonbrundin@gmail.com',
    preferred_username: 'simonbrundin',
    given_name: 'Simon',
    family_name: 'Brundin',
  })
  assert.deepEqual(identity, {
    subject: '123',
    email: 'simonbrundin@gmail.com',
    username: 'simonbrundin',
    displayName: 'Simon Brundin',
  })
  assert.equal(identityFromClaims({ email: 'utan-sub@example.com' }), null)
})

test('verifyIdTokenWithKeys accepterar ett giltigt RS256-token', () => {
  const { privateKey, jwk } = testKey()
  const now = 1_700_000_000
  const token = makeToken(validClaims(now), { privateKey })

  const result = verifyIdTokenWithKeys(token, {
    issuer: ISSUER,
    audience: AUDIENCE,
    nowSeconds: now,
    keys: [jwk],
  })

  assert.equal(result.ok, true)
  if (result.ok) {
    assert.equal(result.identity.subject, '346062090475757945')
    assert.equal(result.identity.email, 'simonbrundin@gmail.com')
  }
})

test('verifyIdTokenWithKeys avvisar manipulerat token, fel nyckel och utgånget token', () => {
  const { privateKey, jwk } = testKey()
  const now = 1_700_000_000
  const token = makeToken(validClaims(now), { privateKey })
  const [header, , signature] = token.split('.')
  const tamperedPayload = base64urlJson({
    ...validClaims(now),
    email: 'någon.annan@example.com',
  })
  const tampered = `${header}.${tamperedPayload}.${signature}`

  const options = { issuer: ISSUER, audience: AUDIENCE, nowSeconds: now, keys: [jwk] }

  assert.equal(verifyIdTokenWithKeys(tampered, options).ok, false)
  assert.equal(
    verifyIdTokenWithKeys(token, { ...options, keys: [{ ...jwk, kid: 'annan-nyckel' }] }).ok,
    false,
  )
  assert.equal(
    verifyIdTokenWithKeys(token, { ...options, keys: [testKey().jwk] }).ok,
    false,
  )
  assert.equal(
    verifyIdTokenWithKeys(makeToken(validClaims(now), { privateKey, header: { alg: 'none' } }), options).ok,
    false,
  )
  assert.equal(
    verifyIdTokenWithKeys(
      makeToken(validClaims(now - 10_000), { privateKey }),
      options,
    ).ok,
    false,
  )
})

test('loadJwks cachar hämtningen och misslyckas tyst med kort retry', async () => {
  clearJwksCache()
  const { jwk } = testKey()
  let calls = 0
  const fetchImpl = (async () => {
    calls++
    return { ok: true, json: async () => ({ keys: [jwk] }) }
  }) as unknown as typeof fetch

  const first = await loadJwks('https://auth.example/keys', { fetchImpl, now: 1000 })
  const second = await loadJwks('https://auth.example/keys', { fetchImpl, now: 2000 })
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  assert.equal(calls, 1)

  clearJwksCache()
  const failing = (async () => ({ ok: false, status: 503 })) as unknown as typeof fetch
  const failure = await loadJwks('https://auth.example/keys', { fetchImpl: failing, now: 3000 })
  const cachedFailure = await loadJwks('https://auth.example/keys', { fetchImpl: failing, now: 4000 })
  assert.equal(failure.ok, false)
  assert.equal(cachedFailure.ok, false)
  clearJwksCache()
})
