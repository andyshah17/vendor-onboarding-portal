// QA (T6b): createVendor and the new 422 "text messages only" rule.
// T6d QA added updateVendor at the bottom.
import { describe, expect, it } from 'vitest'
import { API_BASE, ApiError, BAD_ANSWER_ERROR, NETWORK_ERROR, createVendor, listVendors, updateVendor } from './api'
import { jsonResponse, mockFetch, vendor } from './test/fetchMock'

async function caught(promise) {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected a rejection')
}

describe('QA createVendor request', () => {
  it('POSTs FormData to /vendors, no hand-written Content-Type, Accept JSON', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(vendor({ id: 1 }), 201)))
    await createVendor({ name: 'Acme' }, {})
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe(`${API_BASE}/vendors`)
    expect(options.method).toBe('POST')
    expect(options.body).toBeInstanceOf(FormData)
    expect(Object.keys(options.headers).map((h) => h.toLowerCase())).not.toContain('content-type')
    expect(options.headers.Accept).toBe('application/json')
  })

  it('every text field is sent; null/undefined become "", other values as text, unknown keys dropped', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(vendor({ id: 1 }), 201)))
    await createVendor({ name: null, email: undefined, phone: 9876543210, pincode: 411001, is_deleted: 'true', id: 5 }, {})
    const body = fetchMock.mock.calls[0][1].body
    expect(body.get('name')).toBe('')
    expect(body.get('email')).toBe('')
    expect(body.get('phone')).toBe('9876543210')
    expect(body.get('pincode')).toBe('411001')
    expect(body.get('gst_number')).toBe('')
    expect(body.has('is_deleted')).toBe(false)
    expect(body.has('id')).toBe(false)
    expect(body.getAll('name')).toHaveLength(1)
  })

  it('only chosen files are sent, with their own name', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(vendor({ id: 1 }), 201)))
    const pan = new File(['%PDF-1.7'], 'pan.PDF', { type: 'application/pdf' })
    await createVendor({}, { pan_card: pan, gst_certificate: null, cancelled_cheque: undefined, other: pan })
    const body = fetchMock.mock.calls[0][1].body
    expect(body.get('pan_card').name).toBe('pan.PDF')
    expect(body.has('gst_certificate')).toBe(false)
    expect(body.has('cancelled_cheque')).toBe(false)
    expect(body.has('other')).toBe(false)
  })

  it('createVendor() with no files argument still works', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(vendor({ id: 2 }), 201)))
    await expect(createVendor({})).resolves.toMatchObject({ id: 2 })
  })
})

describe('QA createVendor answers', () => {
  it.each([
    [{ id: 1 }, true],
    [{ id: Number.MAX_SAFE_INTEGER }, true],
    [{ id: Number.MAX_SAFE_INTEGER + 1 }, false],
    [{ id: 2 ** 53 + 2 }, false],
    [{ id: 1e300 }, false],
    [{ id: Number.POSITIVE_INFINITY }, false],
    [{ id: 3, extra: 'kept' }, true],
    [{ id: '1' }, false],
    [{ id: 0 }, false],
    [{ id: -3 }, false],
    [{ id: 2.5 }, false],
    [{ id: Number.NaN }, false],
    [{ id: null }, false],
    [{}, false],
    [[{ id: 1 }], false],
    [null, false],
    ['ok', false],
  ])('201 body %j accepted: %s', async (body, ok) => {
    mockFetch(() => Promise.resolve(jsonResponse(body, 201)))
    if (ok) await expect(createVendor({})).resolves.toEqual(body)
    else {
      const error = await caught(createVendor({}))
      expect(error).toBeInstanceOf(ApiError)
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('network failure -> NETWORK_ERROR, status 0', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const error = await caught(createVendor({}))
    expect(error.message).toBe(NETWORK_ERROR)
    expect(error.status).toBe(0)
  })

  it('422 keeps non-blank string messages only, drops empty, whitespace-only, lists, objects, numbers, null', async () => {
    mockFetch(() =>
      Promise.resolve(
        jsonResponse(
          { errors: { email: 'Dup.', name: ['x'], phone: { a: 1 }, city: 3, pincode: null, address: '', status: ' \t\n\u00a0' } },
          422,
        ),
      ),
    )
    const error = await caught(createVendor({}))
    expect(error.status).toBe(422)
    expect(error.fieldErrors).toEqual({ email: 'Dup.' })
  })

  it.each([[{ errors: [] }], [{ errors: 'bad' }], [{ errors: null }], [{}], [null], [[]]])(
    '422 body %j -> no field errors',
    async (body) => {
      mockFetch(() => Promise.resolve(jsonResponse(body, 422)))
      const error = await caught(createVendor({}))
      expect(error.fieldErrors).toEqual({})
    },
  )

  it('422 errors with a "__proto__" key does not pollute anything', async () => {
    mockFetch(() => Promise.resolve({ ok: false, status: 422, json: () => Promise.resolve(JSON.parse('{"errors":{"__proto__":"x","name":"Bad."}}')) }))
    const error = await caught(createVendor({}))
    expect(error.fieldErrors.name).toBe('Bad.')
    expect({}.polluted).toBeUndefined()
    expect(Object.getPrototypeOf(error.fieldErrors)).toBe(Object.prototype)
  })
})

describe('QA list regression with the 422 text-only rule', () => {
  it('a list 422 with only non-text messages has no field errors', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { page: ['Bad page.'] } }, 422)))
    const error = await caught(listVendors({ page: 'abc' }))
    expect(error.status).toBe(422)
    expect(error.fieldErrors).toEqual({})
  })

  it('a list 422 text message is kept', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { page: 'Bad page.', category: 5 } }, 422)))
    const error = await caught(listVendors({ page: 'abc' }))
    expect(error.fieldErrors).toEqual({ page: 'Bad page.' })
  })
})

