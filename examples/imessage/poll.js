// imessage/poll.js — watch one known 1:1 iMessage thread.
//
// The target is the user's other Apple ID. The script resolves the direct chat
// with that handle once, watches it from the last message rowid, and returns
// only incoming text messages. Outgoing replies advance the mark so the agent
// does not wake itself.
//
// Configure TARGET below (or set IMSG_TARGET). Set IMSG_CHAT_ID to skip the
// chat lookup when several chats with the target exist.

const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')
const { execFileSync, spawn } = process.getBuiltinModule('node:child_process')

const here = path.dirname(process.argv[1])
const markPath = path.join(here, 'mark.json')
const imsgBin = process.env.IMSG_BIN
  || (fs.existsSync('/opt/homebrew/bin/imsg') ? '/opt/homebrew/bin/imsg' : 'imsg')
const TARGET = process.env.IMSG_TARGET ?? 'other-account@example.com'
const WATCH_MS = 4000
const HARD_KILL_MS = 1000
const MAX_MESSAGES = 50
const MAX_TEXT = 4000
const MAX_BUFFER = 8 * 1024 * 1024

/** Normalize an iMessage handle to a comparable key. */
function handleKey(value) {
  const text = String(value ?? '').trim().toLowerCase().replace(/^mailto:/, '')
  if (text === '') return ''
  if (text.includes('@')) return `email:${text}`
  const digits = text.replace(/\D/g, '')
  return digits.length >= 7 ? `phone:${digits}` : `text:${text}`
}

const targetKey = handleKey(TARGET)
const rawChatId = process.env.IMSG_CHAT_ID
const chatId = rawChatId === undefined || rawChatId === ''
  ? null
  : Number(rawChatId)

function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

if (chatId !== null && !Number.isInteger(chatId)) {
  fail('IMSG_CHAT_ID must be the numeric chat rowid from imsg chats')
}

function imsg(args) {
  try {
    return execFileSync(imsgBin, args, {
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`imsg not found at "${imsgBin}"; install it with: brew install steipete/tap/imsg`)
    }
    const rawStderr = error?.stderr
    const stderr = typeof rawStderr === 'string'
      ? rawStderr.trim()
      : (Buffer.isBuffer(rawStderr) ? rawStderr.toString('utf8').trim() : '')
    throw new Error(`imsg ${args[0]} failed${stderr === '' ? '' : `: ${stderr}`}`)
  }
}

/** Parse the newline-delimited JSON that imsg prints. */
function imsgJson(args) {
  const values = []
  for (const line of imsg(args).split('\n')) {
    if (line.trim() === '') continue
    const parsed = JSON.parse(line)
    if (Array.isArray(parsed)) values.push(...parsed)
    else values.push(parsed)
  }
  return values
}

/** Find the most recent direct chat whose participants include the target. */
function findChat() {
  if (targetKey === '' || TARGET === 'other-account@example.com') {
    fail('Set IMSG_TARGET (or edit TARGET in poll.js) to the user\'s other Apple ID handle')
  }
  const chats = imsgJson(['chats', '--json', '--limit', '200', '--no-contacts'])
  const matches = chats.filter((chat) => {
    return chat !== null
      && typeof chat === 'object'
      && chat.is_group !== true
      && Array.isArray(chat.participants)
      && chat.participants.some(participant => handleKey(participant) === targetKey)
  })
  if (matches.length === 0) {
    fail(`No direct iMessage chat with ${TARGET}; send a message from that account first, or set IMSG_CHAT_ID`)
  }
  if (matches.length > 1) {
    const ids = matches.map(chat => chat.id).filter(Number.isInteger).join(', ')
    fail(`Multiple direct chats with ${TARGET} (${ids || 'unknown ids'}); set IMSG_CHAT_ID to the intended chat`)
  }
  const id = matches[0].id
  if (!Number.isInteger(id)) fail(`The chat with ${TARGET} has no numeric rowid`)
  return id
}

function readMark() {
  try {
    const value = JSON.parse(fs.readFileSync(markPath, 'utf8'))
    if (Number.isInteger(value.lastRowid) && value.lastRowid >= 0) return value.lastRowid
  } catch {}
  return null
}

