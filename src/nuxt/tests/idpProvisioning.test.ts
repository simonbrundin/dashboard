import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildZitadelGrantPayload,
  buildZitadelOidcAppPayload,
  buildZitadelProjectPayload,
  buildZitadelRolePayload,
  buildZitadelUserSearchPayload,
  oidcRedirectUris,
  oidcPostLogoutRedirectUris,
} from '../shared/utils/zitadelProvisioning.ts'
import {
  buildKumaHttpMonitorPayload,
  kumaDefaultNotificationIds,
  normalizeMonitorUrl,
} from '../shared/utils/uptimeKuma.ts'

test('Zitadel-payloads följer mönstret från befintliga appar', () => {
  assert.deepEqual(oidcRedirectUris('kaffe.simonbrundin.com'), [
    'https://kaffe.simonbrundin.com/oauth2/callback',
  ])
  assert.deepEqual(oidcPostLogoutRedirectUris('kaffe.simonbrundin.com'), [
    'https://kaffe.simonbrundin.com/logout',
    'https://kaffe.simonbrundin.com/',
  ])

  assert.deepEqual(buildZitadelProjectPayload('kaffe'), {
    name: 'kaffe',
    projectRoleAssertion: true,
    projectRoleCheck: true,
    hasProjectCheck: true,
  })
  assert.deepEqual(buildZitadelRolePayload('kaffe'), {
    roleKey: 'viewer',
    displayName: 'Viewer',
    group: 'kaffe',
  })
  assert.deepEqual(buildZitadelGrantPayload('proj-1'), {
    projectId: 'proj-1',
    roleKeys: ['viewer'],
  })
  assert.deepEqual(buildZitadelUserSearchPayload('simonbrundin'), {
    queries: [
      {
        userNameQuery: {
          userName: 'simonbrundin',
          method: 'TEXT',
        },
      },
    ],
  })

  const app = buildZitadelOidcAppPayload({
    name: 'kaffe',
    domain: 'kaffe.simonbrundin.com',
  })
  assert.equal(app.name, 'kaffe')
  assert.deepEqual(app.redirectUris, [
    'https://kaffe.simonbrundin.com/oauth2/callback',
  ])
  assert.deepEqual(app.postLogoutRedirectUris, [
    'https://kaffe.simonbrundin.com/logout',
    'https://kaffe.simonbrundin.com/',
  ])
  assert.deepEqual(app.responseTypes, ['OIDC_RESPONSE_TYPE_CODE'])
  assert.deepEqual(app.grantTypes, [
    'OIDC_GRANT_TYPE_AUTHORIZATION_CODE',
    'OIDC_GRANT_TYPE_REFRESH_TOKEN',
  ])
  assert.equal(app.appType, 'OIDC_APP_TYPE_WEB')
  assert.equal(app.authMethodType, 'OIDC_AUTH_METHOD_TYPE_BASIC')
  assert.equal(app.version, 'OIDC_VERSION_1_0')
  assert.equal(app.idTokenRoleAssertion, true)
  assert.equal(app.idTokenUserinfoAssertion, true)
  assert.deepEqual(app.additionalOrigins, ['https://kaffe.simonbrundin.com'])
})

test('Kuma-hjälpare normaliserar URL:er och plockar ut default-notiser', () => {
  assert.equal(
    normalizeMonitorUrl('https://kaffe.simonbrundin.com/'),
    'https://kaffe.simonbrundin.com',
  )
  assert.equal(
    normalizeMonitorUrl(' https://kaffe.simonbrundin.com// '),
    'https://kaffe.simonbrundin.com',
  )

  assert.deepEqual(
    kumaDefaultNotificationIds([
      { id: 1, isDefault: true },
      { id: 2, isDefault: 0 },
    ]),
    { '1': true },
  )
  assert.deepEqual(
    kumaDefaultNotificationIds({
      1: { id: 1, isDefault: true },
      2: { id: 2, isDefault: 1 },
    }),
    { '1': true, '2': true },
  )
  assert.deepEqual(kumaDefaultNotificationIds(null), {})
})

test('Kuma-monitorpayload har fälten som servern kräver', () => {
  const payload = buildKumaHttpMonitorPayload({
    name: 'kaffe',
    url: 'https://kaffe.simonbrundin.com',
    description: 'Golden Path kaffe',
    notificationIds: { '1': true },
  })
  assert.equal(payload.type, 'http')
  assert.equal(payload.method, 'GET')
  assert.equal(payload.url, 'https://kaffe.simonbrundin.com')
  assert.equal(payload.name, 'kaffe')
  assert.equal(payload.description, 'Golden Path kaffe')
  assert.deepEqual(payload.accepted_statuscodes, ['200-399'])
  assert.equal(payload.interval, 60)
  assert.equal(payload.retryInterval, 60)
  assert.equal(payload.maxretries, 2)
  assert.equal(payload.active, true)
  assert.deepEqual(payload.notificationIDList, { '1': true })
  assert.deepEqual(payload.conditions, [])
  assert.deepEqual(payload.kafkaProducerBrokers, [])
  assert.deepEqual(payload.rabbitmqNodes, [])
})
