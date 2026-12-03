import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PerceptionEngine } from '../src/engine.js'

function silentLogger() {
  return { debug() {}, info() {}, warn() {}, error() {} }
}

/** An engine over an empty temporary harness home. */
async function mount() {
  const home = await mkdtemp(join(tmpdir(), 'perception-engine-'))
  const engine = new PerceptionEngine({ logger: silentLogger }, {
    home,
    template: 'test template',
    defaultsDir: join(process.cwd(), 'skill'),
  })
  await engine.ensureDirectories()
  return {
    engine,
    async cleanup() {
      await rm(home, { recursive: true, force: true })
    },
    async savedSwitch() {
      const state = JSON.parse(await readFile(join(home, 'perception', 'state.json'), 'utf8'))
      return state.enabled
    },
  }
}

test('disposal keeps the switch the user left on', async () => {
  const mounted = await mount()
  try {
    mounted.engine.enabled = true
    await mounted.engine.persist()
    await mounted.engine.dispose()
    assert.equal(await mounted.savedSwitch(), true)
  } finally {
    await mounted.cleanup()
  }
})

test('disposal after a disable request saves off', async () => {
  const mounted = await mount()
  try {
    mounted.engine.enabled = true
    mounted.engine.closing = true
    await mounted.engine.dispose()
    assert.equal(await mounted.savedSwitch(), false)
  } finally {
    await mounted.cleanup()
  }
})

test('a disposed loop teardown keeps the saved switch', async () => {
  const mounted = await mount()
  try {
    mounted.engine.enabled = true
    await mounted.engine.persist()
    mounted.engine.disposed = true
    await mounted.engine.runLoop()
    assert.equal(await mounted.savedSwitch(), true)
  } finally {
    await mounted.cleanup()
  }
})

test('a user disable still saves off', async () => {
  const mounted = await mount()
  try {
    mounted.engine.enabled = true
    mounted.engine.phase = 'stopped'
    await mounted.engine.disable()
    assert.equal(await mounted.savedSwitch(), false)
  } finally {
    await mounted.cleanup()
  }
})
