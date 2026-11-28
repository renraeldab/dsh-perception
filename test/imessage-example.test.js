import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const pollPath = join(root, 'examples', 'imessage', 'poll.js')

const fakeImsg = `#!/usr/bin/env node
const command = process.argv[2]
if (command === 'chats') {
  console.log(JSON.stringify({ id: 7, is_group: false, participants: ['+1 (555) 123-4567'], last_message_at: '2026-11-28T12:00:00Z' }))
} else if (command === 'history') {
  console.log(JSON.stringify({ id: 10, is_from_me: false, sender: '+15551234567', created_at: '2026-11-28T12:00:00Z', text: 'old' }))
} else if (command === 'watch') {
  console.log(JSON.stringify({ id: 12, is_from_me: false, sender: '+15551234567', created_at: '2026-11-28T12:01:00Z', text: 'ping' }))
  console.log(JSON.stringify({ id: 13, is_from_me: true, sender: '+15551234567', created_at: '2026-11-28T12:01:01Z', text: 'pong' }))
}
`

test('imessage example baselines and reports only incoming text', async (t) => {
  if (process.platform === 'win32') {
    t.skip('the example targets macOS')
    return
  }
  const directory = await mkdtemp(join(tmpdir(), 'perception-imessage-example-'))
  const source = join(directory, 'source')
  const fakePath = join(directory, 'imsg')
  try {
    await writeFile(fakePath, fakeImsg)
    await chmod(fakePath, 0o755)
    await mkdir(source, { recursive: true })
    await copyFile(pollPath, join(source, 'poll.js'))

    const env = {
      ...process.env,
      IMSG_BIN: fakePath,
      IMSG_TARGET: '+15551234567',
    }
    const first = spawnSync(process.execPath, [join(source, 'poll.js')], {
      cwd: source,
      encoding: 'utf8',
      env,
    })
    assert.equal(first.status, 0, first.stderr)
    assert.deepEqual(JSON.parse(first.stdout), [])
    assert.equal(JSON.parse(await readFile(join(source, 'mark.json'), 'utf8')).lastRowid, 10)

    const second = spawnSync(process.execPath, [join(source, 'poll.js')], {
      cwd: source,
      encoding: 'utf8',
      env,
    })
    assert.equal(second.status, 0, second.stderr)
    assert.deepEqual(JSON.parse(second.stdout), [{
      id: 12,
      from: '+15551234567',
      text: 'ping',
      at: '2026-11-28T12:01:00Z',
    }])
    assert.equal(JSON.parse(await readFile(join(source, 'mark.json'), 'utf8')).lastRowid, 13)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
