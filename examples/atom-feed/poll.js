// atom-feed/poll.js — return new entries from an Atom feed.
//
// The source ships pointed at Simon Willison's long-form entries. Change
// FEED_URL (or set it in the environment) to follow another Atom feed; a tag
// feed is a good way to follow a topic. The first sample baselines the feed,
// and later samples return only entries whose Atom id is new.
//
// The feed is checked at most once every ten minutes, independent of the
// engine's tick, and If-Modified-Since is sent when the previous response had a
// Last-Modified header. A 304 returns nothing and does not rewrite the entry
// list.

const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')

const here = path.dirname(path.resolve(process.argv[1]))
const markPath = path.join(here, 'mark.json')

const FEED_URL = process.env.FEED_URL
  ?? 'https://simonwillison.net/atom/entries/'
const MIN_INTERVAL_MS = envInteger('ATOM_FEED_MIN_INTERVAL_MS', 10 * 60 * 1000)
const FETCH_TIMEOUT_MS = 15_000
const MAX_FEED_BYTES = 5 * 1024 * 1024
const MAX_NEW = 10
const MAX_SEEN = 100
const USER_AGENT = 'perception-atom-feed/1.0 (+https://github.com/renraeldab/dsh-perception)'
const NAMED_ENTITIES = new Map([
  ['amp', '&'],
  ['apos', "'"],
  ['gt', '>'],
  ['hellip', '...'],
  ['lt', '<'],
  ['mdash', '—'],
  ['nbsp', ' '],
  ['ndash', '–'],
  ['quot', '"'],
])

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
  if (!Array.isArray(mark.seen) || mark.seen.some(id => typeof id !== 'string')) {
    throw new Error('mark.json has no valid seen list; remove it to re-baseline')
  }
  if (mark.checkedAt !== undefined && typeof mark.checkedAt !== 'string') {
    throw new Error('mark.json has an invalid checkedAt; remove it to re-baseline')
  }
  if (mark.lastModified !== undefined && typeof mark.lastModified !== 'string') {
    throw new Error('mark.json has an invalid lastModified; remove it to re-baseline')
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

/** Decode the basic XML entities a feed title may contain. */
function decodeEntities(value) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => fromCodePoint(hex, 16))
    .replace(/&#([0-9]+);/g, (_, decimal) => fromCodePoint(decimal, 10))
    .replace(/&([a-z][a-z0-9]+);/gi, (match, name) => {
      return NAMED_ENTITIES.get(name.toLowerCase()) ?? match
    })
}

/** Convert a numeric character reference without throwing on bad input. */
function fromCodePoint(value, radix) {
  const number = Number.parseInt(value, radix)
  return Number.isInteger(number) && number >= 0 && number <= 0x10ffff
    ? String.fromCodePoint(number)
    : ''
}

/** Turn an Atom text construct into one line of plain text. */
function plainText(value) {
  if (value === null) return ''
  const withoutCdata = value.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1')
  const decoded = decodeEntities(withoutCdata)
  const withoutTags = decoded.replace(/<[^>]*>/g, ' ')
  return decodeEntities(withoutTags).replace(/\s+/g, ' ').trim()
}

/** Return the raw content of the first matching element. */
function elementContent(xml, name) {
  const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(xml)
  return match === null ? null : match[1]
}

/** Return the plain text of the first matching element. */
function textElement(xml, name) {
  return plainText(elementContent(xml, name))
}

/** Parse the attributes of one tag into a lower-cased map. */
function parseAttributes(tag) {
  const attributes = {}
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  for (const match of tag.matchAll(pattern)) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? ''
  }
  return attributes
}

