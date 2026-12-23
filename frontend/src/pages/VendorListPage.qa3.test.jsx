// QA round 3 for the vendor list page: the rebuilt search box (navigateTo,
// "made by this page" check, debounce reset on outside navigation), the
// stricter body gate and formatDate below year 1000.
// The backend is faked with fetchMock; no server needed.
import { StrictMode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { formatDate } from '../format'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'
import { SEARCH_DELAY_MS } from './VendorListPage'

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function HistoryButtons() {
  const navigate = useNavigate()
  return (
    <>
      <button type="button" onClick={() => navigate(-1)}>
        test-back
      </button>
      <button type="button" onClick={() => navigate(1)}>
        test-forward
      </button>
    </>
  )
}

// StrictMode everywhere: React runs effects twice on mount in dev, which
// is where a ref-based design most often breaks.
function renderAt(entries, initialIndex) {
  const initialEntries = Array.isArray(entries) ? entries : [entries]
  return render(
    <StrictMode>
      <MemoryRouter initialEntries={initialEntries} initialIndex={initialIndex ?? initialEntries.length - 1}>
        <AppRoutes />
        <LocationDisplay />
        <HistoryButtons />
      </MemoryRouter>
    </StrictMode>,
  )
}

const currentUrl = () => screen.getByTestId('location').textContent
const paramsOf = (call) => Object.fromEntries(new URL(call[0]).searchParams)
const allRequests = (fetchMock) => fetchMock.mock.calls.map(paramsOf)
const lastRequestParams = (fetchMock) => paramsOf(fetchMock.mock.calls.at(-1))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const afterDebounce = () => sleep(SEARCH_DELAY_MS + 300)
const searchBox = () => screen.getByLabelText('Search')
const back = () => fireEvent.click(screen.getByRole('button', { name: 'test-back' }))
const forward = () => fireEvent.click(screen.getByRole('button', { name: 'test-forward' }))
const BAD = 'The server sent an answer the page could not read. Please try again.'

// Answers with one row named after the search, so the screen shows which
// request it belongs to.
function echoBackend() {
  return mockFetch((url) => {
    const params = new URL(url).searchParams
    const search = params.get('search') || ''
    return Promise.resolve(
      jsonResponse(listPage([vendor({ id: 7, name: `Row for [${search}]` })], { total: 30, page: Number(params.get('page') || 1) })),
    )
  })
}

describe('QA3 list: Back / Forward / links during a pending search', () => {
  it('Back then Forward during the wait: lands on the search, box shows it, typed text never sent', async () => {
    const fetchMock = echoBackend()
    renderAt(['/vendors', '/vendors?search=one'])
    await screen.findByText('Row for [one]')
    expect(searchBox()).toHaveValue('one')

    fireEvent.change(searchBox(), { target: { value: 'onex' } })
    back()
    forward()
    await afterDebounce()

    expect(currentUrl()).toBe('/vendors?search=one')
    expect(searchBox()).toHaveValue('one')
    expect(allRequests(fetchMock).some((p) => p.search === 'onex')).toBe(false)
    expect(await screen.findByText('Row for [one]')).toBeInTheDocument()
    // History is intact: Back still reaches /vendors.
    back()
    await waitFor(() => expect(currentUrl()).toBe('/vendors'))
    await waitFor(() => expect(searchBox()).toHaveValue(''))
  })

  it('a vendor link clicked during the wait: the timer does not pull the user back; Back shows the list again', async () => {
    const user = userEvent.setup()
    const fetchMock = echoBackend()
    // Since T6c /vendors/7 is the real detail page, so GET /vendors/7 must
    // answer with one vendor; every other URL still gets the list body.
    const listAnswer = fetchMock.getMockImplementation()
    fetchMock.mockImplementation((url) =>
      new URL(url).pathname === '/vendors/7'
        ? Promise.resolve(jsonResponse({ ...vendor({ id: 7, name: 'Vendor 7' }), documents: [] }))
        : listAnswer(url),
    )
    renderAt('/vendors')
    await screen.findByText('Row for []')

    await user.type(searchBox(), 'zz')
    await user.click(screen.getByRole('link', { name: 'Row for []' }))
    expect(currentUrl()).toBe('/vendors/7')
    await afterDebounce()
    expect(currentUrl()).toBe('/vendors/7')
    expect(await screen.findByRole('heading', { level: 1, name: /Vendor 7/ })).toBeInTheDocument()

    back()
    await waitFor(() => expect(currentUrl()).toBe('/vendors'))
    await screen.findByText('Row for []')
    // The list page is new (it was unmounted): its box shows the URL's search.
    expect(searchBox()).toHaveValue('')
    await afterDebounce()
    expect(currentUrl()).toBe('/vendors')
    expect(allRequests(fetchMock).some((p) => p.search === 'zz')).toBe(false)
  })

  it('two Back presses in a row during the wait: lands two entries back, Forward entries survive', async () => {
    const fetchMock = echoBackend()
    renderAt(['/vendors', '/vendors?search=a', '/vendors?search=b'])
    await screen.findByText('Row for [b]')

    fireEvent.change(searchBox(), { target: { value: 'bx' } })
    back()
    back()
    await afterDebounce()

    expect(currentUrl()).toBe('/vendors')
    expect(searchBox()).toHaveValue('')
    expect(allRequests(fetchMock).some((p) => p.search === 'bx')).toBe(false)
    expect(await screen.findByText('Row for []')).toBeInTheDocument()

    // Nothing was pushed on top, so both Forward entries are still there.
    forward()
    await waitFor(() => expect(currentUrl()).toBe('/vendors?search=a'))
    await waitFor(() => expect(searchBox()).toHaveValue('a'))
    forward()
    await waitFor(() => expect(currentUrl()).toBe('/vendors?search=b'))
    await waitFor(() => expect(searchBox()).toHaveValue('b'))
    await afterDebounce()
    expect(currentUrl()).toBe('/vendors?search=b')
  })

  it('Back to the same address the page itself just made is still treated as the user\'s (box follows the URL)', async () => {
    const user = userEvent.setup()
    echoBackend()
    renderAt('/vendors')
    await screen.findByText('Row for []')
    await user.type(searchBox(), 'one{Enter}')
    await waitFor(() => expect(currentUrl()).toBe('/vendors?search=one'))
    await user.selectOptions(screen.getByLabelText('Category'), 'IT')
    await waitFor(() => expect(currentUrl()).toBe('/vendors?search=one&category=IT'))

    back()
    await waitFor(() => expect(currentUrl()).toBe('/vendors?search=one'))
    back()
    await waitFor(() => expect(currentUrl()).toBe('/vendors'))
    await waitFor(() => expect(searchBox()).toHaveValue(''))
    forward()
    await waitFor(() => expect(currentUrl()).toBe('/vendors?search=one'))
    await waitFor(() => expect(searchBox()).toHaveValue('one'))
  })
})

describe('QA3 list: actions straight after another action', () => {
  it('"clear the filters" then typing at once: the letter is kept and searched', async () => {
    const fetchMock = mockFetch((url) =>
      Promise.resolve(jsonResponse(new URL(url).searchParams.get('category') ? listPage([]) : listPage([vendor()]))),
    )
    renderAt('/vendors?category=IT&search=old')
    const clear = await screen.findByRole('button', { name: 'clear the filters' })
    expect(searchBox()).toHaveValue('old')

    fireEvent.click(clear)
    fireEvent.change(searchBox(), { target: { value: 'q' } })
    expect(searchBox()).toHaveValue('q')
    await afterDebounce()

    expect(searchBox()).toHaveValue('q')
    expect(currentUrl()).toBe('/vendors?search=q')
    expect(lastRequestParams(fetchMock)).toEqual({ search: 'q' })
  })

  it('Enter right after a category change: both kept, one request with both', async () => {
    const user = userEvent.setup()
    const fetchMock = echoBackend()
    renderAt('/vendors')
    await screen.findByText('Row for []')

    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'IT' } })
    await user.type(searchBox(), 'ab{Enter}')
    await waitFor(() => expect(currentUrl()).toBe('/vendors?category=IT&search=ab'))
    await afterDebounce()

    expect(currentUrl()).toBe('/vendors?category=IT&search=ab')
    expect(searchBox()).toHaveValue('ab')
    expect(screen.getByLabelText('Category')).toHaveValue('IT')
    expect(lastRequestParams(fetchMock)).toEqual({ category: 'IT', search: 'ab' })
    expect(await screen.findByText('Row for [ab]')).toBeInTheDocument()
  })

  it('a search applied on page 3 goes to page 1 and keeps category and status (Enter and pause)', async () => {
    const user = userEvent.setup()
    const fetchMock = echoBackend()
    renderAt('/vendors?category=IT&status=Active&page=3')
    await screen.findByText('Row for []')

    await user.type(searchBox(), 'x{Enter}')
    await waitFor(() => expect(currentUrl()).toBe('/vendors?category=IT&status=Active&search=x'))
    expect(lastRequestParams(fetchMock)).toEqual({ category: 'IT', status: 'Active', search: 'x' })

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(currentUrl()).toBe('/vendors?category=IT&status=Active&search=x&page=2'))
    await user.type(searchBox(), 'y')
    await afterDebounce()
    expect(currentUrl()).toBe('/vendors?category=IT&status=Active&search=xy')
    expect(lastRequestParams(fetchMock)).toEqual({ category: 'IT', status: 'Active', search: 'xy' })
  })
})

