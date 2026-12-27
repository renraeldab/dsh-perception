import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PerceptionEngine } from '../src/engine.js'

function silentLogger() {
  return { debug() {}, info() {}, warn() {}, error() {} }
}

/** A Host context with one workspace, one default environment, and stored sessions. */
function host({ mainDirectory, sessionIds, sessions, archived = [] }) {
  const workspace = {
    id: 'workspace-1',
    defaultEnvironmentId: 'environment-1',
    title: 'Project',
    sessionIds,
  }
  const ctx = {
    logger: silentLogger,
    workspaceRegistry: {
      archivedSessionIds: archived,
      get(id) {
        return id === workspace.id ? workspace : undefined
      },
      environments: {
        mainDirectory(id) {
          if (id !== workspace.defaultEnvironmentId) throw new Error(`unknown environment ${String(id)}`)
          return mainDirectory
        },
      },
    },
    sessionPersistence: {
      async stat(id) {
        return sessions.get(id)
      },
    },
    sessionController: {
      async resolveAgent() {
        return { error: new Error('not used') }
      },
    },
    on() {
      return () => {}
    },
  }
  return ctx
}

/** A project directory with a git root marker. */
async function project(prefix) {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  await mkdir(join(directory, '.git'))
  return directory
}

function session(id, cwd) {
  return { header: { id, cwd, origin: undefined } }
}

function engineFor(ctx, home) {
  return new PerceptionEngine(ctx, {
    home,
    template: 'bound {{SESSION_ID}}',
    defaultsDir: join(process.cwd(), 'skill'),
  })
}

test('a fresh binding resolves the workspace main directory and project root', async () => {
  const home = await mkdtemp(join(tmpdir(), 'perception-home-'))
  const root = await project('perception-binding-main-')
  const source = join(root, 'source')
  await mkdir(source)
  try {
    const ctx = host({
      mainDirectory: root,
      sessionIds: ['session-1'],
      sessions: new Map([['session-1', session('session-1', source)]]),
    })
    const info = await engineFor(ctx, home).inspectPair('workspace-1', 'session-1')
    assert.equal(info.ok, true)
    assert.equal(info.directory, root)
    assert.equal(info.projectRoot, root)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('a session outside the workspace account cannot be bound', async () => {
  const home = await mkdtemp(join(tmpdir(), 'perception-home-'))
  const root = await project('perception-binding-members-')
  try {
    const ctx = host({
      mainDirectory: root,
      sessionIds: [],
      sessions: new Map([['session-1', session('session-1', root)]]),
    })
    const info = await engineFor(ctx, home).inspectPair('workspace-1', 'session-1')
    assert.equal(info.ok, false)
    assert.equal(info.code, 'session-not-in-workspace')
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('a session resolving another project root cannot be bound', async () => {
  const home = await mkdtemp(join(tmpdir(), 'perception-home-'))
  const root = await project('perception-binding-root-')
  const other = await project('perception-binding-other-')
  try {
    const ctx = host({
      mainDirectory: root,
      sessionIds: ['session-1'],
      sessions: new Map([['session-1', session('session-1', other)]]),
    })
    const info = await engineFor(ctx, home).inspectPair('workspace-1', 'session-1')
    assert.equal(info.ok, false)
    assert.equal(info.code, 'root-mismatch')
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(other, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('a saved binding keeps its recorded root when the workspace main directory changes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'perception-home-'))
  const oldRoot = await project('perception-binding-old-')
  const newRoot = await project('perception-binding-new-')
  try {
    const stateDir = join(home, 'perception')
    await mkdir(stateDir, { recursive: true })
    await writeFile(join(stateDir, 'state.json'), JSON.stringify({
      version: 1,
      pair: { workspaceId: 'workspace-1', workspacePath: oldRoot, sessionId: 'session-1' },
      enabled: false,
    }))
    const ctx = host({
      mainDirectory: newRoot,
      sessionIds: ['session-1'],
      sessions: new Map([['session-1', session('session-1', oldRoot)]]),
    })
    const engine = engineFor(ctx, home)
    await engine.initialize()

    assert.equal(engine.pair.workspacePath, oldRoot)
    assert.equal(engine.pair.projectRoot, oldRoot)
    assert.equal(await engine.pairStillValid(), true)

    const saved = JSON.parse(await readFile(join(stateDir, 'state.json'), 'utf8'))
    assert.equal(saved.version, 2)
    assert.equal(saved.pair.workspacePath, oldRoot)
    assert.equal(saved.pair.projectRoot, oldRoot)

    const restored = engineFor(ctx, home)
    await restored.initialize()
    assert.equal(restored.pair.workspacePath, oldRoot)
    assert.equal(restored.pair.projectRoot, oldRoot)
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(oldRoot, { recursive: true, force: true })
    await rm(newRoot, { recursive: true, force: true })
  }
})

test('a fresh bind records the main directory and project root', async () => {
  const home = await mkdtemp(join(tmpdir(), 'perception-home-'))
  const root = await project('perception-binding-bind-')
  try {
    const ctx = host({
      mainDirectory: root,
      sessionIds: ['session-1'],
      sessions: new Map([['session-1', session('session-1', root)]]),
    })
    const engine = engineFor(ctx, home)
    await engine.ensureDirectories()
    engine.beginLoop = () => {}
    const state = await engine.bind({ workspaceId: 'workspace-1', sessionId: 'session-1', restoreEnabled: false })
    assert.equal(state.bound, true)
    assert.equal(state.binding.workspacePath, root)
    assert.equal(state.binding.projectRoot, root)
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(root, { recursive: true, force: true })
  }
})
