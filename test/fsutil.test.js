import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mirrorTree, sameTree } from '../src/fsutil.js'

async function scratch() {
  const root = await mkdtemp(join(tmpdir(), 'perception-fsutil-'))
  return {
    root,
    source: join(root, 'source'),
    destination: join(root, 'destination'),
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

test('mirrorTree copies, updates, and removes entries', async () => {
  const { source, destination, cleanup } = await scratch()
  try {
    await mkdir(join(source, 'nested'), { recursive: true })
    await writeFile(join(source, 'nested', 'poll.js'), 'first')
    await writeFile(join(source, 'keep.txt'), 'keep')
    await mkdir(destination, { recursive: true })
    await writeFile(join(destination, 'keep.txt'), 'keep')
    await writeFile(join(destination, 'extra.txt'), 'extra')

    await mirrorTree(source, destination)

    assert.equal(await readFile(join(destination, 'nested', 'poll.js'), 'utf8'), 'first')
    assert.equal(await readFile(join(destination, 'keep.txt'), 'utf8'), 'keep')
    await assert.rejects(stat(join(destination, 'extra.txt')), { code: 'ENOENT' })
    assert.equal(await sameTree(source, destination), true)

    await writeFile(join(source, 'nested', 'poll.js'), 'second')
    await mirrorTree(source, destination)
    assert.equal(await readFile(join(destination, 'nested', 'poll.js'), 'utf8'), 'second')
  } finally {
    await cleanup()
  }
})

test('mirrorTree replaces a destination file with a source directory', async () => {
  const { source, destination, cleanup } = await scratch()
  try {
    await mkdir(join(source, 'git-commits'), { recursive: true })
    await writeFile(join(source, 'git-commits', 'poll.js'), 'source script')
    await mkdir(destination, { recursive: true })
    await writeFile(join(destination, 'git-commits'), 'a file that blocks the directory')

    await mirrorTree(source, destination)

    assert.equal((await stat(join(destination, 'git-commits'))).isDirectory(), true)
    assert.equal(await readFile(join(destination, 'git-commits', 'poll.js'), 'utf8'), 'source script')
    assert.equal(await sameTree(source, destination), true)
  } finally {
    await cleanup()
  }
})

test('mirrorTree replaces a destination directory with a source file', async () => {
  const { source, destination, cleanup } = await scratch()
  try {
    await mkdir(source, { recursive: true })
    await writeFile(join(source, 'planner'), 'now a file')
    await mkdir(join(destination, 'planner'), { recursive: true })
    await writeFile(join(destination, 'planner', 'leftover.txt'), 'leftover')

    await mirrorTree(source, destination)

    assert.equal((await stat(join(destination, 'planner'))).isFile(), true)
    assert.equal(await readFile(join(destination, 'planner'), 'utf8'), 'now a file')
    assert.equal(await sameTree(source, destination), true)
  } finally {
    await cleanup()
  }
})

test('mirrorTree replaces a destination link with a source file', async (t) => {
  const { source, destination, cleanup } = await scratch()
  try {
    await mkdir(source, { recursive: true })
    await writeFile(join(source, 'status'), 'regular file')
    await mkdir(destination, { recursive: true })
    try {
      await symlink(join(source, 'missing'), join(destination, 'status'))
    } catch (error) {
      if (error?.code === 'EPERM' || error?.code === 'EACCES') {
        t.skip('symbolic links are not permitted on this platform')
        return
      }
      throw error
    }

    await mirrorTree(source, destination)

    assert.equal((await stat(join(destination, 'status'))).isFile(), true)
    assert.equal(await readFile(join(destination, 'status'), 'utf8'), 'regular file')
    assert.equal(await sameTree(source, destination), true)
  } finally {
    await cleanup()
  }
})