describe('QA3 list: text already in the URL', () => {
  it('a trailing space (trims to the same text): no request, no history entry, page kept', async () => {
    const user = userEvent.setup()
    const fetchMock = echoBackend()
    renderAt(['/vendors', '/vendors?search=acme&page=2'])
    await screen.findByText('Row for [acme]')
    const before = fetchMock.mock.calls.length

    await user.type(searchBox(), ' ')
    await afterDebounce()
    await user.type(searchBox(), '{Enter}')
    await afterDebounce()

    expect(currentUrl()).toBe('/vendors?search=acme&page=2')
    expect(searchBox()).toHaveValue('acme ')
    expect(fetchMock.mock.calls.length).toBe(before)
    back()
    await waitFor(() => expect(currentUrl()).toBe('/vendors'))
  })

  it('clearing and retyping the same text inside one pause: no request, no history entry', async () => {
    const fetchMock = echoBackend()
    renderAt(['/vendors', '/vendors?search=acme'])
    await screen.findByText('Row for [acme]')
    const before = fetchMock.mock.calls.length

    fireEvent.change(searchBox(), { target: { value: '' } })
    fireEvent.change(searchBox(), { target: { value: 'acm' } })
    fireEvent.change(searchBox(), { target: { value: 'acme' } })
    await afterDebounce()

    expect(currentUrl()).toBe('/vendors?search=acme')
    expect(fetchMock.mock.calls.length).toBe(before)
    back()
    await waitFor(() => expect(currentUrl()).toBe('/vendors'))
  })
})

