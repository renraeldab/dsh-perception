// zhihu-question/page.js — read one Zhihu question's newest answers.
//
// poll.js prepends `globalThis.QUESTION_ID` and runs this file with
// `ego-browser nodejs -e`. The page opens the time-sorted answer view, reads the
// question title, the answer count, and the first few answers, then prints one
// JSON line and closes its task space.
//
// Only the first screen is read: the source watches a question with a handful
// of answers, not a popular one that receives hundreds.

const QUESTION_ID = globalThis.QUESTION_ID ?? '0000000000000000000'
const PAGE_URL = `https://www.zhihu.com/question/${QUESTION_ID}/answers/updated`
const SPACE_NAME = `perception-zhihu-${QUESTION_ID}`
const MAX_ANSWERS = 10
const MAX_EXCERPT = 160

const task = await taskSpace(SPACE_NAME)

try {
  const page = (await task.pages())[0]
  if (page === undefined) throw new Error('the task space has no page')

  await page.goto(PAGE_URL, { timeout: 25_000 })
  await page.waitForSelector('.QuestionHeader-title', { timeout: 8_000 })
  // The answer list renders after the header. A question with no answers shows
  // the invitation card instead of a list header.
  await page.waitForFunction(
    (questionId) => {
      if (document.querySelector('.List-headerText') !== null) return true
      if (document.querySelector('.Answers-none') !== null) return true
      return document.querySelector(`a[href*="/question/${questionId}/answer/"]`) !== null
    },
    QUESTION_ID,
    { timeout: 8_000 },
  ).catch(() => {})

  const result = await page.evaluate(({ questionId, maxAnswers, maxExcerpt }) => {
    const clean = value => (value ?? '')
      .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
      .replace(/\s+/g, ' ')
      .trim()

    const title = clean(document.querySelector('.QuestionHeader-title')?.innerText)
    const countText = clean(document.querySelector('.List-headerText')?.innerText)
    const countMatch = /^(\d+)\s*个回答/.exec(countText)
    let count = null
    if (document.querySelector('.Answers-none') !== null) count = 0
    else if (countMatch !== null) count = Number(countMatch[1])

    const answers = []
    const seen = new Set()
    const prefix = `/question/${questionId}/answer/`
    for (const link of document.querySelectorAll(`a[href*="${prefix}"]`)) {
      if (answers.length >= maxAnswers) break
      const href = link.getAttribute('href') ?? ''
      const id = /\/answer\/(\d+)/.exec(href)?.[1]
      if (id === undefined || seen.has(id)) continue
      seen.add(id)

      const item = link.closest('.List-item') ?? link.closest('.ContentItem')
      const author = clean(item?.querySelector('.AuthorInfo-name')?.innerText)
      const body = clean(item?.querySelector('.RichText')?.innerText)
      answers.push({
        id,
        author: author === '' ? null : author,
        text: body.length > maxExcerpt ? `${body.slice(0, maxExcerpt).trimEnd()}…` : body,
        url: `https://www.zhihu.com/question/${questionId}/answer/${id}`,
      })
    }

    return { title, count, answers }
  }, { questionId: QUESTION_ID, maxAnswers: MAX_ANSWERS, maxExcerpt: MAX_EXCERPT })

  if (result.title === '') throw new Error('the question page has no title; check the question id')
  await task.finish({ keep: [] }).catch(() => {})
  console.log(JSON.stringify({ 'perception-zhihu': result }))
} catch (error) {
  await task.finish({ keep: [] }).catch(() => {})
  console.error(`zhihu-question: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
