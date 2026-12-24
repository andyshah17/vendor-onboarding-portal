// QA tests for T8a on the list page: the "Export CSV" link.
// It must always point at the export for the list on screen (the URL's
// search and filters, never the page), and be hidden whenever there is
// nothing to export. The backend is faked with fetchMock; no server needed.
// Every test fails if React logs an error or warning (console.error).
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'

const BASE = 'http://localhost:8000'

const exportLink = () => screen.queryByRole('link', { name: 'Export the vendors shown to CSV' })

// The export link's address as the server will read it.
function linkTarget() {
  const url = new URL(exportLink().getAttribute('href'))
  return { path: url.pathname, params: Object.fromEntries(url.searchParams) }
}

// A Back button for the MemoryRouter history.
function BackButton() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => navigate(-1)}>
      test-back
    </button>
  )
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AppRoutes />
      <BackButton />
    </MemoryRouter>,
  )
}

// The list always answers with one vendor, "Shown".
function oneVendorList(extra = {}) {
  return mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor({ name: 'Shown' })], extra))))
}

// A promise the test resolves by hand.
function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

let consoleError
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error')
})
afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled()
})

describe('QA T8a list: the export link matches the URL', () => {
  // [label, list URL, params the export link must carry]
  const cases = [
    ['no filters', '/vendors', {}],
    ['search only', '/vendors?search=acme', { search: 'acme' }],
    ['category only', '/vendors?category=Logistics', { category: 'Logistics' }],
    ['status only', '/vendors?status=Inactive', { status: 'Inactive' }],
    ['search and category', '/vendors?search=a&category=IT', { search: 'a', category: 'IT' }],
    ['search and status', '/vendors?search=a&status=Active', { search: 'a', status: 'Active' }],
    ['category and status', '/vendors?category=IT&status=Active', { category: 'IT', status: 'Active' }],
    ['an encoded ampersand', '/vendors?search=A%20%26%20B', { search: 'A & B' }],
    ['a plus meaning a space', '/vendors?search=a+b', { search: 'a b' }],
    ['an encoded plus', '/vendors?search=a%2Bb', { search: 'a+b' }],
    ['an encoded percent', '/vendors?search=100%25', { search: '100%' }],
    ['an accent', '/vendors?search=caf%C3%A9', { search: 'café' }],
    ['an encoded hash', '/vendors?search=no%20%231', { search: 'no #1' }],
    ['a lower-case category', '/vendors?category=it', { category: 'it' }],
    ['spaces around the search', '/vendors?search=%20%20acme%20', { search: 'acme' }],
    ['a page and an unknown param', '/vendors?page=3&sort=name&search=x', { search: 'x' }],
    ['a repeated category (first one, like the list)', '/vendors?category=IT&category=Logistics', { category: 'IT' }],
  ]
  it.each(cases)('%s', async (_label, url, params) => {
    const fetchMock = oneVendorList({ total: 30, page: 1 })
    renderAt(url)
    await screen.findByText('Shown')
    expect(linkTarget()).toEqual({ path: '/vendors/export', params })

    // The export must ask for the same filters as the list request did.
    const listed = Object.fromEntries(new URL(fetchMock.mock.calls[0][0]).searchParams)
    delete listed.page
    expect(params).toEqual(listed)
  })
})

