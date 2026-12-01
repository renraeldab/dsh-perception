import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const pollPath = join(root, 'examples', 'zhihu-question', 'poll.js')
const pagePath = join(root, 'examples', 'zhihu-question', 'page.js')
const QUESTION = 'https://www.zhihu.com/question/1234567890123456789'

/** A stand-in for ego-browser that answers with a fixture file. */
const fakeBrowser = `#!/bin/sh
printf 'check\\n' >> "$FAKE_ZHIHU_LOG"
if [ "$FAKE_ZHIHU_FAIL" = "1" ]; then
  echo "fake zhihu failure" >&2
  exit 1
fi
cat "$FAKE_ZHIHU_PAGE"
`

/** Build a source directory with the poll script, page script, and a fake browser. */
async function source() {
  const directory = await mkdtemp(join(tmpdir(), 'perception-zhihu-'))
  const sourcePath = join(directory, 'zhihu-question')
  const bin = join(directory, 'bin')
  await mkdir(sourcePath)
  await mkdir(bin)
  await copyFile(pollPath, join(sourcePath, 'poll.js'))
  await copyFile(pagePath, join(sourcePath, 'page.js'))
  const browser = join(bin, 'ego-browser')
  await writeFile(browser, fakeBrowser)
  await chmod(browser, 0o755)
  return {
    directory,
    sourcePath,
    bin,
    pageFile: join(directory, 'page.json'),
    log: join(directory, 'calls.log'),
  }
}

/** Fill the answer fixture the fake browser prints. */
async function setPage(fixture, value) {
  await writeFile(fixture.pageFile, `${JSON.stringify({ 'perception-zhihu': value })}\n`)
}

/** Run the copied poll script and let the fake browser serve the fixture. */
function run(fixture, env = {}) {
  const childEnv = {
    ...process.env,
    PATH: `${fixture.bin}:${process.env.PATH}`,
    FAKE_ZHIHU_LOG: fixture.log,
    FAKE_ZHIHU_PAGE: fixture.pageFile,
    ZHIHU_MIN_INTERVAL_MS: '0',
    ...env,
  }
  if (env.ZHIHU_QUESTION_URL === undefined) childEnv.ZHIHU_QUESTION_URL = QUESTION
  else if (env.ZHIHU_QUESTION_URL === null) delete childEnv.ZHIHU_QUESTION_URL

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(fixture.sourcePath, 'poll.js')], {
      cwd: fixture.sourcePath,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.once('error', reject)
    child.once('close', (status, signal) => resolve({ status, signal, stdout, stderr }))
  })
}

/** Count how many times the fake browser was called. */
async function calls(fixture) {
  try {
    const text = await readFile(fixture.log, 'utf8')
    return text.split('\n').filter(Boolean).length
  } catch (error) {
    if (error?.code === 'ENOENT') return 0
    throw error
  }
}

function answer(id, author, text) {
  return {
    id,
    author,
    text,
    url: `https://www.zhihu.com/question/1234567890123456789/answer/${id}`,
  }
}

test('zhihu-question example baselines and reports new answers', async () => {
  const fixture = await source()
  try {
    await setPage(fixture, {
      title: 'Which agents shipped?',
      count: 2,
      answers: [answer('2', 'Ada', 'Second'), answer('1', 'Bob', 'First')],
    })

    const first = await run(fixture)
    assert.equal(first.status, 0, first.stderr)
    assert.deepEqual(JSON.parse(first.stdout), [])
    const baseline = JSON.parse(await readFile(join(fixture.sourcePath, 'mark.json'), 'utf8'))
    assert.equal(baseline.question, QUESTION)
    assert.deepEqual(baseline.seen, ['2', '1'])
    assert.equal(baseline.count, 2)

    await setPage(fixture, {
      title: 'Which agents shipped?',
      count: 5,
      answers: [
        answer('5', 'Dee', 'Fifth'),
        answer('4', 'Cid', 'Fourth'),
        answer('3', 'Bea', 'Third'),
        answer('2', 'Ada', 'Second'),
        answer('1', 'Bob', 'First'),
      ],
    })

    const second = await run(fixture)
    assert.equal(second.status, 0, second.stderr)
    const observations = JSON.parse(second.stdout)
    assert.equal(observations.length, 3)
    assert.deepEqual(observations[0], {
      question: 'Which agents shipped?',
      author: 'Dee',
      excerpt: 'Fifth',
      url: 'https://www.zhihu.com/question/1234567890123456789/answer/5',
    })
    assert.equal(observations.at(-1).author, 'Bea')

    const quiet = await run(fixture)
    assert.equal(quiet.status, 0, quiet.stderr)
    assert.deepEqual(JSON.parse(quiet.stdout), [])

    // The newest answers are unchanged, so only the count can move the source.
    await setPage(fixture, {
      title: 'Which agents shipped?',
      count: 6,
      answers: [
        answer('5', 'Dee', 'Fifth'),
        answer('4', 'Cid', 'Fourth'),
        answer('3', 'Bea', 'Third'),
        answer('2', 'Ada', 'Second'),
        answer('1', 'Bob', 'First'),
      ],
    })
    const counted = await run(fixture)
    assert.equal(counted.status, 0, counted.stderr)
    assert.deepEqual(JSON.parse(counted.stdout), [{
      question: 'Which agents shipped?',
      url: QUESTION,
      answers: '5 → 6',
    }])
    assert.equal(await calls(fixture), 4)
  } finally {
    await rm(fixture.directory, { recursive: true, force: true })
  }
})