/** Resolve a link and keep only HTTP(S) targets. */
function resolveHttpUrl(value, base) {
  try {
    const url = new URL(value, base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

/** Prefer the entry's alternate link, falling back to any HTTP(S) link. */
function entryLink(entry, baseUrl) {
  let fallback = null
  for (const match of entry.matchAll(/<link\b[^>]*>/gi)) {
    const attributes = parseAttributes(match[0])
    if (typeof attributes.href !== 'string' || attributes.href === '') continue
    const href = resolveHttpUrl(decodeEntities(attributes.href), baseUrl)
    if (href === null) continue
    const rel = (attributes.rel ?? 'alternate').toLowerCase()
    if (rel === 'alternate') return href
    fallback ??= href
  }
  return fallback
}

/** Normalize an Atom date to ISO 8601 when it parses. */
function normalizeDate(value) {
  if (value === '') return ''
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value
}

/** Parse the entries an Atom document carries. */
function parseFeed(xml, baseUrl) {
  if (!/<feed\b/i.test(xml)) throw new Error('response is not an Atom feed')

  const blocks = [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)]
  const entries = []
  for (const [index, block] of blocks.entries()) {
    const entry = block[1]
    const url = entryLink(entry, baseUrl)
    const id = textElement(entry, 'id') || url || ''
    if (id === '') continue
    const title = textElement(entry, 'title') || url || id
    const published = normalizeDate(
      textElement(entry, 'published') || textElement(entry, 'updated'),
    )
    entries.push({ id, title, url, published, index })
  }
  if (blocks.length > 0 && entries.length === 0) {
    throw new Error('the feed has entries but none has an id or link')
  }
  return entries
}

/** Keep the body a notification can carry, not a copy of the post. */
function observationBody(entry) {
  const body = { title: entry.title }
  if (entry.url !== null) body.url = entry.url
  if (entry.published !== '') body.published = entry.published
  return body
}

/** Return the unique ids of the entries, in feed order. */
function entryIds(entries) {
  return [...new Set(entries.map(entry => entry.id))]
}

/** Sort oldest first; feed order breaks ties. */
function compareEntries(left, right) {
  const leftTime = Date.parse(left.published)
  const rightTime = Date.parse(right.published)
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
    return leftTime - rightTime
  }
  return left.index - right.index
}

/** Fail loudly; the engine reports the failed sample as a system event. */
function fail(message) {
  process.stderr.write(`atom-feed: ${message}\n`)
  process.exit(1)
}

/** Keep a fetch failure short while preserving its cause, such as ECONNRESET. */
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

async function main() {
  const mark = readMark()

  if (mark !== null) {
    const checkedAt = Date.parse(mark.checkedAt ?? '')
    const elapsed = Date.now() - checkedAt
    if (Number.isFinite(checkedAt) && elapsed >= 0 && elapsed < MIN_INTERVAL_MS) {
      await writeOutput([])
      return
    }
  }

  const headers = {
    accept: 'application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1',
    'user-agent': USER_AGENT,
  }
  if (mark?.lastModified !== undefined) headers['if-modified-since'] = mark.lastModified

  const response = await fetch(FEED_URL, {
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  const checkedAt = new Date().toISOString()

  if (response.status === 304) {
    if (mark === null) throw new Error('received 304 without a previous sample')
    await writeOutput([])
    writeMark({ ...mark, checkedAt })
    return
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`.trim())
  }

  const body = await response.text()
  if (body.length > MAX_FEED_BYTES) {
    throw new Error(`feed is larger than ${MAX_FEED_BYTES} bytes`)
  }

  const entries = parseFeed(body, response.url || FEED_URL)
  const lastModified = response.headers.get('last-modified')

  if (mark === null) {
    await writeOutput([])
    writeMark({
      seen: entryIds(entries),
      checkedAt,
      ...(lastModified === null ? {} : { lastModified }),
    })
    return
  }

  const seen = new Set(mark.seen)
  const fresh = entries
    .filter(entry => !seen.has(entry.id))
    .sort(compareEntries)
    .slice(-MAX_NEW)
  const currentIds = entryIds(entries)
  const mergedSeen = [...new Set([...currentIds, ...mark.seen])]
  if (mergedSeen.length > MAX_SEEN) mergedSeen.length = MAX_SEEN

  await writeOutput(fresh.map(observationBody))
  writeMark({
    seen: mergedSeen,
    checkedAt,
    ...(lastModified === null ? {} : { lastModified }),
  })
}

main().catch((error) => {
  fail(describeError(error))
})