describe('QA3 list: StrictMode', () => {
  it('the box starts with the URL search and the shown rows match it', async () => {
    const fetchMock = echoBackend()
    renderAt('/vendors?search=start')
    expect(await screen.findByText('Row for [start]')).toBeInTheDocument()
    expect(searchBox()).toHaveValue('start')
    await afterDebounce()
    expect(currentUrl()).toBe('/vendors?search=start')
    // Every request (StrictMode may send the first one twice) is for the same thing.
    expect(new Set(allRequests(fetchMock).map((p) => JSON.stringify(p)))).toEqual(
      new Set([JSON.stringify({ search: 'start' })]),
    )
  })

  it('fast typing: no letter lost, only the final text searched, a slow stale answer does not win', async () => {
    const user = userEvent.setup()
    // The first (unfiltered) answers arrive late, after the search answer.
    const fetchMock = mockFetch((url) => {
      const search = new URL(url).searchParams.get('search') || ''
      const body = listPage([vendor({ id: 1, name: `Row for [${search}]` })])
      return search ? Promise.resolve(jsonResponse(body)) : sleep(SEARCH_DELAY_MS + 200).then(() => jsonResponse(body))
    })
    renderAt('/vendors')

    await user.type(searchBox(), 'hello world')
    expect(searchBox()).toHaveValue('hello world')
    await sleep(SEARCH_DELAY_MS + 600)

    expect(searchBox()).toHaveValue('hello world')
    expect(currentUrl()).toBe('/vendors?search=hello+world')
    const searched = allRequests(fetchMock)
      .map((p) => p.search)
      .filter(Boolean)
    expect(new Set(searched)).toEqual(new Set(['hello world']))
    expect(screen.getByText('Row for [hello world]')).toBeInTheDocument()
    expect(screen.queryByText('Row for []')).toBeNull()
  })
})

describe('QA3 list: body gate reaches the page as the friendly message', () => {
  const cases = [
    ['a row that is an array', { items: [[1, 2]], page: 1, total: 1, total_pages: 1 }],
    ['a row that is null', { items: [null], page: 1, total: 1, total_pages: 1 }],
    ['a null row next to a good one', { items: [vendor({ id: 1 }), null], page: 1, total: 2, total_pages: 1 }],
    ['a row that is text', { items: ['vendor'], page: 1, total: 1, total_pages: 1 }],
    ['a row that is a number', { items: [5], page: 1, total: 1, total_pages: 1 }],
    ['an empty array row', { items: [[]], page: 1, total: 1, total_pages: 1 }],
    ['page 1.5', { items: [vendor()], page: 1.5, total: 1, total_pages: 1 }],
    ['page -1', { items: [vendor()], page: -1, total: 1, total_pages: 1 }],
    ['total -1', { items: [vendor()], page: 1, total: -1, total_pages: 1 }],
    ['total_pages 2.5', { items: [vendor()], page: 1, total: 1, total_pages: 2.5 }],
    ['total Infinity', { items: [vendor()], page: 1, total: Infinity, total_pages: 1 }],
  ]
  for (const [label, body] of cases) {
    it(`${label}: friendly message, not the error boundary`, async () => {
      mockFetch(() => Promise.resolve(jsonResponse(body)))
      renderAt('/vendors')
      expect(await screen.findByRole('alert')).toHaveTextContent(BAD)
      expect(screen.queryByText('Something went wrong on this page.')).toBeNull()
      expect(screen.queryByRole('table')).toBeNull()
    })
  }

  it('page 0 with total 0 is still allowed (empty list)', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ items: [], page: 0, total: 0, total_pages: 0 })))
    renderAt('/vendors')
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('QA3 formatDate: year 1000 boundary', () => {
  it('0999-12-31 is shown as it came', () => {
    expect(formatDate('0999-12-31T10:00:00')).toBe('0999-12-31T10:00:00')
    expect(formatDate('0999-01-01')).toBe('0999-01-01')
  })

  it('1000-01-01 is formatted', () => {
    expect(formatDate('1000-01-01T00:00:00')).toBe('1 Jan 1000')
  })

  it('0000-02-29 (year 0 is a leap year by the rule) is shown as it came', () => {
    expect(formatDate('0000-02-29')).toBe('0000-02-29')
  })
})
