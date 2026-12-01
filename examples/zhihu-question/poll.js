// zhihu-question/poll.js — report new answers on one Zhihu question.
//
// Set ZHIHU_QUESTION_URL to the question to follow, or edit the constant below.
// The first sample records the answers already shown, and later samples return
// only answers that appeared since.
//
// The question is read in ego browser, so the check uses the browser profile
// the user is already signed in with. The page is read at most once every two
// hours, independent of the engine's tick, and a failed read waits out the
// same interval instead of retrying on every tick.

const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')
const { spawn } = process.getBuiltinModule('node:child_process')

const here = path.dirname(path.resolve(process.argv[1]))
const markPath = path.join(here, 'mark.json')
const pagePath = path.join(here, 'page.js')

const QUESTION_URL = process.env.ZHIHU_QUESTION_URL
  ?? 'https://www.zhihu.com/question/0000000000000000000'
const MIN_INTERVAL_MS = envInteger('ZHIHU_MIN_INTERVAL_MS', 2 * 60 * 60 * 1000)
const BROWSER_TIMEOUT_MS = 50_000
const MAX_NEW = 3
const MAX_SEEN = 50

/** Read a non-negative integer from the environment, or use the fallback. */
function envInteger(name, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  return Number.isInteger(value) && value >= 0 ? value : fallback
}

/** Read the mark, or return null when this is the first sample. */
function readMark() {
  let text
  try {
    text = fs.readFileSync(markPath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }

  let mark
  try {
    mark = JSON.parse(text)
  } catch {
    throw new Error('mark.json is not valid JSON; remove it to re-baseline')
  }
  if (mark === null || typeof mark !== 'object' || Array.isArray(mark)) {
    throw new Error('mark.json is not an object; remove it to re-baseline')
  }
  if (typeof mark.question !== 'string' || mark.question === '') {
    throw new Error('mark.json has no question; remove it to re-baseline')
  }
  if (mark.seen !== null && (!Array.isArray(mark.seen) || mark.seen.some(id => typeof id !== 'string'))) {
    throw new Error('mark.json has no valid seen list; remove it to re-baseline')
  }
  if (mark.count !== null && !Number.isInteger(mark.count)) {
    throw new Error('mark.json has an invalid count; remove it to re-baseline')
  }
  if (typeof mark.checkedAt !== 'string') {
    throw new Error('mark.json has no checkedAt; remove it to re-baseline')
  }
  return mark
}

/** Write the mark atomically, so a killed sample leaves the old file intact. */
function writeMark(mark) {
  const temporary = `${markPath}.tmp-${process.pid}`
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(mark, null, 2)}\n`)
    fs.renameSync(temporary, markPath)
  } catch (error) {
    try { fs.unlinkSync(temporary) } catch {}
    throw error
  }
}

/** Write the observation bodies and resolve once stdout has accepted them. */
function writeOutput(value) {
  return new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(value), (error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}

/** Normalize the configured question URL to its canonical form. */
function parseQuestion(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('ZHIHU_QUESTION_URL is not a URL')
  }
  if (url.protocol !== 'https:') {
    throw new Error('ZHIHU_QUESTION_URL must use https')
  }
  if (url.hostname !== 'www.zhihu.com' && url.hostname !== 'zhihu.com') {
    throw new Error('ZHIHU_QUESTION_URL must be a zhihu.com question URL')
  }
  const match = /^\/question\/(\d+)(?:\/|$)/.exec(url.pathname)
  if (match === null) {
    throw new Error('ZHIHU_QUESTION_URL must contain /question/<id>')
  }
  const id = match[1]
  if (id === '0000000000000000000') {
    throw new Error('set ZHIHU_QUESTION_URL to the question you want to follow')
  }
  return { id, url: `https://www.zhihu.com/question/${id}` }
}

/** Keep a browser failure short while preserving page.js's own error. */
function describeFailure(stderr) {
  const lines = stderr.split('\n').map(part => part.trim()).filter(Boolean)
  const line = lines.filter(part => part.startsWith('zhihu-question:')).at(-1) ?? lines.at(-1)
  return line === undefined ? '' : `: ${line.replace(/^zhihu-question:\s*/, '').slice(0, 300)}`
}

/** Validate the page data page.js printed. */
function pageResult(value) {
  if (value === null || typeof value !== 'object') {
    throw new Error('page.js returned no question data')
  }
  if (typeof value.title !== 'string' || value.title === '') {
    throw new Error('the question page did not load; check ZHIHU_QUESTION_URL')
  }
  if (!Array.isArray(value.answers)) {
    throw new Error('page.js returned no answer list')
  }
  const answers = value.answers.map((answer) => {
    if (answer === null || typeof answer !== 'object') {
      throw new Error('page.js returned an invalid answer')
    }
    if (typeof answer.id !== 'string' || answer.id === '') {
      throw new Error('page.js returned an answer without an id')
    }
    return {
      id: answer.id,
      author: typeof answer.author === 'string' && answer.author !== '' ? answer.author : null,
      text: typeof answer.text === 'string' ? answer.text : '',
      url: typeof answer.url === 'string' ? answer.url : '',
    }
  })
  return {
    title: value.title,
    count: Number.isInteger(value.count) && value.count >= 0 ? value.count : null,
    answers,
  }
}

