import { describe, expect, it, vi } from 'vitest'
import {
  API_BASE,
  ApiError,
  BAD_ANSWER_ERROR,
  NETWORK_ERROR,
  buildListUrl,
  createVendor,
  deleteVendor,
  documentUrl,
  exportUrl,
  getVendor,
  listAuditLog,
  listVendors,
  updateVendor,
} from './api'
import { auditEntry, jsonResponse, listPage, mockFetch, vendor } from './test/fetchMock'

describe('buildListUrl', () => {
  it('uses the default backend address when VITE_API_URL is not set', () => {
    expect(API_BASE).toBe('http://localhost:8000')
  })

  it('has no query string when nothing is given', () => {
    expect(buildListUrl()).toBe('http://localhost:8000/vendors')
  })

  it('leaves out empty, null and undefined params', () => {
    const url = buildListUrl({ page: '', search: '', category: null, status: undefined })
    expect(url).toBe('http://localhost:8000/vendors')
  })

  it('leaves out a search that is only spaces, and trims the rest', () => {
    expect(buildListUrl({ search: '   ' })).toBe('http://localhost:8000/vendors')
    expect(buildListUrl({ search: '  acme ' })).toBe('http://localhost:8000/vendors?search=acme')
  })

  it('sends every given param, encoded', () => {
    const url = new URL(buildListUrl({ page: 2, search: 'a&b c', category: 'IT', status: 'Inactive' }))
    expect(url.pathname).toBe('/vendors')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: '2',
      search: 'a&b c',
      category: 'IT',
      status: 'Inactive',
    })
  })

  it('passes a bad page through as text, so the backend can reject it', () => {
    expect(buildListUrl({ page: 'abc' })).toBe('http://localhost:8000/vendors?page=abc')
  })

  it('keeps the params in the order page, search, category, status', () => {
    expect(buildListUrl({ status: 'Active', category: 'IT', search: 'x', page: 3 })).toBe(
      'http://localhost:8000/vendors?page=3&search=x&category=IT&status=Active',
    )
  })
})

describe('exportUrl', () => {
  it('points at /vendors/export with no query string when nothing is given', () => {
    expect(exportUrl()).toBe('http://localhost:8000/vendors/export')
    expect(exportUrl({})).toBe('http://localhost:8000/vendors/export')
  })

  it('sends the search alone', () => {
    expect(exportUrl({ search: 'acme' })).toBe('http://localhost:8000/vendors/export?search=acme')
  })

  it('sends the category alone', () => {
    expect(exportUrl({ category: 'IT' })).toBe('http://localhost:8000/vendors/export?category=IT')
  })

  it('sends the status alone', () => {
    expect(exportUrl({ status: 'Inactive' })).toBe('http://localhost:8000/vendors/export?status=Inactive')
  })

  it('sends search, category and status together', () => {
    expect(exportUrl({ search: 'acme', category: 'IT', status: 'Active' })).toBe(
      'http://localhost:8000/vendors/export?search=acme&category=IT&status=Active',
    )
  })

  it('leaves out a search that is only spaces, and trims the rest', () => {
    expect(exportUrl({ search: '   ' })).toBe('http://localhost:8000/vendors/export')
    expect(exportUrl({ search: '  acme ' })).toBe('http://localhost:8000/vendors/export?search=acme')
  })

  it('leaves out empty, null and undefined values', () => {
    expect(exportUrl({ search: '', category: null, status: undefined })).toBe('http://localhost:8000/vendors/export')
  })

  it('encodes special characters in the search', () => {
    const url = new URL(exportUrl({ search: 'a&b c=d%#?' }))
    expect(url.pathname).toBe('/vendors/export')
    expect(url.search).not.toContain(' ')
    expect(Object.fromEntries(url.searchParams)).toEqual({ search: 'a&b c=d%#?' })
  })

  it('never sends a page, even when one is given', () => {
    const url = exportUrl({ page: 2, search: 'acme' })
    expect(url).toBe('http://localhost:8000/vendors/export?search=acme')
    expect(url).not.toContain('page')
  })
})

