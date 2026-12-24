// QA (T8b): listAuditLog's shape check, attacked with answers a broken or
// changed server could send. Every bad answer must become the friendly
// BAD_ANSWER_ERROR, never a crash or a raw JavaScript message.
import { describe, expect, it } from 'vitest'
import { ApiError, BAD_ANSWER_ERROR, NETWORK_ERROR, listAuditLog } from './api'
import { auditEntry, jsonResponse, listPage, mockFetch } from './test/fetchMock'

function auditPage(items, options = {}) {
  return listPage(items, { pageSize: 20, ...options })
}

// Calls listAuditLog with this body; returns what it resolved or threw.
async function resultFor(body, status = 200) {
  mockFetch(() => Promise.resolve(jsonResponse(body, status)))
  return listAuditLog().catch((e) => e)
}

async function expectBadAnswer(body) {
  const error = await resultFor(body)
  expect(error).toBeInstanceOf(ApiError)
  expect(error.message).toBe(BAD_ANSWER_ERROR)
}

const update = (changes) => auditEntry({ action: 'UPDATE', changes })

describe('QA listAuditLog: bad rows in items', () => {
  it.each([
    ['null', null],
    ['a list', []],
    ['text', 'CREATE'],
    ['a number', 7],
  ])('refuses an item that is %s', async (_, item) => {
    await expectBadAnswer(auditPage([auditEntry(), item]))
  })
})

describe('QA listAuditLog: bad top-level values of an entry', () => {
  it.each([
    ['id as text', { id: '1' }],
    ['id past the safe integer range', { id: 2 ** 53 }],
    ['id null', { id: null }],
    ['vendor_id 0', { vendor_id: 0 }],
    ['vendor_id 1.5', { vendor_id: 1.5 }],
    ['action in lower case', { action: 'create' }],
    ['action null', { action: null }],
    ['vendor_name null', { vendor_name: null }],
    ['changed_by a number', { changed_by: 1 }],
    ['changed_at a list', { changed_at: ['2026-12-24'] }],
  ])('refuses %s', async (_, overrides) => {
    await expectBadAnswer(auditPage([auditEntry(overrides)]))
  })

  it('refuses an entry with the changes key left out', async () => {
    const entry = auditEntry()
    delete entry.changes
    await expectBadAnswer(auditPage([entry]))
  })
})

describe('QA listAuditLog: bad nested values in changes', () => {
  it.each([
    ['changes as a list', []],
    ['changes as text', '{"fields": {}}'],
    ['fields as a list', { fields: [] }],
    ['fields as null', { fields: null }],
    ['a field change that is null', { fields: { city: null } }],
    ['a field change that is a list', { fields: { city: ['Pune', 'Mumbai'] } }],
    ['a field change without new', { fields: { city: { old: 'Pune' } } }],
    ['a field change without old', { fields: { city: { new: 'Mumbai' } } }],
    ['a number as old', { fields: { pincode: { old: 411001, new: '400001' } } }],
    ['a boolean as new', { fields: { status: { old: 'Active', new: false } } }],
    ['an object as new', { fields: { city: { old: 'Pune', new: { text: 'x' } } } }],
    ['documents as a list', { documents: ['PAN_CARD'] }],
    ['documents as null', { documents: null }],
    ['a document change that is null', { documents: { PAN_CARD: null } }],
    ['a document change that is an object', { documents: { PAN_CARD: { what: 'added' } } }],
  ])('refuses %s', async (_, changes) => {
    await expectBadAnswer(auditPage([update(changes)]))
  })

  it('a bad entry anywhere on the page refuses the whole page', async () => {
    const good = update({ fields: { city: { old: 'Pune', new: 'Mumbai' } } })
    await expectBadAnswer(auditPage([good, good, update({ documents: { PAN_CARD: 1 } })]))
  })
})

describe('QA listAuditLog: answers that are fine', () => {
  it('accepts empty changes, extra keys and unknown fields or document types', async () => {
    const body = auditPage([
      update({}),
      update({ fields: {}, documents: {} }),
      update({ fields: { website: { old: null, new: '' } }, documents: { LICENCE: 'added' }, note: 1 }),
      auditEntry({ extra_key: 'kept' }),
    ])
    await expect(resultFor(body)).resolves.toEqual(body)
  })

  it('accepts a body without page_size, total or total_pages', async () => {
    const body = { items: [auditEntry()] }
    await expect(resultFor(body)).resolves.toEqual(body)
  })
})

describe('QA listAuditLog: list numbers and errors', () => {
  it.each([
    ['total as text', { total: '3' }],
    ['total_pages negative', { total_pages: -1 }],
    ['page 1.5', { page: 1.5 }],
  ])('refuses %s', async (_, overrides) => {
    await expectBadAnswer({ ...auditPage([auditEntry()]), ...overrides })
  })

  it('encodes a hand-typed page so it cannot add other query values', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(auditPage([]))))
    await listAuditLog('1&page=2#x')
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/audit-log?page=1%26page%3D2%23x')
  })

  it('a 500 gives the friendly server message with its status', async () => {
    const error = await resultFor({ detail: 'boom' }, 500)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(500)
    expect(error.message).toBe('The server had a problem (error 500). Please try again.')
  })

  it('a body that is not JSON at all gives the friendly message', async () => {
    mockFetch(() =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('Unexpected token <')) }),
    )
    const error = await listAuditLog().catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.message).toBe(BAD_ANSWER_ERROR)
  })

  it('a network failure gives the network message', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const error = await listAuditLog().catch((e) => e)
    expect(error.message).toBe(NETWORK_ERROR)
    expect(error.status).toBe(0)
  })
})
