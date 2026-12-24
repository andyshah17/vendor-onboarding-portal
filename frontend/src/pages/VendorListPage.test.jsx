import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { SEARCH_DELAY_MS } from './VendorListPage'
import { BAD_ANSWER_ERROR, NETWORK_ERROR } from '../api'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'

// Shows the current URL on the page, so tests can check what the page did
// to the address bar (MemoryRouter has no real address bar).
function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

// A Back button for the MemoryRouter history (it has no browser buttons).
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
      <LocationDisplay />
      <BackButton />
    </MemoryRouter>,
  )
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const currentUrl = () => screen.getByTestId('location').textContent

// The query params of the n-th fetch call (0 = first), as a plain object.
function requestParams(fetchMock, n) {
  return Object.fromEntries(new URL(fetchMock.mock.calls[n][0]).searchParams)
}
const lastRequestParams = (fetchMock) => requestParams(fetchMock, fetchMock.mock.calls.length - 1)

// A promise the test resolves by hand, to control which answer comes first.
function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('VendorListPage: table', () => {
  it('renders one row per vendor with the listed columns', async () => {
    mockFetch(() =>
      Promise.resolve(
        jsonResponse(
          listPage([
            vendor({
              id: 7,
              name: 'Acme Traders',
              email: 'acme@example.com',
              phone: '9876543210',
              category: 'Logistics',
              city: 'Mumbai',
              status: 'Inactive',
              created_at: '2026-12-22T23:59:00',
            }),
            vendor({ id: 8, name: 'Beta Works' }),
          ]),
        ),
      ),
    )
    renderAt('/vendors')

    const row = (await screen.findByText('Acme Traders')).closest('tr')
    const cells = within(row).getAllByRole('cell').map((cell) => cell.textContent)
    expect(cells).toEqual([
      'Acme Traders',
      'acme@example.com',
      '9876543210',
      'Logistics',
      'Mumbai',
      'Inactive',
      '22 Dec 2026',
    ])
    // 1 header row + 2 vendor rows.
    expect(screen.getAllByRole('row')).toHaveLength(3)
  })

  it('shows the total count', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()], { total: 37 }))))
    renderAt('/vendors')
    expect(await screen.findByText('37 vendors')).toBeInTheDocument()
  })

  it('links each name to /vendors/:id', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor({ id: 42, name: 'Linked Co' })]))))
    renderAt('/vendors')
    const link = await screen.findByRole('link', { name: 'Linked Co' })
    expect(link).toHaveAttribute('href', '/vendors/42')
  })

  it('has an Add vendor link to /vendors/new', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    renderAt('/vendors')
    expect(screen.getByRole('link', { name: 'Add vendor' })).toHaveAttribute('href', '/vendors/new')
  })

  it('shows a loading message until the first answer arrives', async () => {
    const answer = deferred()
    mockFetch(() => answer.promise)
    renderAt('/vendors')

    expect(screen.getByRole('status')).toHaveTextContent('Loading vendors...')
    await act(async () => answer.resolve(jsonResponse(listPage([vendor({ name: 'Arrived' })]))))
    expect(await screen.findByText('Arrived')).toBeInTheDocument()
    expect(screen.queryByText('Loading vendors...')).not.toBeInTheDocument()
  })
})

describe('VendorListPage: search', () => {
  it('waits for typing to stop, then puts search in the URL, requests it and resets the page', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()], { total: 30, page: 2 }))))
    renderAt('/vendors?page=2&category=IT')
    await screen.findByText('30 vendors')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await user.type(screen.getByLabelText('Search'), 'acme')

    // Right after the last key: no request per letter, URL not changed yet.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(currentUrl()).toBe('/vendors?page=2&category=IT')

    // After the pause: one request with the whole word, back on page 1.
    await waitFor(() => expect(currentUrl()).toBe('/vendors?category=IT&search=acme'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(lastRequestParams(fetchMock)).toEqual({ search: 'acme', category: 'IT' })
  })

  it('searches at once on Enter', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')

    await user.type(screen.getByLabelText('Search'), 'beta{Enter}')

    expect(currentUrl()).toBe('/vendors?search=beta')
    await waitFor(() => expect(lastRequestParams(fetchMock)).toEqual({ search: 'beta' }))
  })

  it('fills the search box from the URL', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    renderAt('/vendors?search=gamma')
    expect(screen.getByLabelText('Search')).toHaveValue('gamma')
  })

  it('shows only the newest answer when an older request finishes last', async () => {
    const user = userEvent.setup()
    const slow = deferred()
    const fast = deferred()
    const fetchMock = mockFetch((url) => {
      const search = new URL(url).searchParams.get('search')
      if (search === 'old') return slow.promise
      if (search === 'new') return fast.promise
      return Promise.resolve(jsonResponse(listPage([vendor({ name: 'First load' })])))
    })
    renderAt('/vendors')
    await screen.findByText('First load')

    const box = screen.getByLabelText('Search')
    await user.type(box, 'old{Enter}')
    await user.clear(box)
    await user.type(box, 'new{Enter}')
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))

    // The newer request answers first, then the older one.
    await act(async () => fast.resolve(jsonResponse(listPage([vendor({ name: 'Newest result' })]))))
    await act(async () => slow.resolve(jsonResponse(listPage([vendor({ name: 'Stale result' })]))))

    expect(screen.getByText('Newest result')).toBeInTheDocument()
    expect(screen.queryByText('Stale result')).not.toBeInTheDocument()
  })
})