describe('QA updateVendor (T6d)', () => {
  const saved = { ...vendor({ id: 5 }), documents: [{ id: 11, doc_type: 'PAN_CARD', uploaded_at: '2026-12-20T09:00:00' }] }

  it('PUTs FormData to /vendors/{id}, no hand-written Content-Type, Accept JSON', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(saved)))
    expect(await updateVendor('5', { name: 'Acme' }, {})).toEqual(saved)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe(`${API_BASE}/vendors/5`)
    expect(options.method).toBe('PUT')
    expect(options.body).toBeInstanceOf(FormData)
    expect(Object.keys(options.headers).map((h) => h.toLowerCase())).not.toContain('content-type')
    expect(options.headers.Accept).toBe('application/json')
  })

  it('sends every text field in order and only the chosen files', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(saved)))
    const cheque = new File(['x'], 'cheque.pdf', { type: 'application/pdf' })
    await updateVendor('5', { name: 'Acme', gst_number: null }, { pan_card: null, cancelled_cheque: cheque })
    const body = fetchMock.mock.calls[0][1].body
    expect([...body.keys()]).toEqual([
      'name', 'email', 'phone', 'pan_number', 'gst_number', 'category', 'address', 'city', 'pincode', 'status',
      'cancelled_cheque',
    ])
    expect(body.get('gst_number')).toBe('')
    expect(body.get('cancelled_cheque').name).toBe('cheque.pdf')
  })

  it.each(['', '..', 'abc', ' 5', '5 ', '5/', '-5', '+5', '5.0', '１', '५', 'Infinity', undefined, null])(
    'id %j: 404 ApiError, no request',
    async (id) => {
      const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(saved)))
      const error = await caught(updateVendor(id, {}, {}))
      expect(error).toBeInstanceOf(ApiError)
      expect(error.status).toBe(404)
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['no documents', { ...saved, documents: undefined }],
    ['documents not a list', { ...saved, documents: {} }],
    ['a document with id as text', { ...saved, documents: [{ id: '11', doc_type: 'PAN_CARD' }] }],
    ['a document with no doc_type', { ...saved, documents: [{ id: 11 }] }],
    ['id 0', { ...saved, id: 0 }],
    ['id as text', { ...saved, id: '5' }],
    ['an array', [saved]],
  ])('200 with %s: bad-answer ApiError', async (_name, body) => {
    mockFetch(() => Promise.resolve(jsonResponse(body)))
    const error = await caught(updateVendor('5', {}, {}))
    expect(error.message).toBe(BAD_ANSWER_ERROR)
  })

  it('a 422 carries the field messages; a network failure gives the network message', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { pan_card: 'Please try again in a moment.' } }, 422)))
    const error = await caught(updateVendor('5', {}, {}))
    expect(error.status).toBe(422)
    expect(error.fieldErrors).toEqual({ pan_card: 'Please try again in a moment.' })

    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    expect((await caught(updateVendor('5', {}, {}))).message).toBe(NETWORK_ERROR)
  })
})
