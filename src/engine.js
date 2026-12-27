/**
 * The perception engine: one bound workspace and session, reconciled against a
 * snapshot, sampled on a tick, and delivered as one digest per activation.
 *
 * The state machine follows docs/engine.md: `stopped`, `reconciling`,
 * `sampling`, `delivering`, and `idle`. A page request is taken at the boundary
 * the state allows; the disabling request is the one that may wait a whole
 * phase, and a delivery wait is abandoned at once.
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  ensureDir, pathExists, readJson, readText, removePath, statOrUndefined, writeJsonAtomic,
} from './fsutil.js'
import {
  effectiveSetting, effectiveSource, isPlainObject, judgeConfig, runtimeFromConfig,
} from './judge.js'
import {
  archiveTree, deploySnapshot, ensureSnapshot, resolveProjectRoot, skillDirFor, writeGeneratedSkill,
} from './skill-store.js'

const SYSTEM_SOURCE_ID = 'system'
const SYSTEM_CAPACITY = 40
const MAX_SAMPLE_OUTPUT_BYTES = 4 * 1024 * 1024
const DEFAULT_TICK_INTERVAL = 2

/** A request the engine declines, with a stable code the page can show. */
export class PerceptionError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'PerceptionError'
    this.code = code
  }
}

/** One queued setting change waiting for a phase boundary. */
class Deferred {
  constructor(run) {
    this.run = run
    this.promise = new Promise((resolve, reject) => {
      this.resolve = resolve
      this.reject = reject
    })
  }
}

/** Delay one iteration without keeping the process alive. */
function delay(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(0, ms))
    timer.unref?.()
  })
}

/** Read a parsed JSON document, treating an unreadable file as absent. */
async function readJsonOrUndefined(path) {
  try {
    return await readJson(path)
  } catch {
    return undefined
  }
}

/** Format one observation body inside the digest. */
function formatBody(body) {
  if (typeof body === 'string') {
    return body.split('\n').map(line => `   ${line}`).join('\n')
  }
  return `   ${JSON.stringify(body)}`
}

export class PerceptionEngine {
  /**
   * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
   * @param {object} options
   * @param {string} options.home - harness home (`$DSH_HOME`).
   * @param {string} options.template - SKILL.md template text.
   * @param {string} options.defaultsDir - shipped skill defaults directory.
   */
  constructor(ctx, { home, template, defaultsDir }) {
    this.ctx = ctx
    this.log = ctx.logger('perception')
    this.template = template
    this.defaultsDir = defaultsDir
    this.perceptionHome = join(home, 'perception')
    this.snapshotDir = join(this.perceptionHome, 'snapshot')
    this.statePath = join(this.perceptionHome, 'state.json')

    this.pair = null
    this.enabled = false
    this.closing = false
    this.disposed = false
    this.lost = false
    this.phase = 'stopped'
    this.disableTaken = false
    this.stopRequested = false

    this.accepted = { tickInterval: DEFAULT_TICK_INTERVAL, interrupt: false, sources: [] }
    this.configDoc = null
    this.defaultConfig = {
      tickInterval: DEFAULT_TICK_INTERVAL,
      interrupt: false,
      sources: [{
        id: 'planner',
        title: 'Planner',
        description: "The agent's own schedule; plans are in planner/plans.json.",
        capacity: 20,
        enabled: true,
      }],
    }

    this.buffers = new Map()
    this.systemBuffer = []

    this.sampleStartedAt = 0
    this.deadline = 0
    this.deliveringTickApplied = false
    this.idleDeadline = 0
    this.idleWake = null
    this.idleAbort = null
    this.deliveryAbort = null
    this.children = new Set()

    this.pendingReconcile = []
    this.pendingActivation = []
    this.stopWaiters = []
    this.loopPromise = null
    this.lossPromise = null
    this.lossCleanup = null
  }

  /** Read saved state, restore a valid pair, and resume the loop when it was on. */
  async initialize() {
    await this.ensureDirectories()
    this.defaultConfig = await this.readDefaultConfig()
    const saved = await this.readState()
    if (saved === undefined || saved.pair === null) {
      this.enabled = false
      this.phase = 'stopped'
      return
    }
    const info = await this.inspectPair(saved.pair.workspaceId, saved.pair.sessionId, {
      directory: saved.pair.workspacePath === '' ? undefined : saved.pair.workspacePath,
      projectRoot: saved.pair.projectRoot === '' ? undefined : saved.pair.projectRoot,
    })
    if (!info.ok) {
      this.log.warn(`perception: saved binding is no longer valid (${info.code}); clearing it`)
      await this.clearSavedPair(saved.pair)
      return
    }
    this.pair = {
      workspaceId: info.workspace.id,
      workspacePath: info.directory,
      sessionId: saved.pair.sessionId,
      projectRoot: info.projectRoot,
      skillDir: skillDirFor(info.projectRoot),
    }
    // Restore deploys the folder when it is missing; with no archive yet the
    // first pass builds both from the shipped defaults.
    if (await pathExists(this.snapshotDir)) {
      if (!(await pathExists(this.pair.skillDir))) {
        await deploySnapshot({
          snapshotDir: this.snapshotDir,
          liveDir: this.pair.skillDir,
          template: this.template,
          sessionId: this.pair.sessionId,
        })
      }
    } else if (await pathExists(this.pair.skillDir)) {
      await ensureSnapshot({
        snapshotDir: this.snapshotDir,
        liveDir: this.pair.skillDir,
        defaultsDir: this.defaultsDir,
        template: this.template,
        sessionId: this.pair.sessionId,
        log: this.log,
      })
    }
    await this.loadAcceptedFromSnapshot()
    this.enabled = saved.enabled === true
    await this.persist()
    if (this.enabled) this.beginLoop(false)
  }