describe('listVendors', () => {
  it('returns the parsed JSON on success', async () => {
    const body = listPage([vendor({ id: 1 })])
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(body)))

    await expect(listVendors({ category: 'IT' })).resolves.toEqual(body)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/vendors?category=IT')
  })

  it('throws the field messages from a 422', async () => {
    mockFetch(() =>
      Promise.resolve(jsonResponse({ errors: { page: 'Page must be a whole number of 1 or more.' } }, 422)),
    )

    const error = await listVendors({ page: 'abc' }).catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(422)
    expect(error.fieldErrors).toEqual({ page: 'Page must be a whole number of 1 or more.' })
  })

  it('throws the friendly message when the server cannot be reached', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))

    const error = await listVendors().catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(0)
    expect(error.message).toBe(NETWORK_ERROR)
  })

  it('throws a server-problem message (with the status) on a 500', async () => {
    mockFetch(() =>
      Promise.resolve({ ok: false, status: 500, json: () => Promise.reject(new SyntaxError('not JSON')) }),
    )

    const error = await listVendors().catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(500)
    expect(error.message).toMatch(/error 500/)
    expect(error.fieldErrors).toEqual({})
  })

  it('turns a 200 whose body is not JSON into the friendly ApiError', async () => {
    mockFetch(() =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('Unexpected token <')) }),
    )

    const error = await listVendors().catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.message).toBe(BAD_ANSWER_ERROR)
    expect(error.fieldErrors).toEqual({})
  })

  it('rejects a 200 list body without an items array', async () => {
    for (const body of [{ total: 3 }, { items: 'x', page: 1, total: 0, total_pages: 0 }, null, [], 'text']) {
      mockFetch(() => Promise.resolve(jsonResponse(body)))
      const error = await listVendors().catch((e) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects a 200 list body whose page, total or total_pages is not a number', async () => {
    for (const field of ['page', 'total', 'total_pages']) {
      const body = { ...listPage([vendor()]), [field]: '3' }
      mockFetch(() => Promise.resolve(jsonResponse(body)))
      const error = await listVendors().catch((e) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects a 200 list body with an item that is not an object', async () => {
    for (const bad of [null, 'text', 3, [vendor()]]) {
      const body = { ...listPage([vendor()]), items: [vendor(), bad] }
      mockFetch(() => Promise.resolve(jsonResponse(body)))
      const error = await listVendors().catch((e) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects a page, total or total_pages that is a fraction or negative', async () => {
    for (const field of ['page', 'total', 'total_pages']) {
      for (const value of [1.5, -1]) {
        const body = { ...listPage([vendor()]), [field]: value }
        mockFetch(() => Promise.resolve(jsonResponse(body)))
        const error = await listVendors().catch((e) => e)
        expect(error).toBeInstanceOf(ApiError)
        expect(error.message).toBe(BAD_ANSWER_ERROR)
      }
    }
  })

  it('accepts a list body whose number fields are missing (only a wrong type is rejected)', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ items: [] })))
    await expect(listVendors()).resolves.toEqual({ items: [] })
  })
})