describe('VendorListPage: search while the pause is still running', () => {
  it('a status picked during the pause is kept when the search is applied', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors?category=IT')
    await screen.findByText('1 vendor')

    await user.type(screen.getByLabelText('Search'), 'zz')
    await user.selectOptions(screen.getByLabelText('Status'), 'Active')
    await sleep(SEARCH_DELAY_MS + 200)

    expect(currentUrl()).toBe('/vendors?category=IT&status=Active&search=zz')
    await waitFor(() =>
      expect(lastRequestParams(fetchMock)).toEqual({ category: 'IT', status: 'Active', search: 'zz' }),
    )
  })

  it('Back during the pause cancels the typed search instead of applying it later', async () => {
    const user = userEvent.setup()
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    const box = screen.getByLabelText('Search')

    await user.type(box, 'one{Enter}')
    expect(currentUrl()).toBe('/vendors?search=one')

    await user.type(box, 'X')
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    expect(currentUrl()).toBe('/vendors')
    expect(box).toHaveValue('')

    await sleep(SEARCH_DELAY_MS + 200)
    expect(currentUrl()).toBe('/vendors')
  })
  it('Back to a URL whose search is the same (empty) still cancels the typed search', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    await user.selectOptions(screen.getByLabelText('Category'), 'Services')
    expect(currentUrl()).toBe('/vendors?category=Services')

    // Both URLs have no search, so only the navigation itself tells the
    // page that the user went somewhere else.
    await user.type(screen.getByLabelText('Search'), 'qq')
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await sleep(SEARCH_DELAY_MS + 200)

    expect(currentUrl()).toBe('/vendors')
    expect(screen.getByLabelText('Search')).toHaveValue('')
    expect(fetchMock.mock.calls.some((call) => call[0].includes('search=qq'))).toBe(false)
  })

  it('keeps a letter typed just as the pause ends, before the page redraws', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    const box = screen.getByLabelText('Search')

    // Run the first search timer, then type "x" straight after it, before
    // React has drawn the URL that timer set.
    const realSetTimeout = globalThis.setTimeout
    let done = false
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation((callback, ms, ...rest) => {
      if (ms === SEARCH_DELAY_MS && !done) {
        done = true
        return realSetTimeout(() => {
          callback()
          fireEvent.change(box, { target: { value: 'kx' } })
        }, ms)
      }
      return realSetTimeout(callback, ms, ...rest)
    })

    await user.type(box, 'k')
    await sleep(SEARCH_DELAY_MS + 200)
    spy.mockRestore()
    expect(box).toHaveValue('kx')
    await sleep(SEARCH_DELAY_MS + 200)

    expect(box).toHaveValue('kx')
    expect(currentUrl()).toBe('/vendors?search=kx')
    expect(lastRequestParams(fetchMock)).toEqual({ search: 'kx' })
  })
})