  /** Ensure the harness-home directories exist. */
  async ensureDirectories() {
    await ensureDir(this.perceptionHome)
  }

  /** Read the shipped default config, falling back to the built-in copy. */
  async readDefaultConfig() {
    const document = await readJsonOrUndefined(join(this.defaultsDir, 'config.json'))
    return isPlainObject(document) ? document : this.defaultConfig
  }

  /** Read `state.json`, returning `undefined` when there is no usable state. */
  async readState() {
    const state = await readJsonOrUndefined(this.statePath)
    if (!isPlainObject(state)) return undefined
    if (!isPlainObject(state.pair)) return { pair: null, enabled: state.enabled === true }
    const { workspaceId, sessionId, workspacePath, projectRoot } = state.pair
    if (typeof workspaceId !== 'string' || typeof sessionId !== 'string') return undefined
    return {
      pair: {
        workspaceId,
        sessionId,
        workspacePath: typeof workspacePath === 'string' ? workspacePath : '',
        projectRoot: typeof projectRoot === 'string' ? projectRoot : '',
      },
      enabled: state.enabled === true,
    }
  }

  /**
   * Write the pair and the switch.
   * @param {boolean} [switchOn] - the switch to save; the runtime state by default.
   */
  async persist(switchOn = this.enabled) {
    const payload = {
      version: 2,
      pair: this.pair === null
        ? null
        : {
            workspaceId: this.pair.workspaceId,
            workspacePath: this.pair.workspacePath,
            projectRoot: this.pair.projectRoot,
            sessionId: this.pair.sessionId,
          },
      enabled: switchOn,
    }
    await writeJsonAtomic(this.statePath, payload).catch((error) => {
      this.log.warn(`perception: could not save state: ${String(error)}`)
    })
  }

  /** Clear a saved pair that failed validation, removing its folder when it can. */
  async clearSavedPair(saved) {
    let root = typeof saved.projectRoot === 'string' && saved.projectRoot !== ''
      ? saved.projectRoot
      : undefined
    if (root === undefined && typeof saved.workspacePath === 'string' && saved.workspacePath !== '') {
      root = await resolveProjectRoot(saved.workspacePath)
    }
    if (root !== undefined) {
      await removePath(skillDirFor(root)).catch((error) => {
        this.log.warn(`perception: could not remove the deployed folder: ${String(error)}`)
      })
    }
    this.pair = null
    this.enabled = false
    this.phase = 'stopped'
    await this.persist()
  }

  /** The runtime archive set, filtered to the shape this Host exposes. */
  archivedIds() {
    const ids = this.ctx.workspaceRegistry?.archivedSessionIds
    return Array.isArray(ids) ? ids : []
  }