describe('createVendor', () => {
  const fields = {
    name: 'Acme Traders',
    email: 'contact@acme.co.in',
    phone: '+91 98765 43210',
    pan_number: 'abcde1234f',
    gst_number: '',
    category: 'IT',
    address: '12 MG Road',
    city: 'Pune',
    pincode: '411001',
    status: 'Active',
  }
  const pdf = (name) => new File(['%PDF-1.7'], name, { type: 'application/pdf' })

  it('POSTs FormData with every text field and only the chosen files', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(vendor({ id: 12 }), 201)))
    const panCard = pdf('pan.pdf')

    const result = await createVendor(fields, { pan_card: panCard, gst_certificate: null })

    expect(result.id).toBe(12)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('http://localhost:8000/vendors')
    expect(options.method).toBe('POST')
    const body = options.body
    expect(body).toBeInstanceOf(FormData)
    // Text goes as typed: the server sanitizes and decides.
    for (const [key, value] of Object.entries(fields)) expect(body.get(key)).toBe(value)
    expect(body.get('pan_card')).toBeInstanceOf(File)
    expect(body.get('pan_card').name).toBe('pan.pdf')
    expect(body.has('gst_certificate')).toBe(false)
    expect(body.has('cancelled_cheque')).toBe(false)
    // No Content-Type set by hand: the browser must add the multipart boundary.
    expect(options.headers?.['Content-Type']).toBeUndefined()
  })

  it('sends a missing or null text field as an empty string', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(vendor({ id: 1 }), 201)))
    await createVendor({ name: 'Acme', gst_number: null }, {})
    const body = fetchMock.mock.calls[0][1].body
    expect(body.get('gst_number')).toBe('')
    expect(body.get('city')).toBe('')
    expect(body.has('pan_card')).toBe(false)
  })

  it('throws the field messages from a 422, file fields and duplicates included', async () => {
    const errors = {
      email: 'This email is already registered.',
      pan_card: 'Only PDF, JPG or PNG files are allowed.',
    }
    mockFetch(() => Promise.resolve(jsonResponse({ errors }, 422)))
    const error = await createVendor(fields, {}).catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(422)
    expect(error.fieldErrors).toEqual(errors)
  })

  it('a 422 with nothing to highlight says the request was rejected, not "check the highlighted values"', async () => {
    const answers = [
      jsonResponse({ errors: {} }, 422),
      jsonResponse({ errors: { email: ['x'] } }, 422),
      jsonResponse({ detail: 'nope' }, 422),
      { ok: false, status: 422, json: () => Promise.reject(new SyntaxError('x')) },
    ]
    for (const answer of answers) {
      mockFetch(() => Promise.resolve(answer))
      const error = await createVendor(fields, {}).catch((e) => e)
      expect(error.status).toBe(422)
      expect(error.fieldErrors).toEqual({})
      expect(error.message).toBe('The server rejected the request. Please try again.')
    }
  })

  it('a 422 with at least one field message asks to check the highlighted values', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { email: 'Taken.' } }, 422)))
    const error = await createVendor(fields, {}).catch((e) => e)
    expect(error.message).toBe('Please check the highlighted values.')
  })

  it('keeps only text messages from a 422 (a list or object would not display)', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { email: 'Taken.', name: ['x'], city: { a: 1 } } }, 422)))
    const error = await createVendor(fields, {}).catch((e) => e)
    expect(error.fieldErrors).toEqual({ email: 'Taken.' })
  })

  it('drops empty and whitespace-only messages from a 422', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { email: '', name: '  \n ', city: 'City is required.' } }, 422)))
    const error = await createVendor(fields, {}).catch((e) => e)
    expect(error.fieldErrors).toEqual({ city: 'City is required.' })
    expect(error.message).toBe('Please check the highlighted values.')
  })

  it('network failure and 500 become friendly errors', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    expect((await createVendor(fields, {}).catch((e) => e)).message).toBe(NETWORK_ERROR)
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'boom' }, 500)))
    const error = await createVendor(fields, {}).catch((e) => e)
    expect(error.status).toBe(500)
    expect(error.message).toMatch(/error 500/)
  })

  it('accepts the largest safe whole-number id', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ id: Number.MAX_SAFE_INTEGER }, 201)))
    expect((await createVendor(fields, {})).id).toBe(Number.MAX_SAFE_INTEGER)
  })

  // 1e300 and 2**53 are "whole numbers" to Number.isInteger, but too big
  // to be counted exactly, so the URL /vendors/{id} could point elsewhere.
  it('rejects a 201 body without a positive whole-number id', async () => {
    for (const body of [null, [], 'text', {}, { id: '12' }, { id: 0 }, { id: 1.5 }, { id: -3 }, { id: 1e300 }, { id: 2 ** 53 }]) {
      mockFetch(() => Promise.resolve(jsonResponse(body, 201)))
      const error = await createVendor(fields, {}).catch((e) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })
})