describe('VendorListPage: filters', () => {
  it('sends the official category and status values and resets the page', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()], { total: 25, page: 3 }))))
    renderAt('/vendors?page=3')
    await screen.findByText('25 vendors')

    await user.selectOptions(screen.getByLabelText('Category'), 'Manufacturing')
    expect(currentUrl()).toBe('/vendors?category=Manufacturing')
    await waitFor(() => expect(lastRequestParams(fetchMock)).toEqual({ category: 'Manufacturing' }))

    await user.selectOptions(screen.getByLabelText('Status'), 'Inactive')
    expect(currentUrl()).toBe('/vendors?category=Manufacturing&status=Inactive')
    await waitFor(() =>
      expect(lastRequestParams(fetchMock)).toEqual({ category: 'Manufacturing', status: 'Inactive' }),
    )
  })

  it('offers All plus the four categories and two statuses', () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    renderAt('/vendors')
    const options = (label) =>
      within(screen.getByLabelText(label))
        .getAllByRole('option')
        .map((option) => option.textContent)
    expect(options('Category')).toEqual(['All', 'IT', 'Logistics', 'Manufacturing', 'Services'])
    expect(options('Status')).toEqual(['All', 'Active', 'Inactive'])
  })

  it('choosing All removes the filter from the URL', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors?status=Active')
    await screen.findByText('1 vendor')

    await user.selectOptions(screen.getByLabelText('Status'), 'All')
    expect(currentUrl()).toBe('/vendors')
    await waitFor(() => expect(lastRequestParams(fetchMock)).toEqual({}))
  })

  it('selects the official option for a lower-case URL value', () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    renderAt('/vendors?category=it')
    expect(screen.getByLabelText('Category')).toHaveValue('IT')
  })
})

describe('VendorListPage: pagination', () => {
  it('disables Prev on page 1 and Next moves to page 2', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch((url) => {
      const page = Number(new URL(url).searchParams.get('page') || 1)
      return Promise.resolve(jsonResponse(listPage([vendor({ name: `On page ${page}` })], { total: 25, page })))
    })
    renderAt('/vendors?search=a')

    await screen.findByText('Page 1 of 3')
    expect(screen.getByRole('button', { name: 'Prev' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(currentUrl()).toBe('/vendors?search=a&page=2')
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument()
    expect(lastRequestParams(fetchMock)).toEqual({ search: 'a', page: '2' })
  })

  it('disables Next on the last page and Prev moves back', async () => {
    const user = userEvent.setup()
    mockFetch((url) => {
      const page = Number(new URL(url).searchParams.get('page') || 1)
      return Promise.resolve(jsonResponse(listPage([vendor()], { total: 25, page })))
    })
    renderAt('/vendors?page=3')

    await screen.findByText('Page 3 of 3')
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Prev' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Prev' }))
    expect(currentUrl()).toBe('/vendors?page=2')
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument()
  })

  it('going back to page 1 drops page from the URL', async () => {
    const user = userEvent.setup()
    mockFetch((url) => {
      const page = Number(new URL(url).searchParams.get('page') || 1)
      return Promise.resolve(jsonResponse(listPage([vendor()], { total: 15, page })))
    })
    renderAt('/vendors?page=2')
    await screen.findByText('Page 2 of 2')

    await user.click(screen.getByRole('button', { name: 'Prev' }))
    expect(currentUrl()).toBe('/vendors')
  })

  it('hides pagination when there are no vendors', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    renderAt('/vendors')
    await screen.findByText('No vendors found.')
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).not.toBeInTheDocument()
  })
})

describe('VendorListPage: empty and error states', () => {
  it('shows the empty message with no filter hint when nothing is filtered', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    renderAt('/vendors')
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'clear the filters' })).not.toBeInTheDocument()
  })

  it('offers to clear the filters when filters are set', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    renderAt('/vendors?search=zzz&status=Inactive')
    await screen.findByText('No vendors found.')

    await user.click(screen.getByRole('button', { name: 'clear the filters' }))
    expect(currentUrl()).toBe('/vendors')
    expect(screen.getByLabelText('Search')).toHaveValue('')
    await waitFor(() => expect(lastRequestParams(fetchMock)).toEqual({}))
  })

  it('a page past the end shows the empty state with a link to page 1', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([], { total: 12, page: 9 }))))
    renderAt('/vendors?category=IT&page=9')
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to page 1' })).toHaveAttribute('href', '/vendors?category=IT')
  })

  it('shows the field message from a 422 (bad page in the URL)', async () => {
    const fetchMock = mockFetch(() =>
      Promise.resolve(jsonResponse({ errors: { page: 'Page must be a whole number of 1 or more.' } }, 422)),
    )
    renderAt('/vendors?page=abc')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Page must be a whole number of 1 or more.')
    expect(within(alert).getByRole('link', { name: 'Show all vendors' })).toHaveAttribute('href', '/vendors')
    // The bad value went to the backend unchanged; it decides.
    expect(requestParams(fetchMock, 0)).toEqual({ page: 'abc' })
  })

  it('shows the friendly message when the backend cannot be reached', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    renderAt('/vendors')
    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR)
  })

  it('shows the friendly message for a 200 body it cannot read, and keeps the page', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ total: 3 })))
    renderAt('/vendors')
    expect(await screen.findByRole('alert')).toHaveTextContent(BAD_ANSWER_ERROR)
    expect(screen.getByRole('heading', { name: 'Vendors' })).toBeInTheDocument()
    expect(screen.getByLabelText('Search')).toBeInTheDocument()
  })

  it('a vendor with no status still renders its row', async () => {
    mockFetch(() =>
      Promise.resolve(
        jsonResponse(
          listPage([vendor({ name: 'No status', status: null }), vendor({ name: 'Undefined status', status: undefined })]),
        ),
      ),
    )
    renderAt('/vendors')
    expect(await screen.findByText('No status')).toBeInTheDocument()
    expect(screen.getByText('Undefined status')).toBeInTheDocument()
  })
})