test('zhihu-question example throttles and waits out failures', async () => {
  const fixture = await source()
  try {
    await setPage(fixture, {
      title: 'Which agents shipped?',
      count: 1,
      answers: [answer('1', 'Ada', 'First')],
    })

    const first = await run(fixture)
    assert.equal(first.status, 0, first.stderr)
    const baseline = await readFile(join(fixture.sourcePath, 'mark.json'), 'utf8')
    const callsAfterBaseline = await calls(fixture)

    await setPage(fixture, {
      title: 'Which agents shipped?',
      count: 2,
      answers: [answer('2', 'Bob', 'Second'), answer('1', 'Ada', 'First')],
    })

    const throttled = await run(fixture, { ZHIHU_MIN_INTERVAL_MS: '7200000' })
    assert.equal(throttled.status, 0, throttled.stderr)
    assert.deepEqual(JSON.parse(throttled.stdout), [])
    assert.equal(await calls(fixture), callsAfterBaseline)
    assert.equal(await readFile(join(fixture.sourcePath, 'mark.json'), 'utf8'), baseline)

    const failed = await run(fixture, { FAKE_ZHIHU_FAIL: '1' })
    assert.equal(failed.status, 1)
    assert.match(failed.stderr, /fake zhihu failure/)
    const afterFailure = JSON.parse(await readFile(join(fixture.sourcePath, 'mark.json'), 'utf8'))
    assert.deepEqual(afterFailure.seen, ['1'])
    assert.equal(afterFailure.count, 1)
    assert.notEqual(afterFailure.checkedAt, JSON.parse(baseline).checkedAt)

    const retryThrottled = await run(fixture, { ZHIHU_MIN_INTERVAL_MS: '7200000' })
    assert.equal(retryThrottled.status, 0, retryThrottled.stderr)
    assert.deepEqual(JSON.parse(retryThrottled.stdout), [])
    assert.equal(await calls(fixture), callsAfterBaseline + 1)

    const recovered = await run(fixture)
    assert.equal(recovered.status, 0, recovered.stderr)
    const observations = JSON.parse(recovered.stdout)
    assert.equal(observations.length, 1)
    assert.equal(observations[0].author, 'Bob')
    assert.equal(await calls(fixture), callsAfterBaseline + 2)
  } finally {
    await rm(fixture.directory, { recursive: true, force: true })
  }
})

test('zhihu-question example baselines an empty question and a new question', async () => {
  const fixture = await source()
  try {
    await setPage(fixture, { title: 'No answers yet', count: 0, answers: [] })

    const first = await run(fixture)
    assert.equal(first.status, 0, first.stderr)
    assert.deepEqual(JSON.parse(first.stdout), [])
    let mark = JSON.parse(await readFile(join(fixture.sourcePath, 'mark.json'), 'utf8'))
    assert.deepEqual(mark.seen, [])
    assert.equal(mark.count, 0)

    await setPage(fixture, {
      title: 'No answers yet',
      count: 1,
      answers: [answer('9', 'Eve', 'The first answer')],
    })
    const second = await run(fixture)
    assert.equal(second.status, 0, second.stderr)
    assert.deepEqual(JSON.parse(second.stdout), [{
      question: 'No answers yet',
      author: 'Eve',
      excerpt: 'The first answer',
      url: 'https://www.zhihu.com/question/1234567890123456789/answer/9',
    }])

    const switched = await run(fixture, {
      ZHIHU_QUESTION_URL: 'https://www.zhihu.com/question/9876543210987654321',
    })
    assert.equal(switched.status, 0, switched.stderr)
    assert.deepEqual(JSON.parse(switched.stdout), [])
    mark = JSON.parse(await readFile(join(fixture.sourcePath, 'mark.json'), 'utf8'))
    assert.equal(mark.question, 'https://www.zhihu.com/question/9876543210987654321')
    assert.deepEqual(mark.seen, ['9'])
  } finally {
    await rm(fixture.directory, { recursive: true, force: true })
  }
})

test('zhihu-question example asks for a question instead of polling a placeholder', async () => {
  const fixture = await source()
  try {
    await setPage(fixture, { title: 'Unused', count: 0, answers: [] })

    const first = await run(fixture, { ZHIHU_QUESTION_URL: null })
    assert.equal(first.status, 1)
    assert.match(first.stderr, /set ZHIHU_QUESTION_URL/)
    assert.equal(await calls(fixture), 0)

    const second = await run(fixture, {
      ZHIHU_QUESTION_URL: null,
      ZHIHU_MIN_INTERVAL_MS: '7200000',
    })
    assert.equal(second.status, 0, second.stderr)
    assert.deepEqual(JSON.parse(second.stdout), [])
    assert.equal(await calls(fixture), 0)
  } finally {
    await rm(fixture.directory, { recursive: true, force: true })
  }
})