describe('getVendor', () => {
  // One vendor as GET /vendors/{id} returns it: the list fields plus documents.
  const detail = (overrides = {}) =>
    vendor({ id: 5, documents: [{ id: 9, doc_type: 'PAN_CARD', uploaded_at: '2026-12-22T10:30:15' }], ...overrides })

  it('calls GET /vendors/{id} and returns the vendor', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(detail())))
    const result = await getVendor('5')
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/vendors/5')
    expect(result.id).toBe(5)
    expect(result.documents).toHaveLength(1)
  })

  it('sends any all-digit id to the server as it is (the server decides)', async () => {
    for (const id of ['0', '007', '9'.repeat(5000)]) {
      const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(detail())))
      await getVendor(id)
      expect(fetchMock.mock.calls[0][0]).toBe(`http://localhost:8000/vendors/${id}`)
    }
  })

  // "..", for example, would turn /vendors/.. into the server's root URL.
  it('an id that is not all digits is "Vendor not found." (404) without a request', async () => {
    for (const id of ['..', '.', 'abc', '-1', '1.5', '1/2', ' 1', '', '١']) {
      const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(detail())))
      const error = await getVendor(id).catch((e) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error.status).toBe(404)
      expect(error.message).toBe('Vendor not found.')
      expect(fetchMock).not.toHaveBeenCalled()
    }
  })

  it('accepts a vendor with no documents', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(detail({ documents: [] }))))
    expect((await getVendor('5')).documents).toEqual([])
  })

  it('a 404 throws ApiError with status 404 and the server message', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    const error = await getVendor('99').catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(404)
    expect(error.message).toBe('Vendor not found.')
  })

  it('rejects a body that is not a vendor object', async () => {
    for (const body of [null, [], 'text', {}]) {
      mockFetch(() => Promise.resolve(jsonResponse(body)))
      const error = await getVendor('5').catch((e) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects a vendor without a positive whole-number id', async () => {
    for (const id of [undefined, '5', 0, -1, 1.5, 2 ** 53]) {
      mockFetch(() => Promise.resolve(jsonResponse(detail({ id }))))
      expect((await getVendor('5').catch((e) => e)).message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects documents that are missing or not a list', async () => {
    for (const documents of [undefined, null, {}, 'PAN_CARD']) {
      mockFetch(() => Promise.resolve(jsonResponse(detail({ documents }))))
      expect((await getVendor('5').catch((e) => e)).message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects a document without a usable id or doc_type', async () => {
    const badDocuments = [
      null,
      [],
      { doc_type: 'PAN_CARD' },
      { id: '9', doc_type: 'PAN_CARD' },
      { id: 0, doc_type: 'PAN_CARD' },
      { id: 9 },
      { id: 9, doc_type: null },
    ]
    for (const document of badDocuments) {
      mockFetch(() => Promise.resolve(jsonResponse(detail({ documents: [document] }))))
      expect((await getVendor('5').catch((e) => e)).message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('network failure and 500 become friendly errors', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    expect((await getVendor('5').catch((e) => e)).message).toBe(NETWORK_ERROR)
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'boom' }, 500)))
    expect((await getVendor('5').catch((e) => e)).status).toBe(500)
  })
})

describe('documentUrl', () => {
  it('points at GET /documents/{id}, which the browser shows inline', () => {
    expect(documentUrl(9)).toBe('http://localhost:8000/documents/9')
  })

  it('adds ?download=1 when a download is asked for', () => {
    expect(documentUrl(9, { download: true })).toBe('http://localhost:8000/documents/9?download=1')
    expect(documentUrl(9, { download: false })).toBe('http://localhost:8000/documents/9')
  })
})

describe('updateVendor', () => {
  const fields = {
    name: 'Acme Traders',
    email: 'contact@acme.co.in',
    phone: '9876543210',
    pan_number: 'ABCDE1234F',
    gst_number: '',
    category: 'IT',
    address: '12 MG Road',
    city: 'Pune',
    pincode: '411001',
    status: 'Inactive',
  }
  const pdf = (name) => new File(['%PDF-1.7'], name, { type: 'application/pdf' })
  // PUT answers with the vendor as saved, the same shape as GET /vendors/{id}.
  const saved = (overrides = {}) => vendor({ id: 5, documents: [], ...overrides })

  it('PUTs FormData with every text field and only the chosen files', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(saved({ status: 'Inactive' }))))
    const result = await updateVendor('5', fields, { pan_card: null, gst_certificate: null, cancelled_cheque: pdf('c.pdf') })

    expect(result.status).toBe('Inactive')
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('http://localhost:8000/vendors/5')
    expect(options.method).toBe('PUT')
    const body = options.body
    expect(body).toBeInstanceOf(FormData)
    for (const [key, value] of Object.entries(fields)) expect(body.get(key)).toBe(value)
    expect(body.has('pan_card')).toBe(false)
    expect(body.has('gst_certificate')).toBe(false)
    expect(body.get('cancelled_cheque').name).toBe('c.pdf')
    expect(options.headers?.['Content-Type']).toBeUndefined()
  })

  it('with no files chosen, sends only the text fields', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(saved())))
    await updateVendor('5', fields)
    const body = fetchMock.mock.calls[0][1].body
    expect([...body.keys()]).toEqual(Object.keys(fields))
  })

  it('a cleared GST number is sent as an empty string (the backend then removes the certificate)', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(saved())))
    await updateVendor('5', { ...fields, gst_number: null }, {})
    expect(fetchMock.mock.calls[0][1].body.get('gst_number')).toBe('')
  })

  it('an id that is not all digits is "Vendor not found." (404) without a request', async () => {
    for (const id of ['..', 'abc', '-1', '1.5', '', ' 1']) {
      const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(saved())))
      const error = await updateVendor(id, fields, {}).catch((e) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error.status).toBe(404)
      expect(error.message).toBe('Vendor not found.')
      expect(fetchMock).not.toHaveBeenCalled()
    }
  })

  it('a 200 body the detail page could not show is refused', async () => {
    const bodies = [null, {}, { id: 5 }, saved({ documents: null }), saved({ documents: [{ id: 'x', doc_type: 'PAN_CARD' }] })]
    for (const body of bodies) {
      mockFetch(() => Promise.resolve(jsonResponse(body)))
      const error = await updateVendor('5', fields, {}).catch((e) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error.status).toBe(200)
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('throws the field messages from a 422, "try again" on a file included', async () => {
    const errors = { pan_card: 'Please try again in a moment.', email: 'This email is already registered.' }
    mockFetch(() => Promise.resolve(jsonResponse({ errors }, 422)))
    const error = await updateVendor('5', fields, {}).catch((e) => e)
    expect(error.status).toBe(422)
    expect(error.fieldErrors).toEqual(errors)
    expect(error.message).toBe('Please check the highlighted values.')
  })

  it('a 404 (vendor deleted meanwhile) carries the server message', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    const error = await updateVendor('5', fields, {}).catch((e) => e)
    expect(error.status).toBe(404)
    expect(error.message).toBe('Vendor not found.')
  })

  it('network failure and 500 become friendly errors', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    expect((await updateVendor('5', fields, {}).catch((e) => e)).message).toBe(NETWORK_ERROR)
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'boom' }, 500)))
    expect((await updateVendor('5', fields, {}).catch((e) => e)).status).toBe(500)
  })
})

