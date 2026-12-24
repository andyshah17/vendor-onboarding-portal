// QA tests for T8a: exportUrl in api.js, and a check that moving the
// query building into a shared helper left buildListUrl unchanged.
// No fetch is made by either function, so nothing is mocked.
import { describe, expect, it } from 'vitest'
import { buildListUrl, exportUrl } from './api'

const BASE = 'http://localhost:8000'

// What the server will read back from a URL: its path and its params.
function readBack(url) {
  const parsed = new URL(url)
  return { path: parsed.pathname, params: Object.fromEntries(parsed.searchParams) }
}

describe('QA T8a exportUrl: special characters reach the server unchanged', () => {
  // Each search must come back out of the URL exactly as it went in.
  const searches = [
    ['an ampersand', 'A & B'],
    ['a plus sign', 'a+b'],
    ['a percent sign', '100%'],
    ['an underscore', 'under_score'],
    ['a backslash', 'back\\slash'],
    ['a hash', 'no #1'],
    ['a question mark', 'why?'],
    ['an equals sign', '=1+1'],
    ['an accent', 'Café'],
    ['Devanagari digits', '१२३'],
    ['quotes', 'say "hi" \'there\''],
    ['a slash', 'a/b'],
    ['an emoji', 'shop \u{1F600}'],
  ]
  it.each(searches)('keeps %s', (_label, search) => {
    expect(readBack(exportUrl({ search }))).toEqual({ path: '/vendors/export', params: { search } })
  })

  it('trims a trailing new line and tab, like the list does', () => {
    expect(exportUrl({ search: 'acme\n\t' })).toBe(`${BASE}/vendors/export?search=acme`)
  })

  it('keeps a search of exactly 100 characters whole', () => {
    const search = 'x'.repeat(100)
    expect(readBack(exportUrl({ search })).params.search).toBe(search)
  })
})

describe('QA T8a exportUrl: every filter combination', () => {
  // All 8 on/off combinations of search, category and status.
  const combos = []
  for (const search of [undefined, 'acme']) {
    for (const category of [undefined, 'Services']) {
      for (const status of [undefined, 'Inactive']) {
        combos.push({ search, category, status })
      }
    }
  }
  it.each(combos)('sends only the filters that are set: %o', (filters) => {
    const expected = {}
    for (const [key, value] of Object.entries(filters)) {
      if (value) expected[key] = value
    }
    expect(readBack(exportUrl(filters))).toEqual({ path: '/vendors/export', params: expected })
  })

  it('has the same query as buildListUrl without the page', () => {
    const filters = { search: ' Café & Co ', category: 'IT', status: 'Active' }
    const list = new URL(buildListUrl({ ...filters, page: 4 }))
    list.searchParams.delete('page')
    const exported = new URL(exportUrl(filters))
    expect(exported.search).toBe(list.search)
  })

  it('passes a category in another case through, for the server to match', () => {
    expect(exportUrl({ category: 'it', status: 'ACTIVE' })).toBe(
      `${BASE}/vendors/export?category=it&status=ACTIVE`,
    )
  })
})

describe('QA T8a buildListUrl: unchanged by the shared helper', () => {
  // Expected strings are what buildListUrl on main gave for these inputs.
  const cases = [
    [{}, `${BASE}/vendors`],
    [undefined, `${BASE}/vendors`],
    [{ page: 1 }, `${BASE}/vendors?page=1`],
    [{ page: 0 }, `${BASE}/vendors?page=0`],
    [{ page: '' }, `${BASE}/vendors`],
    [{ search: '  ' }, `${BASE}/vendors`],
    [{ search: 'a b&c' }, `${BASE}/vendors?search=a+b%26c`],
    [{ category: null, status: undefined }, `${BASE}/vendors`],
    [{ page: 'abc', search: 'x', category: 'IT', status: 'Inactive' },
      `${BASE}/vendors?page=abc&search=x&category=IT&status=Inactive`],
  ]
  it.each(cases)('buildListUrl(%o) is %s', (input, expected) => {
    expect(buildListUrl(input)).toBe(expected)
  })
})
