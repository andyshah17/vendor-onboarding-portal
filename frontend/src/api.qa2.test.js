// QA round 2: the 200-body gate in listVendors (lenient numbers ruling).
import { describe, expect, it } from 'vitest'
import { ApiError, BAD_ANSWER_ERROR, listVendors } from './api'
import { jsonResponse, mockFetch, vendor } from './test/fetchMock'

const good = { items: [vendor({ id: 1 })], page: 1, page_size: 10, total: 1, total_pages: 1 }

async function expectBadAnswer(response) {
  mockFetch(() => Promise.resolve(response))
  const error = await listVendors().catch((e) => e)
  expect(error).toBeInstanceOf(ApiError)
  expect(error.message).toBe(BAD_ANSWER_ERROR)
  expect(error.status).toBe(200 <= response.status && response.status < 300 ? response.status : error.status)
}

const notJson = (status = 200) => ({
  ok: true,
  status,
  json: () => Promise.reject(new SyntaxError('Unexpected end of JSON input')),
})

describe('QA2 listVendors body gate: refused', () => {
  const refused = [
    ['items null', { ...good, items: null }],
    ['items an object', { ...good, items: { 0: vendor() } }],
    ['items a string', { ...good, items: 'abc' }],
    ['items missing', { page: 1, total: 0, total_pages: 0 }],
    ['total "3"', { ...good, total: '3' }],
    ['page "1"', { ...good, page: '1' }],
    ['total_pages "2"', { ...good, total_pages: '2' }],
    ['page null', { ...good, page: null }],
    ['total null', { ...good, total: null }],
    ['total_pages a boolean', { ...good, total_pages: true }],
    ['total an object', { ...good, total: { n: 1 } }],
    ['a JSON array body', [vendor()]],
    ['an empty JSON array body', []],
    ['a JSON null body', null],
    ['a JSON string body', 'ok'],
    ['a JSON number body', 42],
  ]
  for (const [label, body] of refused) {
    it(`${label} -> BAD_ANSWER_ERROR`, async () => {
      await expectBadAnswer(jsonResponse(body))
    })
  }

  it('an empty 200 body -> BAD_ANSWER_ERROR', async () => {
    await expectBadAnswer(notJson(200))
  })

  it('a 204 No Content -> BAD_ANSWER_ERROR, not a raw SyntaxError', async () => {
    await expectBadAnswer(notJson(204))
  })
})

describe('QA2 listVendors body gate: allowed (missing numbers are fine)', () => {
  const allowed = [
    ['items only', { items: [] }],
    ['no total', { items: [vendor()], page: 1, total_pages: 1 }],
    ['no page', { items: [vendor()], total: 1, total_pages: 1 }],
    ['no total_pages', { items: [vendor()], page: 1, total: 1 }],
    ['all numbers zero', { items: [], page: 1, total: 0, total_pages: 0 }],
    ['extra unknown fields', { ...good, next: 'x', debug: { a: 1 } }],
  ]
  for (const [label, body] of allowed) {
    it(`${label} -> resolves with the body`, async () => {
      mockFetch(() => Promise.resolve(jsonResponse(body)))
      await expect(listVendors()).resolves.toEqual(body)
    })
  }
})
