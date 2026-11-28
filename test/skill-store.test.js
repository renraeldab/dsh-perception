import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  archiveTree, deploySnapshot, ensureSnapshot, renderSkill, writeGeneratedSkill,
} from '../src/skill-store.js'

const template = '# perception\n\nBound to {{SESSION_ID}}.\n'

async function scratch() {
  const root = await mkdtemp(join(tmpdir(), 'perception-skill-store-'))
  return {
    root,
    snapshot: join(root, 'snapshot'),
    live: join(root, 'project', '.dsh', 'skills', 'perception'),
    defaults: join(root, 'defaults'),
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

test('renderSkill replaces every placeholder', () => {
  assert.equal(renderSkill('a {{SESSION_ID}} b {{SESSION_ID}}', 'session-1'), 'a session-1 b session-1')
})

test('writeGeneratedSkill only writes when the generated text changes', async () => {
  const { live, cleanup } = await scratch()
  try {
    await mkdir(live, { recursive: true })
    await writeFile(join(live, 'SKILL.md'), 'old')
    assert.equal(await writeGeneratedSkill(live, template, 'session-1'), true)
    assert.equal(await readFile(join(live, 'SKILL.md'), 'utf8'), renderSkill(template, 'session-1'))
    assert.equal(await writeGeneratedSkill(live, template, 'session-1'), false)
    assert.equal(await writeGeneratedSkill(live, template, 'session-2'), true)
    assert.equal(await readFile(join(live, 'SKILL.md'), 'utf8'), renderSkill(template, 'session-2'))
  } finally {
    await cleanup()
  }
})

test('deploySnapshot mirrors the snapshot and regenerates SKILL.md', async () => {
  const { snapshot, live, cleanup } = await scratch()
  try {
    await mkdir(join(snapshot, 'planner'), { recursive: true })
    await writeFile(join(snapshot, 'config.json'), '{}\n')
    await writeFile(join(snapshot, 'SKILL.md'), renderSkill(template, 'old-session'))
    await writeFile(join(snapshot, 'planner', 'plans.json'), '{"plans":[]}\n')

    await deploySnapshot({ snapshotDir: snapshot, liveDir: live, template, sessionId: 'new-session' })

    assert.equal(await readFile(join(live, 'config.json'), 'utf8'), '{}\n')
    assert.equal(await readFile(join(live, 'planner', 'plans.json'), 'utf8'), '{"plans":[]}\n')
    assert.equal(await readFile(join(live, 'SKILL.md'), 'utf8'), renderSkill(template, 'new-session'))
  } finally {
    await cleanup()
  }
})

test('ensureSnapshot adopts a missing snapshot from a live folder', async () => {
  const { snapshot, live, defaults, cleanup } = await scratch()
  try {
    await mkdir(join(live, 'feed'), { recursive: true })
    await writeFile(join(live, 'config.json'), '{"sources":[]}\n')
    await writeFile(join(live, 'feed', 'poll.js'), 'script\n')
    await writeFile(join(live, 'SKILL.md'), renderSkill(template, 'live-session'))
    await mkdir(defaults, { recursive: true })
    await writeFile(join(defaults, 'config.json'), '{"default":true}\n')

    assert.equal(await ensureSnapshot({
      snapshotDir: snapshot, liveDir: live, defaultsDir: defaults, template, sessionId: 'live-session',
    }), true)
    assert.equal(await readFile(join(snapshot, 'config.json'), 'utf8'), '{"sources":[]}\n')
    assert.equal(await readFile(join(snapshot, 'feed', 'poll.js'), 'utf8'), 'script\n')
    assert.equal(await readFile(join(snapshot, 'SKILL.md'), 'utf8'), renderSkill(template, 'live-session'))
    assert.equal(await ensureSnapshot({
      snapshotDir: snapshot, liveDir: live, defaultsDir: defaults, template, sessionId: 'other',
    }), false)
  } finally {
    await cleanup()
  }
})

test('archiveTree makes the snapshot an exact copy of the live folder', async () => {
  const { snapshot, live, cleanup } = await scratch()
  try {
    await mkdir(join(snapshot, 'old'), { recursive: true })
    await writeFile(join(snapshot, 'old', 'stale.txt'), 'stale')
    await mkdir(join(live, 'feed'), { recursive: true })
    await writeFile(join(live, 'feed', 'poll.js'), 'script\n')

    await archiveTree({ liveDir: live, snapshotDir: snapshot })

    assert.equal(await readFile(join(snapshot, 'feed', 'poll.js'), 'utf8'), 'script\n')
    await assert.rejects(readFile(join(snapshot, 'old', 'stale.txt')), { code: 'ENOENT' })
  } finally {
    await cleanup()
  }
})
