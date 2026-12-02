/**
 * Host half of the perception bundle: the engine, the state file, and the two
 * JSON routes the panel uses, both behind the Host's Connection checks.
 *
 * There is no model-facing tool and no prompt text. The interface to the agent
 * is the skill folder; the interface to the user is the panel.
 */

import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { PerceptionEngine, PerceptionError } from './src/engine.js'
import { trustRejection } from './src/trust.js'

/** Host services this bundle needs to serve a panel and address sessions. */
export const inject = ['webServer', 'connection', 'workspaceRegistry', 'sessionController', 'sessionPersistence']

const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url))
const MAX_BODY_BYTES = 64 * 1024

/** Resolve the harness home the same way the rest of DSH does. */
function harnessHome() {
  const configured = process.env.DSH_HOME
  return resolve(configured !== undefined && configured !== '' ? configured : join(homedir(), '.dsh'))
}

/** Collect a bounded request body as UTF-8; null past the ceiling. */
async function readBoundedBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.byteLength
    if (size > limit) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

/** Whether a request may write: JSON media type and no cross-site browser context. */
function writable(req) {
  const essence = String(req.headers['content-type'] ?? '').split(';', 1)[0]?.trim().toLowerCase()
  if (essence !== 'application/json') return { ok: false, status: 415, error: 'unsupported-media-type' }
  if (String(req.headers['sec-fetch-site'] ?? '') === 'cross-site') {
    return { ok: false, status: 403, error: 'cross-site-request' }
  }
  const origin = req.headers.origin
  if (typeof origin === 'string' && origin !== '') {
    try {
      if (new URL(origin).host !== req.headers.host) {
        return { ok: false, status: 403, error: 'origin-mismatch' }
      }
    } catch {
      return { ok: false, status: 403, error: 'bad-origin' }
    }
  }
  return { ok: true }
}

/** Validate and dispatch one panel request. */
async function dispatch(engine, body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new PerceptionError('invalid-request', 'The request body must be a JSON object')
  }
  const op = body.op
  if (op === 'bind') {
    if (typeof body.workspaceId !== 'string' || body.workspaceId === ''
      || typeof body.sessionId !== 'string' || body.sessionId === '') {
      throw new PerceptionError('invalid-request', 'bind needs a workspace and a session')
    }
    return engine.bind({
      workspaceId: body.workspaceId,
      sessionId: body.sessionId,
      restoreEnabled: body.restoreEnabled === true,
    })
  }
  if (op === 'unbind') return engine.unbind()
  if (op === 'enable') return engine.enable()
  if (op === 'disable') return engine.disable()
  if (op === 'setTickInterval') return engine.setSetting('tickInterval', body.value)
  if (op === 'setInterrupt') return engine.setSetting('interrupt', body.value)
  if (op === 'setSourceEnabled') {
    if (typeof body.id !== 'string' || body.id === '') {
      throw new PerceptionError('invalid-request', 'setSourceEnabled needs a source id')
    }
    return engine.setSourceEnabled(body.id, body.value)
  }
  throw new PerceptionError('unknown-operation', `Unknown operation "${String(op)}"`)
}

/**
 * Install the engine, its state routes, and its disposal.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context of the loader row.
 * @returns a promise settled when saved state has been restored.
 */
export async function apply(ctx) {
  const log = ctx.logger('perception')
  const template = await readFile(join(PACKAGE_ROOT, 'skill', 'SKILL.md.tmpl'), 'utf8')
  const engine = new PerceptionEngine(ctx, {
    home: harnessHome(),
    template,
    defaultsDir: join(PACKAGE_ROOT, 'skill'),
  })
  const ready = engine.initialize().catch((error) => {
    log.error(`perception: Host initialization failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  })

  const json = (value, status = 200) => new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })

  const send = (res, status, value) => {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff')
    res.end(JSON.stringify(value))
  }

  // Connection is injected with this row, so every route request is admitted or
  // refused before it can reach the engine.
  const reject = (request) => trustRejection(ctx.connection, request, (error) => {
    log.warn(`perception: Host admission failed: ${error instanceof Error ? error.message : String(error)}`)
  })

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/perception/state',
    resource: async (request, peer) => {
      // An in-process read already carries the Peer its caller admitted.
      if (peer === undefined || peer === null) {
        const status = reject(request)
        if (status !== undefined) {
          return json({ ok: false, error: { code: 'untrusted-request', message: 'untrusted-request' } }, status)
        }
      }
      await ready
      return json(await engine.stateReport())
    },
  }), 'perception: state route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/perception/request',
    handler: async (req, res) => {
      const status = reject(req)
      if (status !== undefined) {
        send(res, status, { ok: false, error: { code: 'untrusted-request', message: 'untrusted-request' } })
        return
      }
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const allowed = writable(req)
      if (!allowed.ok) {
        send(res, allowed.status, { ok: false, error: { code: allowed.error, message: allowed.error } })
        return
      }
      let text
      try {
        text = await readBoundedBody(req, MAX_BODY_BYTES)
      } catch {
        send(res, 400, { ok: false, error: { code: 'unreadable-body', message: 'unreadable-body' } })
        return
      }
      if (text === null) {
        send(res, 413, { ok: false, error: { code: 'payload-too-large', message: 'payload-too-large' } })
        return
      }
      let body
      try {
        body = text === '' ? {} : JSON.parse(text)
      } catch {
        send(res, 400, { ok: false, error: { code: 'invalid-json', message: 'invalid-json' } })
        return
      }
      await ready
      try {
        const state = await dispatch(engine, body)
        send(res, 200, { ok: true, state })
      } catch (error) {
        if (error instanceof PerceptionError) {
          send(res, 200, { ok: false, error: { code: error.code, message: error.message }, state: engine.snapshot() })
          return
        }
        log.warn(`perception: request failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
        send(res, 200, {
          ok: false,
          error: { code: 'internal', message: 'The request could not be completed' },
          state: engine.snapshot(),
        })
      }
    },
  }), 'perception: request route')

  ctx.effect(() => () => engine.dispose(), 'perception: engine disposal')

  return ready
}
