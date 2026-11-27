/**
 * The judgement an activation applies to `config.json`: illegal values are
 * reverted to the snapshot, legal edits are accepted, and every repair is
 * returned as a system-event sentence.
 */

/** Default engine interval in minutes. */
export const DEFAULT_TICK_INTERVAL = 2
/** Default source capacity in observations. */
export const DEFAULT_CAPACITY = 20
/** The only reserved source id. */
export const SYSTEM_SOURCE_ID = 'system'
const SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/

/** Whether a value is a plain JSON object (not an array or null). */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Whether a source id is legal for a declared source. */
export function isSourceId(value) {
  return typeof value === 'string'
    && value.length <= 64
    && SOURCE_ID_PATTERN.test(value)
    && value !== SYSTEM_SOURCE_ID
}

/** Format one field value the way system records spell it. */
function formatValue(value) {
  return typeof value === 'string' ? JSON.stringify(value) : String(value)
}

/** Effective value of an engine setting, including its default. */
export function effectiveSetting(config, field) {
  if (!isPlainObject(config)) return field === 'tickInterval' ? DEFAULT_TICK_INTERVAL : false
  const value = config[field]
  if (field === 'tickInterval') {
    return Number.isInteger(value) && value >= 1 && value <= 120 ? value : DEFAULT_TICK_INTERVAL
  }
  return typeof value === 'boolean' ? value : false
}

/** Effective values of one source entry. */
export function effectiveSource(entry) {
  return {
    id: typeof entry?.id === 'string' ? entry.id : '',
    title: typeof entry?.title === 'string' && entry.title !== '' ? entry.title : (typeof entry?.id === 'string' ? entry.id : ''),
    description: typeof entry?.description === 'string' ? entry.description : '',
    capacity: Number.isInteger(entry?.capacity) && entry.capacity >= 1 ? entry.capacity : DEFAULT_CAPACITY,
    enabled: typeof entry?.enabled === 'boolean' ? entry.enabled : true,
  }
}

/** Validate one recognized source field; returns an error sentence fragment. */
function fieldProblem(entry, field) {
  const value = entry[field]
  if (field === 'title' || field === 'description') {
    return typeof value === 'string' && value !== ''
      ? undefined
      : `${field} is not a non-empty string`
  }
  if (field === 'capacity') {
    if (!Number.isInteger(value)) return 'capacity is not an integer'
    return value >= 1 ? undefined : 'capacity is smaller than 1'
  }
  if (field === 'enabled') {
    return typeof value === 'boolean' ? undefined : 'enabled is not a boolean'
  }
  return undefined
}

/** Whether a list's keys can be read: every element an object with a unique legal id. */
function keysUsable(list) {
  const seen = new Set()
  for (const entry of list) {
    if (!isPlainObject(entry)) return false
    if (!isSourceId(entry.id)) return false
    if (seen.has(entry.id)) return false
    seen.add(entry.id)
  }
  return true
}

/** A deep JSON copy good enough for parsed configuration documents. */
function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

/** Revert one field to the snapshot entry's value, or remove it when the snapshot did not have it. */
function revertField(entry, snapshotEntry, field) {
  const snapshotHas = isPlainObject(snapshotEntry) && Object.hasOwn(snapshotEntry, field)
  if (snapshotHas) entry[field] = clone(snapshotEntry[field])
  else delete entry[field]
  return snapshotHas ? snapshotEntry[field] : undefined
}

/** Effective value a reverted field presents to the engine and to a record. */
function revertedValue(snapshotEntry, field, fallback) {
  if (isPlainObject(snapshotEntry) && Object.hasOwn(snapshotEntry, field)) {
    const value = snapshotEntry[field]
    if (fieldProblem({ [field]: value }, field) === undefined) return value
  }
  return fallback
}

/** Compare the effective value of one source field. */
function sourceFieldValue(entry, field) {
  if (field === 'capacity') return effectiveSource(entry).capacity
  if (field === 'enabled') return effectiveSource(entry).enabled
  return entry[field]
}

/**
 * Judge the source list against the snapshot's list.
 * @param list - the list the file declares.
 * @param snapshotList - the last accepted list.
 * @returns accepted list, records, and whether the file changed.
 */
