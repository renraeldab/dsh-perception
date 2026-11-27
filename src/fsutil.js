/** Small filesystem helpers shared by the perception Host half. */

import { constants } from 'node:fs'
import { access, cp, lstat, mkdir, readFile, readdir, readlink, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'

/** Whether a path exists. */
export async function pathExists(path) {
  try {
    await access(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

/** Ensure a directory exists. */
export async function ensureDir(path) {
  await mkdir(path, { recursive: true })
}

/** Read UTF-8 text, or undefined when the file is missing. */
export async function readText(path) {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined
    throw error
  }
}

/** Parse JSON, or undefined when the file is missing; invalid JSON throws a SyntaxError. */
export async function readJson(path) {
  const text = await readText(path)
  if (text === undefined) return undefined
  return JSON.parse(text)
}

/** A same-directory temporary path unique within this process. */
let temporaryCounter = 0
export function temporaryPath(path) {
  temporaryCounter += 1
  return `${path}.tmp-${process.pid}-${Date.now()}-${temporaryCounter}`
}

/** Write UTF-8 text through a same-directory temporary file and rename. */
export async function writeTextAtomic(path, text) {
  await ensureDir(dirname(path))
  const temporary = temporaryPath(path)
  await writeFile(temporary, text)
  await rename(temporary, path)
}

/** Write one value as pretty JSON with a trailing newline, atomically. */
export async function writeJsonAtomic(path, value) {
  await writeTextAtomic(path, `${JSON.stringify(value, null, 2)}\n`)
}

/** Remove a file or directory if it exists. */
export async function removePath(path) {
  await rm(path, { recursive: true, force: true })
}

/** Copy a whole tree into a missing destination (used only for a fresh deploy). */
export async function copyTree(source, destination) {
  await ensureDir(dirname(destination))
  await cp(source, destination, { recursive: true, force: true, errorOnExist: false })
}

/**
 * One walked entry: a directory, a regular file, or a symbolic link.
 * Timestamps are kept so an unchanged file is not copied again.
 */
export async function walkTree(root) {
  const entries = new Map()
  async function walk(directory, prefix) {
    const children = await readdir(directory, { withFileTypes: true })
    for (const child of children.sort((left, right) => left.name.localeCompare(right.name))) {
      const absolute = join(directory, child.name)
      const relativePath = prefix === '' ? child.name : `${prefix}/${child.name}`
      const info = await lstat(absolute)
      if (child.isDirectory()) {
        entries.set(relativePath, { kind: 'directory', mode: info.mode })
        await walk(absolute, relativePath)
      } else if (child.isSymbolicLink()) {
        entries.set(relativePath, { kind: 'symlink', target: await readlink(absolute), mode: info.mode })
      } else {
        entries.set(relativePath, {
          kind: 'file',
          size: info.size,
          mtimeMs: info.mtimeMs,
          atimeMs: info.atimeMs,
          mode: info.mode,
        })
      }
    }
  }
  await walk(root, '')
  return entries
}

/**
 * Make `destination` an exact copy of `source`: copy missing or changed entries
 * and remove destination entries the source does not have. Directories are
 * compared by presence, files by size and modification time, links by target.
 */
export async function mirrorTree(source, destination) {
  const sourceEntries = await walkTree(source)
  const destinationEntries = await walkTree(destination).catch((error) => {
    if (error?.code === 'ENOENT') return new Map()
    throw error
  })

  // Remove what the source no longer has first, deepest first. Removing an
  // extra child before its parent is replaced also avoids touching a path that
  // is about to stop being a directory.
  const extras = [...destinationEntries.keys()]
    .filter((relativePath) => !sourceEntries.has(relativePath))
    .sort((left, right) => right.split('/').length - left.split('/').length)
  for (const relativePath of extras) {
    await removePath(join(destination, relativePath))
  }

  // Directories first, shallow to deep. A file or link in the way is replaced
  // rather than producing EEXIST or ENOTDIR later.
  const directories = [...sourceEntries.entries()]
    .filter(([, entry]) => entry.kind === 'directory')
    .sort(([left], [right]) => left.split('/').length - right.split('/').length)
  for (const [relativePath] of directories) {
    const target = join(destination, relativePath)
    const current = destinationEntries.get(relativePath)
    if (current !== undefined && current.kind !== 'directory') await removePath(target)
    await ensureDir(target)
  }

  for (const [relativePath, entry] of sourceEntries) {
    if (entry.kind === 'directory') continue
    const target = join(destination, relativePath)
    const current = destinationEntries.get(relativePath)
    if (entry.kind === 'symlink') {
      if (current?.kind === 'symlink' && current.target === entry.target) continue
      await removePath(target)
      await ensureDir(dirname(target))
      await symlink(entry.target, target)
      continue
    }
    if (current?.kind === 'file' && current.size === entry.size && current.mtimeMs === entry.mtimeMs) {
      continue
    }
    // A file can replace a link or a directory as well as an older file.
    if (current !== undefined && current.kind !== 'file') await removePath(target)
    await ensureDir(dirname(target))
    const temporary = temporaryPath(target)
    await cp(join(source, relativePath), temporary, { force: true })
    await rename(temporary, target)
    await utimes(target, entry.atimeMs / 1000, entry.mtimeMs / 1000).catch(() => {})
  }
}

/** Whether a directory currently holds the same tree (used by verification only). */
export async function sameTree(left, right) {
  const [leftEntries, rightEntries] = await Promise.all([walkTree(left), walkTree(right)])
  if (leftEntries.size !== rightEntries.size) return false
  for (const [relativePath, entry] of leftEntries) {
    const other = rightEntries.get(relativePath)
    if (other === undefined || other.kind !== entry.kind) return false
    if (entry.kind === 'file' && (entry.size !== other.size || entry.mtimeMs !== other.mtimeMs)) return false
    if (entry.kind === 'symlink' && entry.target !== other.target) return false
  }
  return true
}

/** Stat without throwing on ENOENT. */
export async function statOrUndefined(path) {
  try {
    return await stat(path)
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined
    throw error
  }
}

/** Relative path text with forward slashes, for logs and records. */
export function relativePath(root, path) {
  return relative(root, path).split(sep).join('/')
}
