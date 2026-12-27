/**
 * Verify the npm tarball boundary before a release.
 *
 * Runtime files must be present; development-only trees (design docs, examples,
 * tests, CI, and maintainer scripts) must not be.
 */

import { execFileSync } from 'node:child_process'

const root = process.cwd()
const required = [
  'package.json',
  'index.js',
  'client.js',
  'cordis.patch.yml',
  'icon.svg',
  'README.md',
  'LICENSE',
  'src/engine.js',
  'src/fsutil.js',
  'src/judge.js',
  'src/skill-store.js',
  'skill/SKILL.md.tmpl',
  'skill/config.json',
  'skill/planner/poll.js',
  'skill/planner/plans.json',
  'skill/planner/fired.json',
  'locale/en.json',
  'locale/zh.json',
  'plugin-docs/DETAIL.md',
  'plugin-docs/DETAIL.zh.md',
  'plugin-docs/preview.svg',
]
const forbidden = [
  'docs/',
  'examples/',
  'test/',
  'scripts/',
  '.github/',
  'AGENTS.md',
]

let result
try {
  result = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }))
} catch (error) {
  process.stderr.write(`npm pack --dry-run failed:\n${String(error.stderr ?? error.message)}\n`)
  process.exit(1)
}

const packed = new Set(result[0].files.map(entry => entry.path))
const problems = []

for (const file of required) {
  if (!packed.has(file)) problems.push(`missing from tarball: ${file}`)
}
for (const path of packed) {
  if (forbidden.some(prefix => path === prefix || path.startsWith(prefix))) {
    problems.push(`must not be packed: ${path}`)
  }
}
const readmeCandidates = [...packed]
  .filter(path => !path.includes('/') && /^readme(?:$|\.)/i.test(path))
if (readmeCandidates.length !== 1 || readmeCandidates[0] !== 'README.md') {
  problems.push(`root README files must select README.md only: ${readmeCandidates.join(', ') || '(none)'}`)
}

if (problems.length > 0) {
  process.stderr.write(problems.join('\n') + '\n')
  process.exit(1)
}

console.log(`package boundary ok: ${packed.size} files, ${result[0].filename}`)