function judgeSources(list, snapshotList) {
  const baseline = Array.isArray(snapshotList) ? snapshotList : []
  const baselineById = new Map(baseline.filter(entry => isPlainObject(entry)).map(entry => [entry.id, entry]))
  const records = []
  const accepted = []
  let changed = false

  for (const raw of list) {
    const entry = clone(raw)
    const snapshotEntry = baselineById.get(entry.id)
    const isNew = snapshotEntry === undefined

    if (isNew) {
      const problem = ['title', 'description']
        .map(field => fieldProblem(entry, field))
        .concat(
          Object.hasOwn(entry, 'capacity') ? [fieldProblem(entry, 'capacity')] : [],
          Object.hasOwn(entry, 'enabled') ? [fieldProblem(entry, 'enabled')] : [],
        )
        .find(problem => problem !== undefined)
      if (problem !== undefined) {
        records.push(`source ${entry.id} rejected: ${problem}`)
        changed = true
        continue
      }
      records.push(`source ${entry.id} added`)
      accepted.push(entry)
      changed = true
      continue
    }

    // A known entry is judged field by field; unknown fields are left alone.
    for (const field of ['title', 'description', 'capacity', 'enabled']) {
      const present = Object.hasOwn(entry, field)
      const problem = present ? fieldProblem(entry, field) : (
        field === 'title' || field === 'description' ? `${field} is not a non-empty string` : undefined
      )
      if (problem !== undefined) {
        const fallback = field === 'capacity' ? DEFAULT_CAPACITY : field === 'enabled' ? true : ''
        const restored = revertField(entry, snapshotEntry, field)
        const value = revertedValue(snapshotEntry, field, restored ?? fallback)
        records.push(`source ${entry.id}: ${field} reverted to ${formatValue(value)}`)
        changed = true
        continue
      }
      const before = sourceFieldValue(snapshotEntry, field)
      const after = sourceFieldValue(entry, field)
      if (before === after) continue
      changed = true
      if (field === 'enabled') {
        records.push(`source ${entry.id} ${after ? 'enabled' : 'disabled'}`)
      } else {
        records.push(`source ${entry.id}: ${field} set to ${formatValue(after)}`)
      }
    }
    accepted.push(entry)
  }

  for (const entry of baseline) {
    if (!isPlainObject(entry) || typeof entry.id !== 'string') continue
    if (list.some(candidate => candidate?.id === entry.id)) continue
    records.push(`source ${entry.id} removed`)
    changed = true
  }

  return { list: accepted, records, changed }
}

/**
 * Judge one parsed configuration document against the snapshot.
 *
 * The caller has already ruled out an unparseable file; this function never
 * returns a document that fails the format. Unknown top-level keys and unknown
 * entry keys survive untouched.
 * @param file - parsed document the agent wrote.
 * @param snapshot - last accepted parsed document.
 * @returns accepted document, system-event sentences, and whether the file changed.
 */
export function judgeConfig(file, snapshot) {
  const base = isPlainObject(snapshot) ? snapshot : {}
  if (!isPlainObject(file)) {
    return {
      config: clone(base),
      records: [],
      changed: true,
      restoredWholeFile: true,
    }
  }

  const config = clone(file)
  const records = []
  let changed = false

  for (const field of ['tickInterval', 'interrupt']) {
    if (!Object.hasOwn(config, field)) continue
    const value = config[field]
    const valid = field === 'tickInterval'
      ? Number.isInteger(value) && value >= 1 && value <= 120
      : typeof value === 'boolean'
    if (valid) continue
    const restored = revertField(config, base, field)
    const valueAfter = revertedValue(base, field, restored ?? (field === 'tickInterval' ? DEFAULT_TICK_INTERVAL : false))
    records.push(`${field} reverted to ${formatValue(valueAfter)}`)
    changed = true
  }

  const declared = config.sources
  if (!Array.isArray(declared) || !keysUsable(declared)) {
    config.sources = clone(Array.isArray(base.sources) ? base.sources : [])
    records.push('sources restored from the snapshot')
    changed = true
  } else {
    const judged = judgeSources(declared, base.sources)
    config.sources = judged.list
    records.push(...judged.records)
    changed ||= judged.changed
  }

  return { config, records, changed, restoredWholeFile: false }
}

/**
 * Read the accepted engine settings and source list into the runtime shape.
 * @param config - accepted parsed document.
 * @returns engine settings and declared sources, with defaults applied.
 */
export function runtimeFromConfig(config) {
  const sources = Array.isArray(config?.sources)
    ? config.sources.filter(isPlainObject).map(entry => effectiveSource(entry))
    : []
  return {
    tickInterval: effectiveSetting(config, 'tickInterval'),
    interrupt: effectiveSetting(config, 'interrupt'),
    sources,
  }
}
