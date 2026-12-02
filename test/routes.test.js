import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

function silentLogger() {
  return { debug() {}, info() {}, warn() {}, error() {} }
}

/** A Host context with just enough surface for the routes under test. */
function host(connection) {
  const routes = new Map()
  const ctx = {
    logger: silentLogger,
    effect: (fn) => {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    connection,
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => {}
      },
    },
    workspaceRegistry: {},
    sessionController: {},
    sessionPersistence: {},
  }
  return { ctx, routes }
}

/** Mount the Host half against an empty temporary DSH_HOME. */
async function mount(connection) {
  const home = await mkdtemp(join(tmpdir(), 'perception-routes-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const { ctx, routes } = host(connection)
  await apply(ctx)
  return {
    routes,
    async cleanup() {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
      await rm(home, { recursive: true, force: true })
    },
  }
}

function recorder() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value
    },
    end(body) {
      this.body = body
    },
  }
}

/** A node:http request whose body fails the test if it is ever read. */
function unreadBodyRequest(headers) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    async *[Symbol.asyncIterator]() {
      throw new Error('the body must not be read before admission')
    },
  }
}

/** A node:http request carrying one JSON body. */
function jsonRequest(headers, body) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(body)
    },
  }
}

const stateUrl = 'http://127.0.0.1:3080/perception/state'

test('the state route refuses a request Connection rejects', async () => {
  const seen = []
  const mounted = await mount({
    requestRejection(request) {
      seen.push(request)
      return 401
    },
  })
  try {
    const response = await mounted.routes.get('/perception/state')
      .resource(new Request(stateUrl, { headers: { cookie: 'stale' } }))
    assert.equal(response.status, 401)
    assert.equal((await response.json()).ok, false)
    assert.equal(seen.length, 1)
  } finally {
    await mounted.cleanup()
  }
})

test('the state route answers a request Connection admits', async () => {
  const mounted = await mount({ requestRejection: () => undefined })
  try {
    const response = await mounted.routes.get('/perception/state').resource(new Request(stateUrl))
    assert.equal(response.status, 200)
    const state = await response.json()
    assert.equal(typeof state, 'object')
    assert.equal(state.bound, false)
  } finally {
    await mounted.cleanup()
  }
})

test('a composition without Connection refuses the routes', async () => {
  const mounted = await mount(undefined)
  try {
    const state = await mounted.routes.get('/perception/state').resource(new Request(stateUrl))
    assert.equal(state.status, 403)
    const response = recorder()
    await mounted.routes.get('/perception/request').handler(unreadBodyRequest({}), response)
    assert.equal(response.statusCode, 403)
  } finally {
    await mounted.cleanup()
  }
})

test('an in-process read skips admission because its caller already passed it', async () => {
  let checks = 0
  const mounted = await mount({
    requestRejection() {
      checks += 1
      return 403
    },
  })
  try {
    const response = await mounted.routes.get('/perception/state')
      .resource(new Request(stateUrl), { principal: { kind: 'owner' } })
    assert.equal(response.status, 200)
    assert.equal(checks, 0)
  } finally {
    await mounted.cleanup()
  }
})

test('the request route refuses before it reads the body', async () => {
  const mounted = await mount({ requestRejection: () => 403 })
  try {
    const response = recorder()
    await mounted.routes.get('/perception/request').handler(unreadBodyRequest({ cookie: 'stale' }), response)
    assert.equal(response.statusCode, 403)
    assert.equal(JSON.parse(response.body).ok, false)
  } finally {
    await mounted.cleanup()
  }
})

test('an admitted request still has to be a POST', async () => {
  const mounted = await mount({ requestRejection: () => undefined })
  try {
    const response = recorder()
    const request = { method: 'GET', headers: { 'content-type': 'application/json' } }
    await mounted.routes.get('/perception/request').handler(request, response)
    assert.equal(response.statusCode, 405)
    assert.equal(response.headers.allow, 'POST')
  } finally {
    await mounted.cleanup()
  }
})

test('an admitted request reaches the engine', async () => {
  const mounted = await mount({ requestRejection: () => undefined })
  try {
    const response = recorder()
    const request = jsonRequest({}, JSON.stringify({ op: 'unbind' }))
    await mounted.routes.get('/perception/request').handler(request, response)
    assert.equal(response.statusCode, 200)
    assert.equal(JSON.parse(response.body).ok, true)
  } finally {
    await mounted.cleanup()
  }
})
