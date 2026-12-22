// QA tests for api.js: URL building edge cases and odd server answers.
import { describe, expect, it } from 'vitest'
import { ApiError, NETWORK_ERROR, buildListUrl, listVendors } from './api'
import { jsonResponse, mockFetch } from './test/fetchMock'

const params = (url) => Object.fromEntries(new URL(url).searchParams)

describe('QA buildListUrl', () => {
  it('encodes %, _, &, #, ?, +, = and inner spaces so they survive the round trip', () => {
    const search = '50% a_b & c#d?e+f=g'
    const url = buildListUrl({ search })
    expect(params(url)).toEqual({ search })
    // None of the special characters may appear raw in the query string.
    const query = url.split('?')[1]
    expect(query).not.toMatch(/[#? ]/)
    expect(query.startsWith('search=')).toBe(true)
    expect(query.split('&')).toHaveLength(1)
  })

  it('encodes Devanagari and emoji searches', () => {
    for (const search of ['मुंबई ट्रेडर्स', '🚚 Logistics', '१२३४५६']) {
      expect(params(buildListUrl({ search }))).toEqual({ search })
    }
  })

  it('trims tabs and newlines as well as spaces; whitespace-only is left out', () => {
    expect(buildListUrl({ search: '\t\n  \n' })).toBe('http://localhost:8000/vendors')
    expect(params(buildListUrl({ search: '\nacme\n' }))).toEqual({ search: 'acme' })
  })

  it('keeps page 0 (falsy number) so the backend can reject it', () => {
    expect(params(buildListUrl({ page: 0 }))).toEqual({ page: '0' })
  })
})

describe('QA listVendors error handling', () => {
  it('422 with a non-JSON body gives an ApiError with no field errors', async () => {
    mockFetch(() => Promise.resolve({ ok: false, status: 422, json: () => Promise.reject(new SyntaxError('x')) }))
    const error = await listVendors().catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(422)
    expect(error.fieldErrors).toEqual({})
  })

  it('422 with errors: null gives no field errors', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: null }, 422)))
    const error = await listVendors().catch((e) => e)
    expect(error.fieldErrors).toEqual({})
  })

  it('503 gives the server-problem message, not the network one', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'x' }, 503)))
    const error = await listVendors().catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.message).not.toBe(NETWORK_ERROR)
    expect(error.message).toMatch(/503/)
  })

  it('a 200 whose body is not JSON becomes a friendly ApiError, not a raw SyntaxError', async () => {
    mockFetch(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.reject(new SyntaxError('Unexpected token < in JSON at position 0')),
      }),
    )
    const error = await listVendors().catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
  })

  it('sends Accept: application/json', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ items: [] })))
    await listVendors()
    expect(fetchMock.mock.calls[0][1].headers.Accept).toBe('application/json')
  })
})
