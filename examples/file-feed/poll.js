// Return the lines appended to feed.txt since the previous sample.
const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')

const here = path.dirname(process.argv[1])
const markPath = path.join(here, 'mark.json')
const feedPath = path.join(here, 'feed.txt')

function readSeen() {
  try {
    const mark = JSON.parse(fs.readFileSync(markPath, 'utf8'))
    return Number.isInteger(mark.seen) && mark.seen >= 0 ? mark.seen : 0
  } catch {
    return 0
  }
}

try {
  const text = fs.existsSync(feedPath) ? fs.readFileSync(feedPath, 'utf8') : ''
  const lines = text.split('\n').filter(line => line.trim() !== '')
  const seen = readSeen()
  // A truncated or rotated feed starts over instead of waiting for it to grow.
  const start = lines.length < seen ? 0 : seen
  const fresh = lines.slice(start)
  if (fresh.length > 0) fs.writeFileSync(markPath, JSON.stringify({ seen: lines.length }))
  process.stdout.write(JSON.stringify(fresh.map(line => ({ line }))))
} catch (error) {
  process.stderr.write(`file-feed: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
}
