import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectApiEndpoints, parseApiContractInfo } from '../shared/utils/apiCatalog.ts'

test('samlar endpoints ur OpenAPI och route-tabellen', () => {
  const openapi = {
    info: {
      title: 'Goals Management API',
      description: 'API för mål',
      version: '1.0',
    },
    paths: {
      '/api/v1/goals': {
        get: {
          summary: 'Listar mål',
          description: 'En längre beskrivning',
          tags: ['goals'],
          operationId: 'list_goals',
        },
        post: { summary: 'Skapar mål', tags: ['goals'] },
      },
      '/api/v1/health': {
        get: { summary: 'Hälsa', deprecated: true },
      },
      '/api/v1/ignored-parameter': {
        parameters: [{ name: 'x', in: 'query' }],
      },
    },
  }
  const routes = {
    routes: [
      { method: 'GET', path: '/api/v1/goals' },
      { method: 'GET', path: '/api/v1/extra' },
      { method: 'POST', path: '/api/v1/goals' },
      { method: 'DELETE', path: '/api/v1/extra' },
    ],
  }

  assert.deepEqual(parseApiContractInfo(openapi), {
    title: 'Goals Management API',
    description: 'API för mål',
    version: '1.0',
  })
  assert.deepEqual(parseApiContractInfo(null), {
    title: 'API',
    description: null,
    version: null,
  })

  const endpoints = collectApiEndpoints(openapi, routes)
  assert.deepEqual(
    endpoints.map(endpoint => [endpoint.method, endpoint.path, endpoint.summary]),
    [
      ['GET', '/api/v1/extra', ''],
      ['DELETE', '/api/v1/extra', ''],
      ['GET', '/api/v1/goals', 'Listar mål'],
      ['POST', '/api/v1/goals', 'Skapar mål'],
      ['GET', '/api/v1/health', 'Hälsa'],
    ],
  )

  const goalsGet = endpoints.find(endpoint => endpoint.path === '/api/v1/goals' && endpoint.method === 'GET')
  assert.equal(goalsGet?.description, 'En längre beskrivning')
  assert.deepEqual(goalsGet?.tags, ['goals'])
  assert.equal(goalsGet?.operationId, 'list_goals')
  assert.equal(goalsGet?.deprecated, false)
  const healthGet = endpoints.find(endpoint => endpoint.path === '/api/v1/health')
  assert.equal(healthGet?.deprecated, true)
  assert.equal(healthGet?.description, null)
})

test('tomma kontrakt ger tom endpointlista', () => {
  assert.deepEqual(collectApiEndpoints(null, undefined), [])
  assert.deepEqual(collectApiEndpoints({}, {}), [])
  assert.deepEqual(collectApiEndpoints({ paths: [] }, { routes: 'to' }), [])
})
