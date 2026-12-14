import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, inject } from '../index.js'

function silentLogger() {
  return { debug() {}, info() {}, warn() {}, error() {} }
}

/** A Host context with just enough surface for the routes under test. */
function host() {
  const routes = new Map()
  const ctx = {
    logger: silentLogger,
    effect: (fn) => {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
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
async function mount() {
  const home = await mkdtemp(join(tmpdir(), 'perception-routes-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const { ctx, routes } = host()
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

// Route admission is the WebServer's: its registrations default to
// `auth: 'required'`, so the bundle injects no Connection service and keeps no
// admission helper of its own.
test('the bundle asks for no Connection service', () => {
  assert.deepEqual(inject, ['webServer', 'workspaceRegistry', 'sessionController', 'sessionPersistence'])
  assert.equal(inject.includes('connection'), false)
})

test('the state route answers', async () => {
  const mounted = await mount()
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

test('the request route still has to be a POST', async () => {
  const mounted = await mount()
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

test('the request route reaches the engine', async () => {
  const mounted = await mount()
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
