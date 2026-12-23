// QA tests for T6f: deleteVendor in api.js, and a check that the new
// sendRequest helper left every other call's errors unchanged.
// The backend is faked with fetchMock; no server needed.
import { describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  BAD_ANSWER_ERROR,
  FIELD_ERRORS_MESSAGE,
  NETWORK_ERROR,
  REJECTED_ERROR,
  createVendor,
  deleteVendor,
  getVendor,
  listVendors,
  updateVendor,
} from './api'
import { jsonResponse, mockFetch, vendor } from './test/fetchMock'

// A 204 "No Content" whose json() would throw, like a real empty body.
// json is a spy, so a test can check it was never called.
function noContent() {
  return { ok: true, status: 204, json: vi.fn(() => Promise.reject(new SyntaxError('Unexpected end of JSON input'))) }
}

// A non-2xx answer whose body is not JSON (a proxy's HTML page).
function htmlError(status) {
  return { ok: false, status, json: () => Promise.reject(new SyntaxError('Unexpected token <')) }
}

// Run a call that should fail, and give back the error it threw.
const errorOf = (promise) => promise.then(() => null, (error) => error)

describe('QA deleteVendor: the request', () => {
  it('sends DELETE to exactly /vendors/{id}, with Accept: application/json and no body', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(noContent()))
    await deleteVendor('42')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('http://localhost:8000/vendors/42')
    expect(options.method).toBe('DELETE')
    expect(options.headers).toEqual({ Accept: 'application/json' })
    expect(options.body).toBeUndefined()
  })

  it('keeps leading zeros as typed: /vendors/007 sends /vendors/007 (the server decides)', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(noContent()))
    await deleteVendor('007')
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/vendors/007')
  })
})

describe('QA deleteVendor: answers that count as success', () => {
  it('a 204 resolves with undefined and never reads the body', async () => {
    const response = noContent()
    mockFetch(() => Promise.resolve(response))
    await expect(deleteVendor('5')).resolves.toBeUndefined()
    expect(response.json).not.toHaveBeenCalled()
  })

  it('a 200 with a JSON body also resolves with undefined', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ deleted: true })))
    await expect(deleteVendor('5')).resolves.toBeUndefined()
  })

  it('a 200 whose body is not JSON also resolves (nothing is read)', async () => {
    mockFetch(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('x')) }))
    await expect(deleteVendor('5')).resolves.toBeUndefined()
  })
})

describe('QA deleteVendor: failures', () => {
  it('a 404 with the server message keeps that message and status 404', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    const error = await errorOf(deleteVendor('5'))
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(404)
    expect(error.message).toBe('Vendor not found.')
  })

  it('a 404 with an HTML body is still a 404, with "Not found."', async () => {
    mockFetch(() => Promise.resolve(htmlError(404)))
    const error = await errorOf(deleteVendor('5'))
    expect(error.status).toBe(404)
    expect(error.message).toBe('Not found.')
  })

  it('a 500 is the "server had a problem" message with status 500', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'boom' }, 500)))
    const error = await errorOf(deleteVendor('5'))
    expect(error.status).toBe(500)
    expect(error.message).toBe('The server had a problem (error 500). Please try again.')
  })

  it('a 422 with field messages carries them (not expected from DELETE, but handled)', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { id: 'Bad id.' } }, 422)))
    const error = await errorOf(deleteVendor('5'))
    expect(error.status).toBe(422)
    expect(error.message).toBe(FIELD_ERRORS_MESSAGE)
    expect(error.fieldErrors).toEqual({ id: 'Bad id.' })
  })

  it('a 422 with no usable body is the plain "rejected" message', async () => {
    mockFetch(() => Promise.resolve(htmlError(422)))
    const error = await errorOf(deleteVendor('5'))
    expect(error.message).toBe(REJECTED_ERROR)
    expect(error.fieldErrors).toEqual({})
  })

  it('a network failure is the friendly message with status 0', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const error = await errorOf(deleteVendor('5'))
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(0)
    expect(error.message).toBe(NETWORK_ERROR)
  })
})

