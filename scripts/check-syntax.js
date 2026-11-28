/** Parse-check every JavaScript file in the repository. */

import { execFileSync } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'

const root = process.cwd()
const skip = new Set(['.git', 'node_modules'])
const files = []

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (skip.has(entry.name)) continue
      await walk(join(directory, entry.name))
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(join(directory, entry.name))
    }
  }
}

await walk(root)
files.sort()

for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' })
  } catch (error) {
    process.stderr.write(`syntax check failed: ${relative(root, file)}\n`)
    process.stderr.write(String(error.stderr ?? error.message) + '\n')
    process.exit(1)
  }
}

console.log(`syntax checked ${files.length} JavaScript files`)
