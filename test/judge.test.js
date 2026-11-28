import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_CAPACITY, DEFAULT_TICK_INTERVAL, isSourceId, judgeConfig, runtimeFromConfig,
} from '../src/judge.js'

function snapshot() {
  return {
    tickInterval: 2,
    interrupt: false,
    sources: [{
      id: 'planner',
      title: 'Planner',
      description: 'The agent schedule.',
      capacity: 20,
      enabled: true,
    }],
  }
}

test('a pristine file produces no records', () => {
  const base = snapshot()
  const result = judgeConfig(structuredClone(base), base)
  assert.equal(result.changed, false)
  assert.deepEqual(result.records, [])
  assert.equal(result.restoredWholeFile, false)
  assert.deepEqual(result.config, base)
})

test('a legal new source is accepted and recorded', () => {
  const base = snapshot()
  const file = structuredClone(base)
  file.sources.push({
    id: 'sensor',
    title: 'Git commits',
    description: 'New commits on the current branch.',
    capacity: 5,
    enabled: true,
  })
  const result = judgeConfig(file, base)
  assert.equal(result.changed, true)
  assert.deepEqual(result.records, ['source sensor added'])
  assert.deepEqual(result.config.sources.at(-1), file.sources.at(-1))
})

test('a new source with an invalid field is dropped whole', () => {
  const base = snapshot()
  const file = structuredClone(base)
  file.sources.push({ id: 'broken', title: '', description: 'Still broken.' })
  const result = judgeConfig(file, base)
  assert.equal(result.changed, true)
  assert.deepEqual(result.records, ['source broken rejected: title is not a non-empty string'])
  assert.equal(result.config.sources.length, 1)
})

test('a known field is reverted to the snapshot value', () => {
  const base = snapshot()
  const file = structuredClone(base)
  file.sources[0].capacity = 0
  const result = judgeConfig(file, base)
  assert.equal(result.changed, true)
  assert.deepEqual(result.records, ['source planner: capacity reverted to 20'])
  assert.equal(result.config.sources[0].capacity, 20)
})

test('a missing required field on a known source is reverted', () => {
  const base = snapshot()
  const file = structuredClone(base)
  delete file.sources[0].title
  const result = judgeConfig(file, base)
  assert.equal(result.changed, true)
  assert.deepEqual(result.records, ['source planner: title reverted to "Planner"'])
  assert.equal(result.config.sources[0].title, 'Planner')
})

test('an unreadable source list is replaced from the snapshot', () => {
  const base = snapshot()
  const file = structuredClone(base)
  file.sources = {}
  const result = judgeConfig(file, base)
  assert.equal(result.changed, true)
  assert.deepEqual(result.records, ['sources restored from the snapshot'])
  assert.deepEqual(result.config.sources, base.sources)
})

test('duplicate source ids restore the whole list', () => {
  const base = snapshot()
  const file = structuredClone(base)
  file.sources.push({ ...file.sources[0] })
  const result = judgeConfig(file, base)
  assert.equal(result.changed, true)
  assert.deepEqual(result.records, ['sources restored from the snapshot'])
  assert.equal(result.config.sources.length, 1)
})

test('unknown keys survive a judgement', () => {
  const base = snapshot()
  const file = structuredClone(base)
  file.extra = { keep: true }
  file.sources[0].extra = 'keep'
  const result = judgeConfig(file, base)
  assert.equal(result.changed, false)
  assert.deepEqual(result.config.extra, { keep: true })
  assert.equal(result.config.sources[0].extra, 'keep')
})

test('invalid engine settings are reverted', () => {
  const base = snapshot()
  const file = structuredClone(base)
  file.tickInterval = 0
  file.interrupt = 'yes'
  const result = judgeConfig(file, base)
  assert.equal(result.changed, true)
  assert.deepEqual(result.records, [
    'tickInterval reverted to 2',
    'interrupt reverted to false',
  ])
  assert.equal(result.config.tickInterval, 2)
  assert.equal(result.config.interrupt, false)
})

test('a non-object document restores the snapshot whole', () => {
  const base = snapshot()
  const result = judgeConfig([], base)
  assert.equal(result.changed, true)
  assert.equal(result.restoredWholeFile, true)
  assert.deepEqual(result.records, [])
  assert.deepEqual(result.config, base)
})

test('source ids follow the documented shape', () => {
  assert.equal(isSourceId('planner'), true)
  assert.equal(isSourceId('sensor_2'), true)
  assert.equal(isSourceId('system'), false)
  assert.equal(isSourceId('Planner'), false)
  assert.equal(isSourceId('-planner'), false)
  assert.equal(isSourceId('a'.repeat(65)), false)
})

test('runtimeFromConfig applies defaults', () => {
  assert.deepEqual(runtimeFromConfig({}), {
    tickInterval: DEFAULT_TICK_INTERVAL,
    interrupt: false,
    sources: [],
  })
  const runtime = runtimeFromConfig({
    tickInterval: 5,
    interrupt: true,
    sources: [{ id: 'feed', title: 'Feed' }],
  })
  assert.equal(runtime.tickInterval, 5)
  assert.equal(runtime.interrupt, true)
  assert.deepEqual(runtime.sources, [{
    id: 'feed',
    title: 'Feed',
    description: '',
    capacity: DEFAULT_CAPACITY,
    enabled: true,
  }])
})