describe('QA deleteVendor: ids that are not all digits send nothing', () => {
  // '\u0966\u096b' is Devanagari "05", '\u0665' an Arabic-Indic 5 and
  // '\uff15' a full-width 5: digits to Unicode, but not 0-9.
  const badIds = [
    '',
    '..',
    '.',
    '5/..',
    '../5',
    '-1',
    '1.5',
    '1e3',
    ' 5',
    '5 ',
    '5\n',
    '%35',
    '5?x=1',
    '5#x',
    '\u0966\u096b',
    '\u0665',
    '\uff15',
    'abc',
    undefined,
    null,
  ]
  for (const id of badIds) {
    it(`id ${JSON.stringify(id)} -> 404, no fetch`, async () => {
      const fetchMock = mockFetch(() => Promise.resolve(noContent()))
      const error = await errorOf(deleteVendor(id))
      expect(error).toBeInstanceOf(ApiError)
      expect(error.status).toBe(404)
      expect(fetchMock).not.toHaveBeenCalled()
    })
  }
})

describe('QA sendRequest split: other calls behave as before', () => {
  // A body every call accepts: a vendor with documents.
  const detailBody = { ...vendor({ id: 3 }), documents: [] }

  it('listVendors: a 204 is still BAD_ANSWER_ERROR with status 204', async () => {
    mockFetch(() => Promise.resolve(noContent()))
    const error = await errorOf(listVendors())
    expect(error.message).toBe(BAD_ANSWER_ERROR)
    expect(error.status).toBe(204)
  })

  it('getVendor: a 204 is BAD_ANSWER_ERROR, not a silent success', async () => {
    mockFetch(() => Promise.resolve(noContent()))
    const error = await errorOf(getVendor('3'))
    expect(error.message).toBe(BAD_ANSWER_ERROR)
    expect(error.status).toBe(204)
  })

  it('createVendor: a 204 is BAD_ANSWER_ERROR', async () => {
    mockFetch(() => Promise.resolve(noContent()))
    const error = await errorOf(createVendor({ name: 'x' }))
    expect(error.message).toBe(BAD_ANSWER_ERROR)
  })

  it('updateVendor: a 204 is BAD_ANSWER_ERROR', async () => {
    mockFetch(() => Promise.resolve(noContent()))
    const error = await errorOf(updateVendor('3', { name: 'x' }))
    expect(error.message).toBe(BAD_ANSWER_ERROR)
  })

  it('getVendor sends a GET (no method) with only the Accept header', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(detailBody)))
    await getVendor('3')
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('http://localhost:8000/vendors/3')
    expect(options.method).toBeUndefined()
    expect(options.headers).toEqual({ Accept: 'application/json' })
  })

  it('createVendor and updateVendor send POST / PUT with a FormData body and no Content-Type', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(detailBody, 201)))
    await createVendor({ name: 'x' })
    await updateVendor('3', { name: 'x' })
    const [[, post], [putUrl, put]] = fetchMock.mock.calls
    expect(post.method).toBe('POST')
    expect(post.body).toBeInstanceOf(FormData)
    expect(post.headers).toEqual({ Accept: 'application/json' })
    expect(putUrl).toBe('http://localhost:8000/vendors/3')
    expect(put.method).toBe('PUT')
    expect(put.body).toBeInstanceOf(FormData)
    expect(put.headers).toEqual({ Accept: 'application/json' })
  })

  // Every call, every error answer: same message and status as before T6f.
  const calls = [
    ['listVendors', () => listVendors()],
    ['getVendor', () => getVendor('3')],
    ['createVendor', () => createVendor({ name: 'x' })],
    ['updateVendor', () => updateVendor('3', { name: 'x' })],
  ]
  for (const [name, call] of calls) {
    it(`${name}: 404, 422, 500 and network errors keep their message and status`, async () => {
      mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
      let error = await errorOf(call())
      expect([error.status, error.message]).toEqual([404, 'Vendor not found.'])

      mockFetch(() => Promise.resolve(jsonResponse({ errors: { name: 'Too short.' } }, 422)))
      error = await errorOf(call())
      expect([error.status, error.message]).toEqual([422, FIELD_ERRORS_MESSAGE])
      expect(error.fieldErrors).toEqual({ name: 'Too short.' })

      mockFetch(() => Promise.resolve(htmlError(503)))
      error = await errorOf(call())
      expect([error.status, error.message]).toEqual([503, 'The server had a problem (error 503). Please try again.'])

      mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
      error = await errorOf(call())
      expect([error.status, error.message]).toEqual([0, NETWORK_ERROR])
    })
  }
})