function writeMark(lastRowid) {
  const temporary = `${markPath}.tmp-${process.pid}`
  try {
    fs.writeFileSync(temporary, `${JSON.stringify({
      lastRowid,
      updatedAt: new Date().toISOString(),
    }, null, 2)}\n`)
    fs.renameSync(temporary, markPath)
  } catch (error) {
    try { fs.unlinkSync(temporary) } catch {}
    throw error
  }
}

/** Record the current top message without returning existing history. */
function baseline(selectedChatId) {
  const latest = imsgJson([
    'history', '--chat-id', String(selectedChatId), '--limit', '1', '--json',
  ])
  let highest = 0
  for (const message of latest) {
    if (Number.isInteger(message?.id) && message.id > highest) highest = message.id
  }
  writeMark(highest)
  return highest
}

/** Run one short watch window and return its raw stdout. */
function watchSince(selectedChatId, since) {
  return new Promise((resolve, reject) => {
    const child = spawn(imsgBin, [
      'watch',
      '--chat-id', String(selectedChatId),
      '--since-rowid', String(since),
      '--json',
      '--debounce', '250ms',
    ], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let settled = false
    let stoppedByUs = false
    let killTimer = null
    let hardKillTimer = null

    const finish = (error) => {
      if (settled) return
      settled = true
      if (killTimer !== null) clearTimeout(killTimer)
      if (hardKillTimer !== null) clearTimeout(hardKillTimer)
      if (error) reject(error)
      else resolve(stdout)
    }

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 8_192) stderr += chunk
    })
    child.once('error', (error) => {
      finish(new Error(`could not start imsg watch: ${error.message}`))
    })
    child.once('close', (code, signal) => {
      if (stoppedByUs) return finish(null)
      if (code !== 0) {
        return finish(new Error(`imsg watch exited ${code ?? signal}: ${stderr.trim()}`))
      }
      finish(null)
    })
    killTimer = setTimeout(() => {
      stoppedByUs = true
      child.kill('SIGTERM')
      hardKillTimer = setTimeout(() => {
        if (!settled) child.kill('SIGKILL')
      }, HARD_KILL_MS)
      hardKillTimer.unref?.()
    }, WATCH_MS)
    killTimer.unref?.()
  })
}

/** Whether an event was sent by this Mac, across imsg's possible encodings. */
function isOutgoing(value) {
  return value === true || value === 1 || value === '1' || String(value).toLowerCase() === 'true'
}

/** Keep the body a notification can carry, not a full archive of the thread. */
function messageBody(event) {
  let text = event.text.replaceAll('\uFFFC', '').trim()
  const truncated = text.length > MAX_TEXT
  if (truncated) text = `${text.slice(0, MAX_TEXT)}...`
  const body = {
    id: event.id,
    from: typeof event.sender === 'string' && event.sender !== '' ? event.sender : TARGET,
    text,
  }
  if (typeof event.created_at === 'string' && event.created_at !== '') body.at = event.created_at
  if (truncated) body.truncated = true
  return body
}

function writeOutput(text) {
  return new Promise((resolve, reject) => {
    process.stdout.write(text, (error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}

async function main() {
  const lastRowid = readMark()
  const selectedChatId = chatId ?? findChat()

  if (lastRowid === null) {
    baseline(selectedChatId)
    await writeOutput('[]')
    return
  }

  const raw = await watchSince(selectedChatId, lastRowid)
  const events = new Map()
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (!Number.isInteger(event?.id) || event.id <= lastRowid) continue
    events.set(event.id, event)
  }

  let highest = lastRowid
  for (const id of events.keys()) {
    if (id > highest) highest = id
  }
  const fresh = [...events.values()]
    .filter(event => !isOutgoing(event.is_from_me))
    .filter(event => typeof event.text === 'string' && event.text.trim() !== '')
    .sort((left, right) => left.id - right.id)
    .slice(-MAX_MESSAGES)
    .map(messageBody)

  await writeOutput(JSON.stringify(fresh))
  // Mark only after stdout has flushed. If the engine kills this process first,
  // the next sample repeats the messages instead of losing them.
  if (highest > lastRowid) writeMark(highest)
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error))
})
