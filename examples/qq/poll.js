// qq/poll.js — return new messages from a QQ official bot.
//
// The bot speaks the official Bot API through qq_bot_bridge
// (https://github.com/Komorebi-zyd/qq_bot_bridge), which holds the WebSocket
// connection and archives the events QQ pushes. Set QQ_BRIDGE_URL to the bridge
// and QQ_BRIDGE_TOKEN to its BRIDGE_API_TOKEN; the first sample records the
// highest known seq for every chat it can see, and later samples return only the
// messages past that chat's cursor.
//
// The bridge stores what it receives while it runs, so this is a stream of new
// messages, not a reader for QQ history. Each chat keeps its own cursor, and a
// chat that appears after the baseline starts from its own beginning.

const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')

const here = path.dirname(path.resolve(process.argv[1]))
const markPath = path.join(here, 'mark.json')

const BASE_URL = (process.env.QQ_BRIDGE_URL ?? 'http://127.0.0.1:8080').replace(/\/+$/, '')
const TOKEN = process.env.QQ_BRIDGE_TOKEN ?? ''
const FETCH_TIMEOUT_MS = 10_000
const MAX_SESSIONS = 20
const MAX_MESSAGES = 50
const MAX_TEXT = 2000
const MAX_ATTACHMENTS = 3

/** Key a chat the way the mark file stores it. */
function chatKey(scene, chatId) {
  return `${scene}:${chatId}`
}

/** Read the per-chat cursors, or return null when this is the first sample. */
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
  const cursors = mark.cursors
  if (cursors === null || typeof cursors !== 'object' || Array.isArray(cursors)) {
    throw new Error('mark.json has no cursors object; remove it to re-baseline')
  }
  for (const [key, value] of Object.entries(cursors)) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`mark.json cursor for ${key} is not a non-negative integer; remove it to re-baseline`)
    }
  }
  return cursors
}

/** Write the mark atomically, so a killed sample leaves the old file intact. */
function writeMark(cursors) {
  const temporary = `${markPath}.tmp-${process.pid}`
  try {
    fs.writeFileSync(temporary, `${JSON.stringify({
      cursors,
      updatedAt: new Date().toISOString(),
    }, null, 2)}\n`)
    fs.renameSync(temporary, markPath)
  } catch (error) {
    try { fs.unlinkSync(temporary) } catch {}
    throw error
  }
}