describe('deleteVendor', () => {
  // A 204 "No Content" answer, as DELETE /vendors/{id} sends it. json is a
  // spy so the test can check it is never called: there is no body to read,
  // and a real Response would throw if asked to read one as JSON.
  function noContentResponse() {
    return { ok: true, status: 204, json: vi.fn(() => Promise.reject(new SyntaxError('Unexpected end of JSON input'))) }
  }

  it('sends DELETE to /vendors/{id}', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(noContentResponse()))
    await deleteVendor('5')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/vendors/5')
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE')
  })

  it('a 204 resolves with nothing, without reading a body', async () => {
    const response = noContentResponse()
    mockFetch(() => Promise.resolve(response))
    await expect(deleteVendor('5')).resolves.toBeUndefined()
    expect(response.json).not.toHaveBeenCalled()
  })

  it('a 404 (missing or already deleted) throws with status 404 and the server message', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    const error = await deleteVendor('5').catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(404)
    expect(error.message).toBe('Vendor not found.')
  })

  it('an id that is not all digits is a 404 with no request sent', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(noContentResponse()))
    for (const id of ['abc', '..', '5a', '', '-1', '1.5']) {
      const error = await deleteVendor(id).catch((e) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error.status).toBe(404)
      expect(error.message).toBe('Vendor not found.')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a network failure throws the friendly message', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const error = await deleteVendor('5').catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(0)
    expect(error.message).toBe(NETWORK_ERROR)
  })

  it('a 500 throws with its status and the "server had a problem" message', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'boom' }, 500)))
    const error = await deleteVendor('5').catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(500)
    expect(error.message).toBe('The server had a problem (error 500). Please try again.')
  })
})