  /** The directory a workspace starts its sessions in. */
  workspaceDirectory(workspace) {
    try {
      return this.ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)
    } catch (error) {
      this.log.warn(`perception: could not resolve the workspace directory: ${String(error)}`)
      return undefined
    }
  }

  /**
   * Validate a workspace and session pair, resolving the bound directory and
   * project root. A fresh binding resolves the current main directory and
   * root; a restored pair supplies the directory and root it recorded.
   * @param {string} workspaceId - selected workspace.
   * @param {string} sessionId - selected session.
   * @param {{ directory?: string, projectRoot?: string }} [bound] - recorded binding.
   * @returns `{ ok: true, workspace, header, directory, projectRoot }` or `{ ok: false, code }`.
   */
  async inspectPair(workspaceId, sessionId, bound = {}) {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) return { ok: false, code: 'workspace-missing' }
    const directory = bound.directory ?? this.workspaceDirectory(workspace)
    if (directory === undefined) return { ok: false, code: 'workspace-missing' }
    const directoryStat = await statOrUndefined(directory)
    if (directoryStat === undefined || !directoryStat.isDirectory()) {
      return { ok: false, code: 'workspace-missing' }
    }
    const session = await this.ctx.sessionPersistence.stat(sessionId)
    if (session === undefined) return { ok: false, code: 'session-missing' }
    if (session.header.origin === 'subagent') return { ok: false, code: 'subagent-session' }
    if (this.archivedIds().includes(sessionId)) return { ok: false, code: 'session-archived' }
    if (!workspace.sessionIds.includes(sessionId)) return { ok: false, code: 'session-not-in-workspace' }
    let projectRoot = bound.projectRoot
    if (projectRoot === undefined) {
      projectRoot = await resolveProjectRoot(directory)
      const sessionCwd = session.header.cwd ?? directory
      const sessionRoot = await resolveProjectRoot(sessionCwd)
      if (sessionRoot !== projectRoot) return { ok: false, code: 'root-mismatch' }
    }
    return { ok: true, workspace, header: session.header, directory, projectRoot }
  }

  /**
   * Whether the bound pair still exists, is not archived, and is still a main
   * session. A transient read failure is not a lost pair: unbinding is
   * destructive, so only a definite absence clears the binding.
   */
  async pairStillValid() {
    if (this.pair === null) return false
    try {
      const workspace = this.ctx.workspaceRegistry.get(this.pair.workspaceId)
      if (workspace === undefined) return false
      if (typeof this.pair.workspacePath !== 'string' || this.pair.workspacePath === '') return false
      const directoryStat = await statOrUndefined(this.pair.workspacePath)
      if (directoryStat === undefined || !directoryStat.isDirectory()) return false
      const session = await this.ctx.sessionPersistence.stat(this.pair.sessionId)
      if (session === undefined) return false
      if (session.header.origin === 'subagent') return false
      if (this.archivedIds().includes(this.pair.sessionId)) return false
      if (!workspace.sessionIds.includes(this.pair.sessionId)) return false
      return true
    } catch (error) {
      this.log.warn(`perception: could not check the binding; keeping it: ${String(error)}`)
      return true
    }
  }

  /** Load the accepted configuration from the snapshot (or the shipped defaults). */
  async loadAcceptedFromSnapshot() {
    let document = await readJsonOrUndefined(join(this.snapshotDir, 'config.json'))
    if (!isPlainObject(document)) document = this.defaultConfig
    this.configDoc = document
    this.accepted = runtimeFromConfig(document)
    this.normalizeBuffers()
  }

  /** Ensure each accepted source has a buffer and no other buffer survives. */
  normalizeBuffers() {
    const ids = new Set(this.accepted.sources.map(source => source.id))
    for (const id of [...this.buffers.keys()]) {
      if (!ids.has(id)) this.buffers.delete(id)
    }
    for (const id of ids) {
      if (!this.buffers.has(id)) this.buffers.set(id, [])
    }
  }

  /** Build the Host-facing state report. */
  snapshot() {
    const bound = this.pair !== null
    const switchState = this.closing ? 'closing' : (this.enabled ? 'on' : 'off')
    return {
      version: 1,
      bound,
      binding: this.pair === null
        ? null
        : {
            workspaceId: this.pair.workspaceId,
            workspacePath: this.pair.workspacePath,
            sessionId: this.pair.sessionId,
            projectRoot: this.pair.projectRoot,
          },
      engine: {
        state: this.phase,
        switch: switchState,
        closing: this.closing,
        tickInterval: effectiveSetting(this.configDoc, 'tickInterval'),
        interrupt: effectiveSetting(this.configDoc, 'interrupt'),
      },
      sources: this.accepted.sources.map(source => ({
        id: source.id,
        title: source.title,
        description: source.description,
        capacity: source.capacity,
        enabled: source.enabled,
      })),
    }
  }

  /**
   * Report state, checking the binding first. A lost pair closes at the same
   * boundaries as a disable; when the engine is already stopped the cleanup is
   * awaited so the page sees the unbound state immediately.
   */
  async stateReport() {
    if (this.pair !== null && !this.lost && !this.disposed) {
      if (!(await this.pairStillValid())) {
        const loss = this.markLost()
        if (this.phase === 'stopped') await loss
      }
    }
    return this.snapshot()
  }

  /** Begin running after the caller set `enabled`. */
  beginLoop(recordEnabled) {
    if (recordEnabled) this.record('engine enabled', true)
    this.deliveringTickApplied = false
    this.phase = 'reconciling'
    this.closing = false
    this.disableTaken = false
    this.stopRequested = false
    this.lost = false
    this.loopPromise = this.runLoop()
      .catch((error) => {
        this.log.error(`perception: loop failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
      })
      .finally(() => {
        this.loopPromise = null
      })
  }

  /** Resolve every wait for the engine to stop. */
  resolveStopWaiters() {
    const waiters = this.stopWaiters.splice(0)
    for (const resolve of waiters) resolve()
  }

  /** Wait until the engine reports `stopped`. */
  waitStopped() {
    if (this.phase === 'stopped') return Promise.resolve()
    return new Promise((resolve) => {
      this.stopWaiters.push(resolve)
    })
  }

  /** Mark the binding lost and start or schedule the close. */
  markLost() {
    if (this.lost && this.lossPromise !== null) return this.lossPromise
    if (this.lost) return Promise.resolve()
    this.lost = true
    this.log.info('perception: the bound workspace or session is gone; closing')
    if (this.phase === 'stopped') {
      this.lossPromise = this.losePairCleanup().finally(() => {
        this.lossPromise = null
      })
      return this.lossPromise
    }
    this.stopRequested = true
    this.deliveryAbort?.()
    this.idleAbort?.()
    return Promise.resolve()
  }

  /** Remove the binding and everything memory-held, leaving the snapshot. */
  async losePairCleanup() {
    if (this.lossCleanup !== null) return this.lossCleanup
    this.lossCleanup = this.doLosePairCleanup().finally(() => {
      this.lossCleanup = null
    })
    return this.lossCleanup
  }

  /** The single close behind {@link losePairCleanup}. */
  async doLosePairCleanup() {
    const pair = this.pair
    this.pair = null
    this.enabled = false
    this.closing = false
    this.stopRequested = false
    this.lost = false
    if (pair !== null) {
      await removePath(pair.skillDir).catch((error) => {
        this.log.warn(`perception: could not remove the deployed folder: ${String(error)}`)
      })
    }
    this.buffers.clear()
    this.systemBuffer = []
    this.accepted = { tickInterval: DEFAULT_TICK_INTERVAL, interrupt: false, sources: [] }
    this.configDoc = null
    this.rejectQueues(new PerceptionError('binding-lost', 'The bound workspace or session is gone'))
    await this.persist()
    this.resolveStopWaiters()
  }

  /** Run one activation repeatedly until the engine closes. */
  async runLoop() {
    try {
      while (this.enabled && !this.stopRequested && !this.disposed) {
        this.phase = 'reconciling'
        await this.reconcile()
        await this.flushQueue(this.pendingReconcile)
        if (this.closing) {
          await this.takeDisable()
          break
        }
        if (this.lost) {
          await this.losePairCleanup()
          break
        }
        if (!this.enabled) break

        const latched = this.latch()
        this.phase = 'sampling'
        this.sampleStartedAt = Date.now()
        this.deadline = this.sampleStartedAt + latched.tickInterval * 60_000
        await this.sampleAll(latched)
        if (this.closing) {
          await this.takeDisable()
          break
        }
        if (this.lost) {
          await this.losePairCleanup()
          break
        }
        if (!(await this.pairStillValid())) {
          this.markLost()
          await this.losePairCleanup()
          break
        }

        const digest = this.buildDigest(latched)
        if (digest.length > 0) {
          this.phase = 'delivering'
          const accepted = await this.deliver(digest, latched)
          if (accepted) this.clearDigestBuffers(latched)
          await this.flushQueue(this.pendingActivation)
          if (this.closing) {
            await this.takeDisable()
            break
          }
          if (this.lost) {
            await this.losePairCleanup()
            break
          }
        } else {
          await this.flushQueue(this.pendingActivation)
          if (this.closing) {
            await this.takeDisable()
            break
          }
          if (this.lost) {
            await this.losePairCleanup()
            break
          }
        }

        this.phase = 'idle'
        // A tick interval accepted while delivering applies as the activation
        // ends; at that boundary the engine is idle, so it moves the pending
        // start. A change taken during sampling still waits for the next tick.
        this.idleDeadline = this.deliveringTickApplied
          ? this.sampleStartedAt + this.accepted.tickInterval * 60_000
          : this.deadline
        this.deliveringTickApplied = false
        await this.sleepIdle()
      }
    } finally {
      this.phase = 'stopped'
      this.enabled = false
      this.closing = false
      this.stopRequested = false
      this.idleWake = null
      this.idleAbort = null
      this.deliveryAbort = null
      // A loss noticed while the loop was idle wakes it without passing a
      // phase boundary check, so the close is finished here.
      if (this.lost) await this.losePairCleanup()
      this.rejectQueues(new PerceptionError('engine-stopped', 'The engine stopped before taking the request'))
      // Disposal writes the switch it keeps; a disable has already written off.
      if (!this.disposed) await this.persist()
      this.resolveStopWaiters()
    }
  }

  /** Wait out the rest of the tick, interruptible by a disable or a retimed interval. */
  sleepIdle() {
    if (this.stopRequested || this.lost || this.disposed || !this.enabled) return Promise.resolve()
    return new Promise((resolve) => {
      let timer = null
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        if (timer !== null) clearTimeout(timer)
        this.idleWake = null
        this.idleAbort = null
        resolve()
      }
      const arm = () => {
        if (timer !== null) clearTimeout(timer)
        timer = setTimeout(finish, Math.max(0, this.idleDeadline - Date.now()))
        timer.unref?.()
      }
      this.idleWake = () => {
        if (settled) return
        arm()
      }
      this.idleAbort = finish
      arm()
    })
  }

  /** Record one system event. */
  record(content, fromUser = false) {
    this.systemBuffer.push({
      sourceId: SYSTEM_SOURCE_ID,
      observedAt: new Date().toISOString(),
      body: { content, fromUser },
    })
    while (this.systemBuffer.length > SYSTEM_CAPACITY) this.systemBuffer.shift()
  }

  /** Read the accepted configuration and source list for one activation. */
  latch() {
    return {
      tickInterval: effectiveSetting(this.configDoc, 'tickInterval'),
      interrupt: effectiveSetting(this.configDoc, 'interrupt'),
      sources: this.accepted.sources.map(source => ({ ...source })),
    }
  }

  // --- reconcile -----------------------------------------------------------

  /** Ensure the skill folder and the snapshot exist, creating either when needed. */
  async ensureSkillFolder() {
    if (this.pair === null) throw new PerceptionError('not-bound', 'No workspace and session are bound')
    const liveExists = await pathExists(this.pair.skillDir)
    const snapshotExists = await pathExists(this.snapshotDir)
    let changed = false
    if (!snapshotExists) {
      // Adopt an existing folder, or build the shipped defaults when it is gone.
      await ensureSnapshot({
        snapshotDir: this.snapshotDir,
        liveDir: this.pair.skillDir,
        defaultsDir: this.defaultsDir,
        template: this.template,
        sessionId: this.pair.sessionId,
        log: this.log,
      })
      changed = true
    }
    if (!liveExists) {
      await deploySnapshot({
        snapshotDir: this.snapshotDir,
        liveDir: this.pair.skillDir,
        template: this.template,
        sessionId: this.pair.sessionId,
      })
      changed = true
    }
    if (changed) await this.loadAcceptedFromSnapshot()
  }

  /** Reconcile the live folder against the snapshot and archive the result. */
  async reconcile() {
    if (this.pair === null) return
    const { skillDir, sessionId } = this.pair
    const hadSnapshot = await pathExists(this.snapshotDir)
    const hadLive = await pathExists(skillDir)
    if (!hadSnapshot) {
      await ensureSnapshot({
        snapshotDir: this.snapshotDir,
        liveDir: skillDir,
        defaultsDir: this.defaultsDir,
        template: this.template,
        sessionId,
        log: this.log,
      })
    }
    if (!hadLive) {
      await deploySnapshot({
        snapshotDir: this.snapshotDir,
        liveDir: skillDir,
        template: this.template,
        sessionId,
      })
      if (hadSnapshot) this.record('skill restored from the snapshot')
    }

    let snapshotConfig = await readJsonOrUndefined(join(this.snapshotDir, 'config.json'))
    if (!isPlainObject(snapshotConfig)) snapshotConfig = this.defaultConfig

    const liveConfigPath = join(skillDir, 'config.json')
    const liveText = await readText(liveConfigPath)
    let judged
    if (liveText === undefined) {
      await writeJsonAtomic(liveConfigPath, snapshotConfig)
      this.record('config.json restored from the snapshot')
      judged = { config: structuredClone(snapshotConfig), records: [], changed: false }
    } else {
      let parsed
      let unparseable = false
      try {
        parsed = JSON.parse(liveText)
      } catch {
        unparseable = true
      }
      if (unparseable) {
        await writeJsonAtomic(liveConfigPath, snapshotConfig)
        this.record('config.json restored from the snapshot')
        judged = { config: structuredClone(snapshotConfig), records: [], changed: false }
      } else {
        const result = judgeConfig(parsed, snapshotConfig)
        if (result.restoredWholeFile) {
          await writeJsonAtomic(liveConfigPath, snapshotConfig)
          this.record('config.json restored from the snapshot')
          judged = { config: structuredClone(snapshotConfig), records: [], changed: false }
        } else {
          judged = result
          if (result.changed) await writeJsonAtomic(liveConfigPath, result.config)
          for (const content of result.records) this.record(content, false)
        }
      }
    }

    this.configDoc = judged.config
    this.accepted = runtimeFromConfig(judged.config)
    this.normalizeBuffers()

    const regenerated = await writeGeneratedSkill(skillDir, this.template, sessionId)
    if (regenerated) this.record('SKILL.md regenerated')

    await archiveTree({ liveDir: skillDir, snapshotDir: this.snapshotDir })
  }

  // --- sampling ------------------------------------------------------------

  /** Run every enabled source once, concurrently, until the deadline. */
  async sampleAll(latched) {
    const observedAt = new Date(this.sampleStartedAt).toISOString()
    const enabled = latched.sources.filter(source => source.enabled)
    await Promise.all(enabled.map(source => this.sampleOne(source, observedAt)))
  }

  /** The Node executable used to run a poll script in the Host's own runtime. */
  nodeExecutable() {
    return process.env.DSH_NODE_EXECUTABLE ?? process.execPath
  }

  /**
   * Sample one source. A sample is its own process; at the deadline it is
   * killed, its output is discarded, and the timeout is recorded after reaping.
   */
  sampleOne(source, observedAt) {
    const directory = join(this.pair.skillDir, source.id)
    const script = join(directory, 'poll.js')
    return new Promise((resolve) => {
      let settled = false
      let timedOut = false
      let stdout = ''
      let stderr = ''
      let timer = null
      let child
      const finish = (outcome) => {
        if (settled) return
        settled = true
        if (timer !== null) clearTimeout(timer)
        if (child !== undefined) this.children.delete(child)
        if (outcome === 'timeout') {
          this.record(`source ${source.id}: sample timed out`, false)
        } else if (outcome === 'failed') {
          this.record(`source ${source.id}: sample failed`, false)
        } else if (outcome instanceof Array) {
          this.appendObservations(source, observedAt, outcome)
        }
        resolve()
      }
      try {
        child = spawn(this.nodeExecutable(), [script], {
          cwd: directory,
          env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: '1',
            DSH_SESSION_ID: this.pair.sessionId,
            DSH_SKILL_DIR: this.pair.skillDir,
            DSH_SOURCE_ID: source.id,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        })
      } catch (error) {
        this.log.warn(`perception: could not start source "${source.id}": ${String(error)}`)
        finish('failed')
        return
      }
      this.children.add(child)
      timer = setTimeout(() => {
        if (settled) return
        timedOut = true
        child.kill('SIGKILL')
      }, Math.max(0, this.deadline - Date.now()))
      timer.unref?.()
      child.stdout?.setEncoding('utf8')
      child.stderr?.setEncoding('utf8')
      child.stdout?.on('data', (chunk) => {
        stdout += chunk
        if (stdout.length > MAX_SAMPLE_OUTPUT_BYTES) {
          stdout = ''
          timedOut = false
          child.kill('SIGKILL')
        }
      })
      child.stderr?.on('data', (chunk) => {
        if (stderr.length < 8_192) stderr += chunk
      })
      child.once('error', (error) => {
        this.log.warn(`perception: source "${source.id}" failed to start: ${String(error)}`)
        finish('failed')
      })
      child.once('close', (code, signal) => {
        if (timedOut) {
          finish('timeout')
          return
        }
        if (code !== 0) {
          this.log.warn(`perception: source "${source.id}" exited ${code ?? signal}: ${stderr.trim()}`)
          finish('failed')
          return
        }
        let parsed
        try {
          parsed = JSON.parse(stdout)
        } catch {
          this.log.warn(`perception: source "${source.id}" did not print JSON: ${stderr.trim()}`)
          finish('failed')
          return
        }
        if (!Array.isArray(parsed)) {
          this.log.warn(`perception: source "${source.id}" did not print an array`)
          finish('failed')
          return
        }
        finish(parsed)
      })
    })
  }

  /** Append one sample's observations atomically, dropping the oldest past capacity. */
  appendObservations(source, observedAt, bodies) {
    const buffer = this.buffers.get(source.id) ?? []
    const observations = bodies.map(body => ({
      sourceId: source.id,
      observedAt,
      body,
    }))
    buffer.push(...observations)
    let dropped = 0
    while (buffer.length > source.capacity) {
      buffer.shift()
      dropped += 1
    }
    this.buffers.set(source.id, buffer)
    if (dropped > 0) {
      this.record(`source ${source.id}: dropped ${dropped} oldest observations`, false)
    }
  }

  // --- delivery ------------------------------------------------------------

  /** Build the digest view, oldest first, ties broken by source id. */
  buildDigest(latched) {
    const observations = []
    for (const source of latched.sources) {
      if (!source.enabled) continue
      observations.push(...(this.buffers.get(source.id) ?? []))
    }
    observations.push(...this.systemBuffer)
    return observations
      .map((observation, index) => ({ observation, index }))
      .sort((left, right) => {
        const byTime = left.observation.observedAt < right.observation.observedAt ? -1
          : left.observation.observedAt > right.observation.observedAt ? 1 : 0
        if (byTime !== 0) return byTime
        const bySource = left.observation.sourceId < right.observation.sourceId ? -1
          : left.observation.sourceId > right.observation.sourceId ? 1 : 0
        return bySource !== 0 ? bySource : left.index - right.index
      })
      .map(entry => entry.observation)
  }

  /** The fixed digest layout described in SKILL.md. */
  formatDigest(observations) {
    const count = observations.length
    const blocks = observations.map((observation, index) => {
      const marker = `${index + 1}. ${observation.sourceId} · ${observation.observedAt}`
      return `${marker}\n${formatBody(observation.body)}`
    })
    return `[perception] ${count} observation${count === 1 ? '' : 's'}\n\n${blocks.join('\n\n')}`
  }

  /** One delivery attempt; resolves whether the hand-off was accepted. */
  async deliver(observations, latched) {
    if (this.pair === null) return false
    let agent
    try {
      const result = await this.ctx.sessionController.resolveAgent(this.pair.sessionId)
      if (result === undefined || 'error' in result) return false
      agent = result.agent
    } catch (error) {
      this.log.warn(`perception: could not resolve the bound session: ${String(error)}`)
      return false
    }
    if (this.closing || this.lost || this.disposed) return false
    const message = () => ({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: this.formatDigest(observations) }],
      source: { kind: 'user' },
    })

    if (agent.status === 'idle') {
      try {
        agent.followup(message())
        return true
      } catch (error) {
        this.log.warn(`perception: delivering while idle failed: ${String(error)}`)
        return false
      }
    }
    if (latched.interrupt) {
      try {
        agent.steer(message())
        return true
      } catch (error) {
        this.log.warn(`perception: delivering as steering failed: ${String(error)}`)
        return false
      }
    }
    return this.waitForIdleDelivery(agent, message)
  }

  /** Wait for the busy session to become idle, then hand the digest over. */
  waitForIdleDelivery(agent, message) {
    if (Date.now() >= this.deadline) return Promise.resolve(false)
    return new Promise((resolve) => {
      let settled = false
      let timer = null
      let unsubscribe = () => {}
      const finish = (accepted) => {
        if (settled) return
        settled = true
        if (timer !== null) clearTimeout(timer)
        unsubscribe()
        this.deliveryAbort = null
        resolve(accepted)
      }
      const send = () => {
        try {
          agent.followup(message())
          finish(true)
        } catch (error) {
          this.log.warn(`perception: delivering after the wait failed: ${String(error)}`)
          finish(false)
        }
      }
      unsubscribe = this.ctx.on('agent/status', (payload) => {
        if (payload.agent !== agent) return
        if (payload.status === 'idle') send()
      })
      timer = setTimeout(() => finish(false), Math.max(0, this.deadline - Date.now()))
      timer.unref?.()
      this.deliveryAbort = () => finish(false)
      if (agent.status === 'idle') send()
    })
  }

  /** Clear every buffer that fed an accepted digest, in full. */
  clearDigestBuffers(latched) {
    for (const source of latched.sources) {
      if (!source.enabled) continue
      this.buffers.set(source.id, [])
    }
    this.systemBuffer = []
  }

  // --- requests ------------------------------------------------------------

  /** Enable the engine. */
  async enable() {
    if (this.disposed) throw new PerceptionError('disposed', 'Perception is shutting down')
    if (this.pair === null) throw new PerceptionError('not-bound', 'Bind a workspace and session first')
    if (this.closing) throw new PerceptionError('engine-closing', 'The engine is closing')
    if (this.enabled && this.phase !== 'stopped') return this.stateReport()
    if (!(await this.pairStillValid())) {
      await this.markLost()
      throw new PerceptionError('binding-lost', 'The bound workspace or session is gone')
    }
    this.enabled = true
    this.disableTaken = false
    this.stopRequested = false
    this.phase = 'reconciling'
    this.beginLoop(true)
    await this.persist()
    return this.snapshot()
  }

  /** Disable the engine, waiting for the phase boundary the state requires. */
  async disable() {
    if (this.phase === 'stopped' && !this.closing) {
      this.enabled = false
      await this.persist()
      return this.stateReport()
    }
    if (this.closing) {
      await this.waitStopped()
      return this.stateReport()
    }
    this.closing = true
    if (this.phase === 'idle' || this.phase === 'delivering') {
      await this.takeDisable()
    }
    await this.waitStopped()
    return this.stateReport()
  }

  /** Take a disable at the current boundary and record it. */
  async takeDisable() {
    if (this.disableTaken) return
    this.disableTaken = true
    this.enabled = false
    this.record('engine disabled', true)
    await this.persist()
    this.stopRequested = true
    this.deliveryAbort?.()
    this.idleAbort?.()
  }

  /** Bind a workspace and session; the engine must be off. */
  async bind({ workspaceId, sessionId, restoreEnabled }) {
    if (this.phase !== 'stopped' || this.enabled || this.closing || this.lost) {
      throw new PerceptionError('engine-running', 'Close the engine before changing the binding')
    }
    if (this.disposed) throw new PerceptionError('disposed', 'Perception is shutting down')
    const info = await this.inspectPair(workspaceId, sessionId)
    if (!info.ok) {
      const detail = {
        'root-mismatch': 'The session does not resolve the same project root as the workspace main directory',
        'session-not-in-workspace': 'The session is not in the selected workspace',
      }[info.code] ?? 'The workspace or session is missing, archived, or a subagent'
      throw new PerceptionError(info.code, detail)
    }
    const previous = this.pair
    const firstBinding = previous === null
    const projectRoot = info.projectRoot
    const skillDir = skillDirFor(projectRoot)
    const hadSnapshot = await pathExists(this.snapshotDir)
    const hadLive = await pathExists(skillDir)

    // Deploy before adopting the pair and before removing the old root's
    // folder: a failed deploy must leave the old binding, and its folder,
    // untouched. The old binding is only replaced once the new folder exists.
    if (hadSnapshot && (!hadLive || (previous !== null && previous.projectRoot !== projectRoot))) {
      await deploySnapshot({
        snapshotDir: this.snapshotDir,
        liveDir: skillDir,
        template: this.template,
        sessionId,
      })
    }
    if (previous !== null && previous.projectRoot !== projectRoot) {
      await removePath(previous.skillDir).catch((error) => {
        this.log.warn(`perception: could not remove the old deployed folder: ${String(error)}`)
      })
    }
    this.pair = {
      workspaceId: info.workspace.id,
      workspacePath: info.directory,
      sessionId,
      projectRoot,
      skillDir,
    }
    await this.loadAcceptedFromSnapshot()
    this.enabled = false
    this.closing = false
    await this.persist()

    const shouldRun = firstBinding ? true : restoreEnabled === true
    if (shouldRun) {
      this.enabled = true
      this.beginLoop(true)
      await this.persist()
    }
    return this.snapshot()
  }

  /** Unbind, removing the deployed folder and dropping the buffers. */
  async unbind() {
    if (this.phase !== 'stopped' || this.enabled || this.closing) {
      throw new PerceptionError('engine-running', 'Close the engine before unbinding')
    }
    if (this.pair === null) return this.stateReport()
    const pair = this.pair
    this.pair = null
    this.enabled = false
    await removePath(pair.skillDir).catch((error) => {
      this.log.warn(`perception: could not remove the deployed folder: ${String(error)}`)
    })
    this.buffers.clear()
    this.systemBuffer = []
    this.accepted = { tickInterval: DEFAULT_TICK_INTERVAL, interrupt: false, sources: [] }
    this.configDoc = null
    await this.persist()
    return this.snapshot()
  }

  /**
   * Take a shared setting change: accepted at once in `stopped`, `sampling`,
   * and `idle`; after the reconcile or the whole activation otherwise.
   */
  async setSetting(kind, value) {
    if (this.pair === null) throw new PerceptionError('not-bound', 'Bind a workspace and session first')
    if (this.closing) throw new PerceptionError('engine-closing', 'The engine is closing')
    if (this.phase === 'reconciling') {
      return this.enqueue(this.pendingReconcile, () => this.applySetting(kind, value))
    }
    if (this.phase === 'delivering') {
      return this.enqueue(this.pendingActivation, () => this.applySetting(kind, value))
    }
    return this.applySetting(kind, value)
  }

  /** Queue one change for a phase boundary. */
  enqueue(queue, run) {
    const deferred = new Deferred(run)
    queue.push(deferred)
    return deferred.promise
  }

  /** Run every queued change in order, settling each promise on its own. */
  async flushQueue(queue) {
    const entries = queue.splice(0)
    for (const deferred of entries) {
      try {
        deferred.resolve(await deferred.run())
      } catch (error) {
        deferred.reject(error)
      }
    }
  }

  /** Reject every queued change because the engine will not reach their boundary. */
  rejectQueues(error) {
    for (const queue of [this.pendingReconcile, this.pendingActivation]) {
      const entries = queue.splice(0)
      for (const deferred of entries) deferred.reject(error)
    }
  }

  /** Validate a setting change from the page. */
  validateSetting(kind, value) {
    if (kind === 'tickInterval' && (!Number.isInteger(value) || value < 1 || value > 120)) {
      throw new PerceptionError('invalid-value', 'tickInterval must be an integer from 1 to 120')
    }
    if (kind === 'interrupt' && typeof value !== 'boolean') {
      throw new PerceptionError('invalid-value', 'interrupt must be a boolean')
    }
  }

  /** Write one shared engine setting into the snapshot and the live config. */
  async applySetting(kind, value) {
    this.validateSetting(kind, value)
    await this.ensureSkillFolder()
    const snapshotPath = join(this.snapshotDir, 'config.json')
    const livePath = join(this.pair.skillDir, 'config.json')
    const snapshotDoc = await this.readWritableConfig(snapshotPath)
    snapshotDoc[kind] = value
    await writeJsonAtomic(snapshotPath, snapshotDoc)

    let liveDoc
    try {
      const parsed = JSON.parse(await readText(livePath))
      liveDoc = isPlainObject(parsed) ? parsed : structuredClone(snapshotDoc)
    } catch {
      liveDoc = structuredClone(snapshotDoc)
    }
    liveDoc[kind] = value
    await writeJsonAtomic(livePath, liveDoc)

    this.configDoc = snapshotDoc
    this.accepted.tickInterval = effectiveSetting(snapshotDoc, 'tickInterval')
    this.accepted.interrupt = effectiveSetting(snapshotDoc, 'interrupt')
    if (kind === 'tickInterval') {
      this.record(`tickInterval set to ${value}`, true)
      if (this.phase === 'delivering') this.deliveringTickApplied = true
      if (this.phase === 'idle') {
        this.idleDeadline = this.sampleStartedAt + value * 60_000
        this.idleWake?.()
      }
    } else {
      this.record(`interrupt ${value ? 'enabled' : 'disabled'}`, true)
    }
    // In `stopped` a shared change is written and reconciled in place: the
    // snapshot and file are already consistent, and the pass repairs anything
    // else the agent left in the folder without entering `reconciling`.
    if (this.phase === 'stopped' && this.pair !== null && !this.lost) await this.reconcile()
    return this.snapshot()
  }

  /** Read the config to modify, falling back to the accepted document. */
  async readWritableConfig(path) {
    const parsed = await readJsonOrUndefined(path)
    if (isPlainObject(parsed)) return structuredClone(parsed)
    return structuredClone(isPlainObject(this.configDoc) ? this.configDoc : this.defaultConfig)
  }

  /** Enable or disable one declared source. */
  async setSourceEnabled(id, value) {
    if (this.pair === null) throw new PerceptionError('not-bound', 'Bind a workspace and session first')
    if (this.closing) throw new PerceptionError('engine-closing', 'The engine is closing')
    if (typeof value !== 'boolean') throw new PerceptionError('invalid-value', 'enabled must be a boolean')
    if (!this.accepted.sources.some(source => source.id === id)) {
      throw new PerceptionError('unknown-source', `No source "${id}" is accepted`)
    }
    const run = () => this.applySourceEnabled(id, value)
    if (this.phase === 'reconciling') return this.enqueue(this.pendingReconcile, run)
    if (this.phase === 'delivering') return this.enqueue(this.pendingActivation, run)
    return run()
  }

  /** Write one source switch into the snapshot and the live config. */
  async applySourceEnabled(id, value) {
    await this.ensureSkillFolder()
    const snapshotPath = join(this.snapshotDir, 'config.json')
    const livePath = join(this.pair.skillDir, 'config.json')
    const update = (document) => {
      const next = structuredClone(document)
      if (!Array.isArray(next.sources)) next.sources = []
      const entry = next.sources.find(source => isPlainObject(source) && source.id === id)
      if (entry === undefined) {
        const accepted = this.accepted.sources.find(source => source.id === id)
        if (accepted === undefined) throw new PerceptionError('unknown-source', `No source "${id}" is accepted`)
        next.sources.push({
          id: accepted.id,
          title: accepted.title,
          description: accepted.description,
          capacity: accepted.capacity,
          enabled: value,
        })
      } else {
        entry.enabled = value
      }
      return next
    }

    const snapshotDoc = update(await this.readWritableConfig(snapshotPath))
    await writeJsonAtomic(snapshotPath, snapshotDoc)
    let liveDoc
    try {
      const parsed = JSON.parse(await readText(livePath))
      // Only a readable list has a field to preserve. A missing or malformed
      // list is the snapshot's to restore, so start the write from there.
      liveDoc = isPlainObject(parsed) && Array.isArray(parsed.sources)
        ? update(parsed)
        : snapshotDoc
    } catch {
      liveDoc = snapshotDoc
    }
    await writeJsonAtomic(livePath, liveDoc)

    this.configDoc = snapshotDoc
    const acceptedSource = this.accepted.sources.find(source => source.id === id)
    if (acceptedSource !== undefined) acceptedSource.enabled = value
    this.record(`source ${id} ${value ? 'enabled' : 'disabled'}`, true)
    if (this.phase === 'stopped' && this.pair !== null && !this.lost) await this.reconcile()
    return this.snapshot()
  }

  /** Remove timers, children, and the loop; called when the plugin unloads. */
  async dispose() {
    // The Host is unloading, not the user turning the engine off: keep the
    // switch the user left, unless a disable is already in flight.
    const keepSwitch = this.enabled && !this.closing
    this.disposed = true
    this.enabled = false
    this.closing = false
    this.stopRequested = true
    this.deliveryAbort?.()
    this.idleAbort?.()
    for (const child of this.children) child.kill('SIGKILL')
    this.children.clear()
    this.rejectQueues(new PerceptionError('disposed', 'Perception is shutting down'))
    await this.persist(keepSwitch)
    // Give the loop a chance to observe the flags; do not block plugin unload forever.
    await Promise.race([this.loopPromise ?? Promise.resolve(), delay(2_000)])
  }
}