/** Write the observations and resolve once stdout has accepted them. */
function writeOutput(value) {
  return new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(value), (error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}

/** Fail loudly; the engine reports the failed sample as a system event. */
function fail(message) {
  process.stderr.write(`qq: ${message}\n`)
  process.exit(1)
}

/** Keep a fetch failure short while preserving its cause, such as ECONNREFUSED. */
function describeError(error) {
  if (!(error instanceof Error)) return String(error)
  const cause = error.cause
  if (cause instanceof Error) {
    const detail = typeof cause.code === 'string' && cause.code !== ''
      ? cause.code
      : cause.message
    return `${error.message}: ${detail}`
  }
  return error.message
}

/** Call the bridge and return the decoded JSON body. */
async function request(pathAndQuery) {
  if (TOKEN === '') throw new Error('set QQ_BRIDGE_TOKEN to the bridge BRIDGE_API_TOKEN')

  const response = await fetch(`${BASE_URL}${pathAndQuery}`, {
    headers: { accept: 'application/json', authorization: `Bearer ${TOKEN}` },
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  const body = await response.text()

  if (!response.ok) {
    const hint = response.status === 401 ? ' (check QQ_BRIDGE_TOKEN)' : ''
    const detail = body.trim().slice(0, 200)
    throw new Error(`HTTP ${response.status}${hint}${detail === '' ? '' : `: ${detail}`}`)
  }
  try {
    return JSON.parse(body)
  } catch {
    throw new Error('the bridge returned a response that is not JSON')
  }
}

/** List the chats the bridge has seen, most recently active first. */
async function listSessions() {
  const data = await request('/v1/sessions')
  if (!Array.isArray(data?.items)) {
    throw new Error('the bridge returned no session list')
  }
  return data.items
    .filter(session => {
      return typeof session?.scene === 'string' && session.scene !== ''
        && typeof session.chat_id === 'string' && session.chat_id !== ''
        && Number.isInteger(session.last_seq) && session.last_seq >= 0
    })
    .sort((left, right) => right.last_seq - left.last_seq)
    .slice(0, MAX_SESSIONS)
}

/** Keep only absolute HTTP(S) attachment links. */
function httpUrl(value) {
  if (typeof value !== 'string' || value === '') return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

/** Turn one lite message into the attachment list a notification can carry. */
function attachmentBodies(item) {
  if (!Array.isArray(item.attachments)) return []
  const bodies = []
  for (const attachment of item.attachments) {
    const url = httpUrl(attachment?.url)
    if (url === null) continue
    const body = { url }
    if (typeof attachment.kind === 'string' && attachment.kind !== '') body.kind = attachment.kind
    if (typeof attachment.filename === 'string' && attachment.filename !== '') {
      body.filename = attachment.filename
    }
    for (const field of ['size', 'width', 'height']) {
      if (Number.isInteger(attachment[field]) && attachment[field] > 0) body[field] = attachment[field]
    }
    bodies.push(body)
    if (bodies.length >= MAX_ATTACHMENTS) break
  }
  return bodies
}

/** Turn one lite message into the body, or null when there is nothing to report. */
function messageBody(item, scene, chatId) {
  if (!Number.isInteger(item?.seq)) return null

  let text = typeof item.text === 'string' ? item.text.trim() : ''
  const attachments = attachmentBodies(item)
  if (text === '' && attachments.length === 0) return null

  const truncated = text.length > MAX_TEXT
  if (truncated) text = `${text.slice(0, MAX_TEXT)}...`

  const body = { seq: item.seq, scene, chat: chatId }
  const sender = item.from
  if (sender !== null && typeof sender === 'object') {
    const from = {}
    if (typeof sender.id === 'string' && sender.id !== '') from.id = sender.id
    if (typeof sender.name === 'string' && sender.name !== '') from.name = sender.name
    if (typeof sender.role === 'string' && sender.role !== '') from.role = sender.role
    if (sender.bot === true) from.bot = true
    if (Object.keys(from).length > 0) body.from = from
  }
  if (text !== '') body.text = text
  if (typeof item.at === 'string' && item.at !== '') body.at = item.at
  if (attachments.length > 0) body.attachments = attachments
  if (truncated) body.truncated = true
  return body
}

/** Return the messages of one chat that are past its cursor. */
async function pollChat(session, after) {
  const query = new URLSearchParams({
    after: String(after),
    limit: String(MAX_MESSAGES),
    detail: 'lite',
  })
  const pathAndQuery = `/v1/sessions/${encodeURIComponent(session.scene)}`
    + `/${encodeURIComponent(session.chat_id)}/messages?${query}`
  const data = await request(pathAndQuery)
  return Array.isArray(data?.items) ? data.items : []
}

async function main() {
  const cursors = readMark()
  const sessions = await listSessions()

  if (cursors === null) {
    const baseline = {}
    for (const session of sessions) {
      baseline[chatKey(session.scene, session.chat_id)] = session.last_seq
    }
    await writeOutput([])
    writeMark(baseline)
    return
  }

  const found = []
  let changed = false

  for (const session of sessions) {
    const key = chatKey(session.scene, session.chat_id)
    const after = cursors[key] ?? 0
    let highest = after

    for (const item of await pollChat(session, after)) {
      if (Number.isInteger(item?.seq) && item.seq > highest) highest = item.seq
      const body = messageBody(item, session.scene, session.chat_id)
      if (body !== null) found.push(body)
    }
    if (highest > after) {
      cursors[key] = highest
      changed = true
    }
  }

  found.sort((left, right) => left.seq - right.seq)
  await writeOutput(found)
  // Mark only after stdout has flushed. If the engine kills this process first,
  // the next sample repeats the messages instead of losing them.
  if (changed) writeMark(cursors)
}

main().catch((error) => {
  fail(describeError(error))
})
