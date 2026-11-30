import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const pollPath = join(root, 'examples', 'atom-feed', 'poll.js')

/** Build an Atom document whose entries are already in newest-first order. */
function atom(entries) {
  const updated = entries[0]?.published ?? '2026-11-30T00:00:00Z'
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Test feed</title>
  <id>https://example.com/</id>
  <updated>${updated}</updated>
${entries.map(entry => `  <entry>
    <title>${entry.title}</title>
    <link href="${entry.url}" rel="alternate"/>
    <published>${entry.published}</published>
    <updated>${entry.published}</updated>
    <id>${entry.id}</id>
    <summary type="html">${entry.summary ?? ''}</summary>
  </entry>`).join('\n')}
</feed>`
}

/** Serve one mutable Atom document with Last-Modified / 304 support. */
async function feedServer(initialBody) {
  const state = {
    body: initialBody,
    lastModified: new Date('2026-11-30T00:00:00Z').toUTCString(),
    status: 200,
    requests: 0,
    conditional: 0,
  }
  const server = createServer((request, response) => {
    state.requests += 1
    if (request.headers['if-modified-since'] !== undefined) state.conditional += 1
    if (state.status !== 200) {
      response.writeHead(state.status, { 'content-type': 'text/plain' })
      response.end('error')
      return
    }
    if (request.headers['if-modified-since'] === state.lastModified) {
      response.writeHead(304, { 'last-modified': state.lastModified })
      response.end()
      return
    }
    response.writeHead(200, {
      'content-type': 'application/atom+xml',
      'last-modified': state.lastModified,
    })
    response.end(state.body)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  return {
    url: `http://127.0.0.1:${address.port}/atom.xml`,
    state,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
    }),
  }
}

/** Run the copied poll script while the test process keeps serving HTTP. */
function run(source, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(source, 'poll.js')], {
      cwd: source,
      env: { ...process.env, ATOM_FEED_MIN_INTERVAL_MS: '0', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.once('error', reject)
    child.once('close', (status, signal) => resolve({ status, signal, stdout, stderr }))
  })
}

const oldEntries = [
  {
    title: 'Newer post',
    url: 'https://example.com/newer',
    id: 'https://example.com/newer',
    published: '2026-11-25T10:00:00Z',
  },
  {
    title: 'Older post',
    url: 'https://example.com/old',
    id: 'https://example.com/old',
    published: '2026-11-20T10:00:00Z',
  },
]

test('atom-feed example baselines and reports only new entries', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'perception-atom-feed-'))
  const source = join(directory, 'source')
  const fixture = await feedServer(atom(oldEntries))
  try {
    await mkdir(source, { recursive: true })
    await copyFile(pollPath, join(source, 'poll.js'))
    const env = { FEED_URL: fixture.url }

    const first = await run(source, env)
    assert.equal(first.status, 0, first.stderr)
    assert.deepEqual(JSON.parse(first.stdout), [])
    const baseline = JSON.parse(await readFile(join(source, 'mark.json'), 'utf8'))
    assert.deepEqual(baseline.seen, ['https://example.com/newer', 'https://example.com/old'])
    assert.equal(baseline.lastModified, fixture.state.lastModified)

    const fresh = {
      title: 'A new post',
      url: 'https://example.com/new',
      id: 'https://example.com/new',
      published: '2026-11-30T00:30:00Z',
    }
    fixture.state.body = atom([fresh, ...oldEntries])
    fixture.state.lastModified = new Date('2026-11-30T01:00:00Z').toUTCString()

    const second = await run(source, env)
    assert.equal(second.status, 0, second.stderr)
    assert.deepEqual(JSON.parse(second.stdout), [{
      title: 'A new post',
      url: 'https://example.com/new',
      published: '2026-11-30T00:30:00.000Z',
    }])
    assert.equal(fixture.state.requests, 2)

    const third = await run(source, env)
    assert.equal(third.status, 0, third.stderr)
    assert.deepEqual(JSON.parse(third.stdout), [])
    assert.equal(fixture.state.requests, 3)
    assert.ok(fixture.state.conditional >= 2)
  } finally {
    await fixture.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('atom-feed example throttles and fails without moving the mark', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'perception-atom-feed-'))
  const source = join(directory, 'source')
  const fixture = await feedServer(atom(oldEntries))
  try {
    await mkdir(source, { recursive: true })
    await copyFile(pollPath, join(source, 'poll.js'))
    const env = { FEED_URL: fixture.url }

    const first = await run(source, env)
    assert.equal(first.status, 0, first.stderr)
    const baseline = await readFile(join(source, 'mark.json'), 'utf8')
    const requests = fixture.state.requests

    const throttled = await run(source, { ...env, ATOM_FEED_MIN_INTERVAL_MS: '600000' })
    assert.equal(throttled.status, 0, throttled.stderr)
    assert.deepEqual(JSON.parse(throttled.stdout), [])
    assert.equal(fixture.state.requests, requests)
    assert.equal(await readFile(join(source, 'mark.json'), 'utf8'), baseline)

    fixture.state.status = 500
    const failed = await run(source, env)
    assert.equal(failed.status, 1)
    assert.match(failed.stderr, /HTTP 500/)
    assert.equal(await readFile(join(source, 'mark.json'), 'utf8'), baseline)

    fixture.state.status = 200
    fixture.state.body = '<rss version="2.0"><channel><title>Not Atom</title></channel></rss>'
    fixture.state.lastModified = new Date('2026-11-30T02:00:00Z').toUTCString()
    const wrongFormat = await run(source, env)
    assert.equal(wrongFormat.status, 1)
    assert.match(wrongFormat.stderr, /not an Atom feed/)
    assert.equal(await readFile(join(source, 'mark.json'), 'utf8'), baseline)
  } finally {
    await fixture.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('atom-feed example caps a burst and decodes titles', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'perception-atom-feed-'))
  const source = join(directory, 'source')
  const fixture = await feedServer(atom(oldEntries))
  try {
    await mkdir(source, { recursive: true })
    await copyFile(pollPath, join(source, 'poll.js'))
    const env = { FEED_URL: fixture.url }

    const first = await run(source, env)
    assert.equal(first.status, 0, first.stderr)

    const burst = Array.from({ length: 12 }, (_, index) => ({
      title: index === 0 ? 'Fish &amp; Chips' : `Burst ${index}`,
      url: `https://example.com/burst-${index}`,
      id: `https://example.com/burst-${index}`,
      published: `2026-11-30T12:${String(12 - index).padStart(2, '0')}:00Z`,
    }))
    fixture.state.body = atom(burst)
    fixture.state.lastModified = new Date('2026-11-30T13:00:00Z').toUTCString()

    const second = await run(source, env)
    assert.equal(second.status, 0, second.stderr)
    const observations = JSON.parse(second.stdout)
    assert.equal(observations.length, 10)
    assert.equal(observations.at(-1).title, 'Fish & Chips')
    assert.equal(
      observations.some(observation => observation.title === 'Burst 10' || observation.title === 'Burst 11'),
      false,
    )
    for (const observation of observations) {
      assert.deepEqual(Object.keys(observation).sort(), ['published', 'title', 'url'])
    }

    const mark = JSON.parse(await readFile(join(source, 'mark.json'), 'utf8'))
    assert.equal(mark.seen.length, 14)
    assert.ok(mark.seen.includes('https://example.com/burst-11'))
    assert.ok(mark.seen.includes('https://example.com/burst-10'))
  } finally {
    await fixture.close()
    await rm(directory, { recursive: true, force: true })
  }
})