describe('VendorListPage: "Vendor deleted." after a delete', () => {
  // Shows the router state of the current entry, next to the URL that
  // LocationDisplay shows, so a test can see the state was cleared.
  function StateDisplay() {
    const location = useLocation()
    return <div data-testid="state">{JSON.stringify(location.state)}</div>
  }

  // The list as the detail page opens it after a delete: one entry before
  // it (the page the admin came from), then the list with router state.
  function renderAfterDelete(url, state) {
    return render(
      <MemoryRouter initialEntries={['/vendors/new', { pathname: '/vendors', search: url, state }]} initialIndex={1}>
        <AppRoutes />
        <LocationDisplay />
        <StateDisplay />
        <BackButton />
      </MemoryRouter>,
    )
  }

  it('shows "Vendor deleted." for state.deleted, and clears the state from the entry', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor({ name: 'Still here' })]))))
    renderAfterDelete('', { deleted: true })
    await screen.findByText('Still here')
    expect(screen.getByText('Vendor deleted.')).toHaveAttribute('role', 'status')
    expect(screen.getByTestId('state')).toHaveTextContent('null')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(requestParams(fetchMock, 0)).toEqual({})
  })

  it('shows "This vendor was already deleted." for state.alreadyDeleted', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor({ name: 'Still here' })]))))
    renderAfterDelete('', { alreadyDeleted: true })
    await screen.findByText('Still here')
    expect(screen.getByText('This vendor was already deleted.')).toHaveAttribute('role', 'status')
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
  })

  it('hides the message after Back to another list entry', async () => {
    const user = userEvent.setup()
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor({ name: 'Still here' })]))))
    // The detail page replaces its own entry, so the entry before the
    // list can be another list entry: the same page stays on screen.
    render(
      <MemoryRouter
        initialEntries={['/vendors?category=IT', { pathname: '/vendors', state: { deleted: true } }]}
        initialIndex={1}
      >
        <AppRoutes />
        <LocationDisplay />
        <BackButton />
      </MemoryRouter>,
    )
    await screen.findByText('Still here')
    expect(screen.getByText('Vendor deleted.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await waitFor(() => expect(currentUrl()).toBe('/vendors?category=IT'))
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
  })

  it('shows no message on a normal visit', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor({ name: 'Still here' })]))))
    renderAt('/vendors')
    await screen.findByText('Still here')
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
    expect(screen.queryByText('This vendor was already deleted.')).toBeNull()
  })

  it('keeps the URL, search box, page and filters, fetches once, and Back still works', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()], { total: 30, page: 2 }))))
    renderAfterDelete('?page=2&search=x&category=IT', { deleted: true })
    await screen.findByText('30 vendors')

    // The state is gone but the address is exactly as it was.
    expect(screen.getByTestId('state')).toHaveTextContent('null')
    expect(currentUrl()).toBe('/vendors?page=2&search=x&category=IT')
    expect(screen.getByLabelText('Search')).toHaveValue('x')
    expect(screen.getByLabelText('Category')).toHaveValue('IT')

    // Wait past the search pause: replacing the entry must not start a
    // second request or change the URL.
    await act(() => sleep(SEARCH_DELAY_MS + 100))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(requestParams(fetchMock, 0)).toEqual({ page: '2', search: 'x', category: 'IT' })
    expect(currentUrl()).toBe('/vendors?page=2&search=x&category=IT')
    expect(screen.getByText('Vendor deleted.')).toBeInTheDocument()

    // The search box still works as usual.
    await user.type(screen.getByLabelText('Search'), 'yz')
    await waitFor(() => expect(currentUrl()).toBe('/vendors?search=xyz&category=IT'))

    // Back twice: the search step, then the page the admin came from
    // (the replace added no history entry of its own).
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await waitFor(() => expect(currentUrl()).toBe('/vendors?page=2&search=x&category=IT'))
    expect(screen.getByLabelText('Search')).toHaveValue('x')
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await waitFor(() => expect(currentUrl()).toBe('/vendors/new'))
  })
})