describe('QA T8a list: the export link follows the list', () => {
  it('keeps the same address when the page changes', async () => {
    const user = userEvent.setup()
    oneVendorList({ total: 30, page: 1 })
    renderAt('/vendors?search=acme')
    await screen.findByText('Shown')
    const before = exportLink().getAttribute('href')

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(exportLink()).toBeInTheDocument())
    expect(exportLink().getAttribute('href')).toBe(before)
  })

  it('comes back with no filters after "clear the filters"', async () => {
    const user = userEvent.setup()
    // Filtered: nothing found. Unfiltered: one vendor.
    mockFetch((url) => {
      const filtered = new URL(url).searchParams.size > 0
      return Promise.resolve(jsonResponse(listPage(filtered ? [] : [vendor({ name: 'Shown' })])))
    })
    renderAt('/vendors?search=acme&category=IT&status=Active')
    await screen.findByText('No vendors found.')
    expect(exportLink()).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'clear the filters' }))
    await screen.findByText('Shown')
    expect(exportLink()).toHaveAttribute('href', `${BASE}/vendors/export`)
  })

  it('goes back to the old filters on Back', async () => {
    const user = userEvent.setup()
    oneVendorList()
    renderAt('/vendors?category=IT')
    await screen.findByText('Shown')

    await user.selectOptions(screen.getByLabelText('Status'), 'Inactive')
    await waitFor(() => expect(linkTarget().params).toEqual({ category: 'IT', status: 'Inactive' }))

    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await waitFor(() => expect(linkTarget().params).toEqual({ category: 'IT' }))
  })

  it('does not change until a typed search is applied', async () => {
    const user = userEvent.setup()
    oneVendorList()
    renderAt('/vendors?category=IT')
    await screen.findByText('Shown')

    await user.type(screen.getByLabelText('Search'), 'a&b')
    expect(linkTarget().params).toEqual({ category: 'IT' })
    await waitFor(() => expect(linkTarget().params).toEqual({ category: 'IT', search: 'a&b' }))
  })

  it('takes the applied search on Enter', async () => {
    const user = userEvent.setup()
    oneVendorList()
    renderAt('/vendors')
    await screen.findByText('Shown')

    await user.type(screen.getByLabelText('Search'), '  Café  {Enter}')
    await waitFor(() => expect(linkTarget().params).toEqual({ search: 'Café' }))
  })
})

describe('QA T8a list: the export link is hidden when there is nothing to export', () => {
  it('is hidden on a page past the end, then shown on page 1', async () => {
    const user = userEvent.setup()
    mockFetch((url) => {
      const page = new URL(url).searchParams.get('page')
      return Promise.resolve(
        jsonResponse(page === '9' ? listPage([], { total: 3, page: 9 }) : listPage([vendor({ name: 'Back' })])),
      )
    })
    renderAt('/vendors?page=9&status=Active')
    await screen.findByText('No vendors found.')
    expect(exportLink()).not.toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'Go to page 1' }))
    await screen.findByText('Back')
    expect(linkTarget().params).toEqual({ status: 'Active' })
  })

  it('is hidden when the page is a 422 (?page=abc)', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { page: 'Page must be a whole number.' } }, 422)))
    renderAt('/vendors?page=abc')
    await screen.findByRole('alert')
    expect(exportLink()).not.toBeInTheDocument()
  })

  it('is hidden when the search is over 100 characters (422)', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { search: 'Search is too long.' } }, 422)))
    renderAt(`/vendors?search=${'x'.repeat(101)}`)
    await screen.findByRole('alert')
    expect(exportLink()).not.toBeInTheDocument()
  })

  it('is hidden on a server error (500)', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'boom' }, 500)))
    renderAt('/vendors')
    await screen.findByRole('alert')
    expect(exportLink()).not.toBeInTheDocument()
  })

  it('disappears when new filters find nothing', async () => {
    const user = userEvent.setup()
    mockFetch((url) => {
      const empty = new URL(url).searchParams.get('status') === 'Inactive'
      return Promise.resolve(jsonResponse(listPage(empty ? [] : [vendor({ name: 'Here' })])))
    })
    renderAt('/vendors')
    await screen.findByText('Here')
    expect(exportLink()).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Status'), 'Inactive')
    await screen.findByText('No vendors found.')
    expect(exportLink()).not.toBeInTheDocument()
  })

  it('a slow old answer never brings the link back for the wrong filters', async () => {
    const user = userEvent.setup()
    const first = deferred()
    const second = deferred()
    let calls = 0
    mockFetch(() => {
      calls += 1
      return calls === 1 ? first.promise : second.promise
    })
    renderAt('/vendors')
    await user.selectOptions(screen.getByLabelText('Category'), 'IT')

    // The answer for the old (unfiltered) list arrives late: ignored.
    await act(async () => first.resolve(jsonResponse(listPage([vendor({ name: 'Old' })]))))
    expect(exportLink()).not.toBeInTheDocument()

    await act(async () => second.resolve(jsonResponse(listPage([vendor({ name: 'New' })]))))
    await screen.findByText('New')
    expect(linkTarget().params).toEqual({ category: 'IT' })
  })
})
