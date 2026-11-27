/**
 * The skill folder and the snapshot outside it.
 *
 * The folder belongs to the project and the snapshot to the harness home. This
 * module owns their paths, the generated instruction, deploying a snapshot into
 * a project, and archiving the folder back into the snapshot.
 */

import { cp, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  copyTree, ensureDir, mirrorTree, pathExists, readText, writeTextAtomic,
} from './fsutil.js'

/** The skill's folder name, which is also its catalog name. */
export const SKILL_NAME = 'perception'

/** The folder that holds one project's copy of the skill. */
export function skillDirFor(projectRoot) {
  return join(projectRoot, '.dsh', 'skills', SKILL_NAME)
}

/**
 * The project root DSH's skill provider resolves: the closest directory at or
 * above the start that contains `.git`, else the start itself.
 */
export async function resolveProjectRoot(start) {
  const absolute = resolve(start)
  let current = absolute
  for (;;) {
    if (await pathExists(join(current, '.git'))) return current
    const parent = dirname(current)
    if (parent === current) return absolute
    current = parent
  }
}

/** Fill the generated instruction with the bound session. */
export function renderSkill(template, sessionId) {
  return template.replaceAll('{{SESSION_ID}}', sessionId)
}

/** Write the generated instruction when it differs; returns whether a write happened. */
export async function writeGeneratedSkill(skillDir, template, sessionId) {
  const text = renderSkill(template, sessionId)
  const current = await readText(join(skillDir, 'SKILL.md'))
  if (current === text) return false
  await writeTextAtomic(join(skillDir, 'SKILL.md'), text)
  return true
}

/**
 * Create the snapshot when it does not exist yet.
 *
 * A folder that exists without a snapshot is adopted as the baseline, because
 * its sources are the only copy available; otherwise the first install builds
 * the folder from the shipped defaults. The instruction is always generated for
 * the bound session.
 * @param options.snapshotDir - archive directory to create.
 * @param options.liveDir - deployed skill folder, if any.
 * @param options.defaultsDir - the package's shipped skill defaults.
 * @param options.template - generated-body template.
 * @param options.sessionId - bound session.
 * @param options.log - optional logger.
 */
export async function ensureSnapshot({ snapshotDir, liveDir, defaultsDir, template, sessionId, log }) {
  if (await pathExists(snapshotDir)) return false
  const building = `${snapshotDir}.building-${process.pid}-${Date.now()}`
  await ensureDir(building)
  try {
    if (await pathExists(liveDir)) {
      await copyTree(liveDir, building)
    } else {
      await cp(join(defaultsDir, 'config.json'), join(building, 'config.json'))
      await copyTree(join(defaultsDir, 'planner'), join(building, 'planner'))
    }
    await writeFile(join(building, 'SKILL.md'), renderSkill(template, sessionId))
    await ensureDir(dirname(snapshotDir))
    try {
      await rename(building, snapshotDir)
    } catch (error) {
      // A concurrent creator won: keep its snapshot and drop this build.
      if (!(await pathExists(snapshotDir))) throw error
      log?.warn(`perception: discarded a duplicate snapshot build: ${String(error)}`)
    }
    return true
  } finally {
    await rm(building, { recursive: true, force: true })
  }
}

/**
 * Make the project's folder an exact copy of the snapshot, then write the
 * generated instruction for the bound session.
 */
export async function deploySnapshot({ snapshotDir, liveDir, template, sessionId }) {
  await mirrorTree(snapshotDir, liveDir)
  await writeGeneratedSkill(liveDir, template, sessionId)
}

/** Copy the live folder over the snapshot, which becomes the next baseline. */
export async function archiveTree({ liveDir, snapshotDir }) {
  await mirrorTree(liveDir, snapshotDir)
}