describe('VendorListPage: Export CSV link', () => {
  const exportLink = () => screen.queryByRole('link', { name: 'Export the vendors shown to CSV' })

  it('appears after a successful load with vendors, with the visible text Export CSV', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    expect(exportLink()).toBeInTheDocument()
    expect(exportLink()).toHaveTextContent('Export CSV')
  })

  it('has the download attribute, so the browser saves the file', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    expect(exportLink()).toHaveAttribute('download')
  })

  it('points at the export with no filters when the URL has none', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    expect(exportLink()).toHaveAttribute('href', 'http://localhost:8000/vendors/export')
  })

  it("uses the URL's search, category and status, but not its page", async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()], { total: 30, page: 2 }))))
    renderAt('/vendors?page=2&search=acme&category=IT&status=Active')
    await screen.findByText('30 vendors')
    expect(exportLink()).toHaveAttribute(
      'href',
      'http://localhost:8000/vendors/export?search=acme&category=IT&status=Active',
    )
  })

  it('follows the filters when they change', async () => {
    const user = userEvent.setup()
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors?category=IT')
    await screen.findByText('1 vendor')
    expect(exportLink()).toHaveAttribute('href', 'http://localhost:8000/vendors/export?category=IT')

    await user.selectOptions(screen.getByLabelText('Status'), 'Inactive')
    await waitFor(() =>
      expect(exportLink()).toHaveAttribute('href', 'http://localhost:8000/vendors/export?category=IT&status=Inactive'),
    )
  })

  it('follows the search once it is applied, not while it is still being typed', async () => {
    const user = userEvent.setup()
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')

    await user.type(screen.getByLabelText('Search'), 'acme')
    // Typed but the pause has not ended: the URL, and so the link, still
    // show the list on screen.
    expect(exportLink()).toHaveAttribute('href', 'http://localhost:8000/vendors/export')

    await waitFor(() =>
      expect(exportLink()).toHaveAttribute('href', 'http://localhost:8000/vendors/export?search=acme'),
    )
  })

  it('is not shown while the list is loading', async () => {
    const answer = deferred()
    mockFetch(() => answer.promise)
    renderAt('/vendors')
    expect(screen.getByText('Loading vendors...')).toBeInTheDocument()
    expect(exportLink()).not.toBeInTheDocument()

    await act(async () => answer.resolve(jsonResponse(listPage([vendor({ name: 'Arrived' })]))))
    await screen.findByText('Arrived')
    expect(exportLink()).toBeInTheDocument()
  })

  it('is hidden while new filters load, even though the old rows stay on screen', async () => {
    const user = userEvent.setup()
    const second = deferred()
    let calls = 0
    mockFetch(() => {
      calls += 1
      return calls === 1 ? Promise.resolve(jsonResponse(listPage([vendor({ name: 'Old row' })]))) : second.promise
    })
    renderAt('/vendors')
    await screen.findByText('Old row')
    expect(exportLink()).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Category'), 'IT')
    expect(screen.getByText('Old row')).toBeInTheDocument()
    expect(exportLink()).not.toBeInTheDocument()

    await act(async () => second.resolve(jsonResponse(listPage([vendor({ name: 'New row' })]))))
    await screen.findByText('New row')
    expect(exportLink()).toHaveAttribute('href', 'http://localhost:8000/vendors/export?category=IT')
  })

  it('is not shown when the list has no vendors', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    renderAt('/vendors?search=zzz')
    await screen.findByText('No vendors found.')
    expect(exportLink()).not.toBeInTheDocument()
  })

  it('is not shown on a page past the end (no vendors on screen)', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([], { total: 12, page: 9 }))))
    renderAt('/vendors?page=9')
    await screen.findByText('No vendors found.')
    expect(exportLink()).not.toBeInTheDocument()
  })

  it('is not shown when the list could not be loaded', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    renderAt('/vendors')
    await screen.findByRole('alert')
    expect(exportLink()).not.toBeInTheDocument()
  })

  it('is not shown when the URL has a bad value (422)', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { category: 'Choose a valid category.' } }, 422)))
    renderAt('/vendors?category=nope')
    await screen.findByRole('alert')
    expect(exportLink()).not.toBeInTheDocument()
  })
})