/** Read the last JSON line ego-browser printed, from either stream. */
function parseBrowserOutput(stdout, stderr) {
  const lines = `${stdout}\n${stderr}`.split('\n')
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim()
    if (!line.startsWith('{"perception-zhihu":')) continue
    let envelope
    try {
      envelope = JSON.parse(line)
    } catch {
      continue
    }
    return pageResult(envelope['perception-zhihu'])
  }
  throw new Error('ego-browser returned no question data')
}

/** Run page.js in ego browser and return what it read. */
function readQuestion(question) {
  let source
  try {
    source = fs.readFileSync(pagePath, 'utf8')
  } catch (error) {
    throw new Error(`cannot read page.js: ${error instanceof Error ? error.message : String(error)}`)
  }
  const script = `globalThis.QUESTION_ID = ${JSON.stringify(question.id)}\n${source}`

  return new Promise((resolve, reject) => {
    const child = spawn('ego-browser', ['nodejs', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    let timer

    const finish = (callback) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      callback()
    }

    timer = setTimeout(() => {
      finish(() => {
        child.kill('SIGKILL')
        reject(new Error(`ego-browser did not finish within ${BROWSER_TIMEOUT_MS / 1000}s`))
      })
    }, BROWSER_TIMEOUT_MS)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.once('error', (error) => {
      finish(() => {
        reject(error?.code === 'ENOENT'
          ? new Error('ego-browser was not found on PATH; install ego lite (https://lite.ego.app/)')
          : error)
      })
    })
    child.once('close', (code) => {
      finish(() => {
        if (code !== 0) {
          reject(new Error(`ego-browser exited with code ${code}${describeFailure(stderr)}`))
          return
        }
        try {
          resolve(parseBrowserOutput(stdout, stderr))
        } catch (error) {
          reject(error)
        }
      })
    })
  })
}

/** Compare the page with the mark and return the observations it produces. */
async function report(question, page, mark) {
  const checkedAt = new Date().toISOString()
  const first = mark === null || mark.seen === null || mark.question !== question.url

  if (first) {
    await writeOutput([])
    writeMark({
      question: question.url,
      seen: page.answers.map(answer => answer.id),
      count: page.count,
      checkedAt,
    })
    return
  }

  const seen = new Set(mark.seen)
  const fresh = page.answers
    .filter(answer => !seen.has(answer.id))
    .slice(0, MAX_NEW)
  const observations = fresh.map((answer) => {
    const body = { question: page.title }
    if (answer.author !== null) body.author = answer.author
    if (answer.text !== '') body.excerpt = answer.text
    if (answer.url !== '') body.url = answer.url
    return body
  })

  // The list renders only the newest answers. A count that moved without a new
  // id still means the question is moving, so it becomes its own observation.
  if (
    observations.length === 0
    && page.count !== null
    && mark.count !== null
    && page.count > mark.count
  ) {
    observations.push({
      question: page.title,
      url: question.url,
      answers: `${mark.count} → ${page.count}`,
    })
  }

  const merged = [...new Set([...page.answers.map(answer => answer.id), ...mark.seen])]
  if (merged.length > MAX_SEEN) merged.length = MAX_SEEN

  await writeOutput(observations)
  writeMark({
    question: question.url,
    seen: merged,
    count: page.count ?? mark.count,
    checkedAt,
  })
}

async function main() {
  const mark = readMark()

  if (mark !== null) {
    const checkedAt = Date.parse(mark.checkedAt)
    const elapsed = Date.now() - checkedAt
    if (Number.isFinite(checkedAt) && elapsed >= 0 && elapsed < MIN_INTERVAL_MS) {
      await writeOutput([])
      return
    }
  }

  let question = null
  try {
    question = parseQuestion(QUESTION_URL)
    const page = await readQuestion(question)
    await report(question, page, mark)
  } catch (error) {
    // Move the interval forward even on failure: a page that is unavailable or
    // slow should not be retried on every tick.
    const previous = question === null
      ? mark
      : mark !== null && mark.question === question.url ? mark : null
    writeMark({
      question: question?.url ?? mark?.question ?? QUESTION_URL,
      seen: previous?.seen ?? null,
      count: previous?.count ?? null,
      checkedAt: new Date().toISOString(),
    })
    throw error
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`zhihu-question: ${message}\n`)
  process.exit(1)
})
