import { describe, expect, it } from 'vitest'
import { API_BASE, ApiError, BAD_ANSWER_ERROR, NETWORK_ERROR, buildListUrl, listVendors } from './api'
import { jsonResponse, listPage, mockFetch, vendor } from './test/fetchMock'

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
