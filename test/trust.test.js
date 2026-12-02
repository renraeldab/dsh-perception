import test from 'node:test'
import assert from 'node:assert/strict'
import { trustRejection } from '../src/trust.js'

function service(result) {
  return { requestRejection: () => result }
}

test('a composition without Connection refuses the request', () => {
  const request = { headers: {} }
  assert.equal(trustRejection(undefined, request), 403)
  assert.equal(trustRejection(null, request), 403)
})

test('a request Connection admits passes through', () => {
  assert.equal(trustRejection(service(undefined), { headers: {} }), undefined)
})

test('a request Connection refuses carries its status', () => {
  assert.equal(trustRejection(service(401), { headers: {} }), 401)
  assert.equal(trustRejection(service(403), { headers: {} }), 403)
})

test('an answer this build cannot read is refused, not allowed', () => {
  assert.equal(trustRejection(service(500), { headers: {} }), 403)
  assert.equal(trustRejection(service(true), { headers: {} }), 403)
  assert.equal(trustRejection(service('ok'), { headers: {} }), 403)
})

test('a throwing check refuses and reports the error', () => {
  const seen = []
  const broken = {
    requestRejection: () => {
      throw new Error('trust store unreadable')
    },
  }
  assert.equal(trustRejection(broken, { headers: {} }, (error) => seen.push(error.message)), 403)
  assert.deepEqual(seen, ['trust store unreadable'])
})

test('the request reaches the Host check unchanged', () => {
  const request = { headers: { origin: 'http://127.0.0.1:3080' } }
  let seen
  const recorded = {
    requestRejection: (candidate) => {
      seen = candidate
      return undefined
    },
  }
  trustRejection(recorded, request)
  assert.equal(seen, request)
})