describe('listAuditLog', () => {
  // One page of the log with these entries (20 per page, like the backend).
  function auditPage(items, options = {}) {
    return listPage(items, { pageSize: 20, ...options })
  }

  // Calls listAuditLog with this body and returns the error it throws.
  async function errorFor(body) {
    mockFetch(() => Promise.resolve(jsonResponse(body)))
    return listAuditLog().catch((e) => e)
  }

  it('asks GET /audit-log with the page and returns the parsed JSON', async () => {
    const body = auditPage([auditEntry()])
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(body)))

    await expect(listAuditLog(2)).resolves.toEqual(body)
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/audit-log?page=2')
  })

  it('leaves the page out of the URL when none is given', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(auditPage([]))))
    await listAuditLog('')
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/audit-log')
  })

  it('passes a bad page through as text and throws the 422 field message', async () => {
    const fetchMock = mockFetch(() =>
      Promise.resolve(jsonResponse({ errors: { page: 'Page must be a whole number of 1 or more.' } }, 422)),
    )

    const error = await listAuditLog('abc').catch((e) => e)
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/audit-log?page=abc')
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(422)
    expect(error.fieldErrors).toEqual({ page: 'Page must be a whole number of 1 or more.' })
  })

  it('throws the friendly message when the server cannot be reached', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const error = await listAuditLog().catch((e) => e)
    expect(error.message).toBe(NETWORK_ERROR)
  })

  it('accepts an edit entry with field and document changes, and an empty GST number', async () => {
    const changes = {
      fields: {
        phone: { old: '9876543210', new: '9123456789' },
        gst_number: { old: null, new: '27ABCDE1234F1Z5' },
      },
      documents: { PAN_CARD: 'replaced', GST_CERTIFICATE: 'added' },
    }
    const body = auditPage([auditEntry({ action: 'UPDATE', changes })])
    mockFetch(() => Promise.resolve(jsonResponse(body)))
    await expect(listAuditLog()).resolves.toEqual(body)
  })

  it('accepts changes with only fields or only documents', async () => {
    const body = auditPage([
      auditEntry({ action: 'UPDATE', changes: { fields: { city: { old: 'Pune', new: 'Mumbai' } } } }),
      auditEntry({ action: 'UPDATE', changes: { documents: { CANCELLED_CHEQUE: 'added' } } }),
    ])
    mockFetch(() => Promise.resolve(jsonResponse(body)))
    await expect(listAuditLog()).resolves.toEqual(body)
  })

  it('rejects a body that is not a list answer', async () => {
    for (const body of [null, [], { total: 1 }, { items: 'x' }]) {
      expect((await errorFor(body)).message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects an entry whose id or vendor_id is not a whole number of 1 or more', async () => {
    for (const field of ['id', 'vendor_id']) {
      for (const value of ['5', 0, 1.5, null, 1e300]) {
        const error = await errorFor(auditPage([auditEntry({ [field]: value })]))
        expect(error.message).toBe(BAD_ANSWER_ERROR)
      }
    }
  })

  it('rejects an entry whose action is not CREATE, UPDATE or DELETE', async () => {
    for (const action of ['create', 'RESTORE', '', null]) {
      const error = await errorFor(auditPage([auditEntry({ action })]))
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects an entry whose vendor_name, changed_by or changed_at is not text', async () => {
    for (const field of ['vendor_name', 'changed_by', 'changed_at']) {
      for (const value of [null, 5, { text: 'x' }]) {
        const error = await errorFor(auditPage([auditEntry({ [field]: value })]))
        expect(error.message).toBe(BAD_ANSWER_ERROR)
      }
    }
  })

  it('rejects changes that are not an object, or missing (only null means none)', async () => {
    for (const changes of ['text', 3, [], undefined]) {
      const entry = auditEntry({ action: 'UPDATE' })
      entry.changes = changes
      const error = await errorFor(auditPage([entry]))
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects fields or documents in changes that are not objects', async () => {
    for (const changes of [{ fields: [] }, { fields: null }, { documents: 'PAN_CARD' }, { documents: null }]) {
      const error = await errorFor(auditPage([auditEntry({ action: 'UPDATE', changes })]))
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects a field change whose old or new value is not text or null', async () => {
    for (const change of [null, 'x', { old: 5, new: 'a' }, { old: 'a', new: { x: 1 } }, { old: 'a' }]) {
      const changes = { fields: { city: change } }
      const error = await errorFor(auditPage([auditEntry({ action: 'UPDATE', changes })]))
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })

  it('rejects a document change that is not text', async () => {
    const changes = { documents: { PAN_CARD: { what: 'replaced' } } }
    const error = await errorFor(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    expect(error.message).toBe(BAD_ANSWER_ERROR)
  })
})
