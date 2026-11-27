/**
 * Planner: the agent's own schedule, returned as observations.
 *
 * Perception runs this file as its own process with the planner directory as
 * the working directory. It prints one JSON array of due plans and writes the
 * fired marks. It deliberately uses no `require` or `import`, so the script
 * behaves the same whether the nearest package.json declares CommonJS or a
 * module: `process.getBuiltinModule` works in both.
 */
const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')

const here = path.dirname(process.argv[1])
const plansPath = path.join(here, 'plans.json')
const firedPath = path.join(here, 'fired.json')
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/

function fail(message) {
  process.stderr.write(`planner: ${message}\n`)
  process.exitCode = 1
}

function readJson(file, description) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    throw new Error(`${description} is unreadable: ${error.message}`)
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`${description} is not valid JSON: ${error.message}`)
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function main() {
  const document = readJson(plansPath, 'plans.json')
  if (!isObject(document) || !Array.isArray(document.plans)) {
    throw new Error('plans.json must be an object with a plans array')
  }
  const ids = new Set()
  const plans = document.plans.map((plan, index) => {
    const at = `/plans/${index}`
    if (!isObject(plan)) throw new Error(`${at} must be an object`)
    if (typeof plan.id !== 'string' || plan.id.trim() === '') {
      throw new Error(`${at}/id must be a non-empty string`)
    }
    if (ids.has(plan.id)) throw new Error(`${at}/id "${plan.id}" is duplicated`)
    ids.add(plan.id)
    if (typeof plan.at !== 'string' || !ISO_WITH_OFFSET.test(plan.at)) {
      throw new Error(`${at}/at must be an ISO 8601 time with an explicit offset`)
    }
    const when = Date.parse(plan.at)
    if (Number.isNaN(when)) throw new Error(`${at}/at is not a valid time`)
    if (plan.note !== undefined && typeof plan.note !== 'string') {
      throw new Error(`${at}/note must be a string`)
    }
    return { plan, when }
  })

  let fired = {}
  if (fs.existsSync(firedPath)) {
    const stored = readJson(firedPath, 'fired.json')
    if (!isObject(stored)) throw new Error('fired.json must be an object keyed by plan id')
    fired = stored
  }

  const now = Date.now()
  const due = []
  let changed = false
  for (const { plan, when } of plans) {
    if (when <= now && fired[plan.id] !== plan.at) {
      fired[plan.id] = plan.at
      due.push(plan)
      changed = true
    }
  }
  // Keep the marks as small as the plan list: a mark whose plan is gone is dropped.
  for (const id of Object.keys(fired)) {
    if (!ids.has(id)) {
      delete fired[id]
      changed = true
    }
  }
  if (changed) {
    try {
      fs.writeFileSync(firedPath, `${JSON.stringify(fired, null, 2)}\n`)
    } catch (error) {
      throw new Error(`fired.json is not writable: ${error.message}`)
    }
  }
  process.stdout.write(JSON.stringify(due))
}

try {
  main()
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}
