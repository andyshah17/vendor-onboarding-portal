// QA round 2 for the vendor list page: the debounce / stale-closure fix,
// bodies with missing number fields, and rows that crash a render.
// The backend is faked with fetchMock; no server needed.
import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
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

function renderAt(url) {
  return render(
    <StrictMode>
      <MemoryRouter initialEntries={[url]}>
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
const okBody = (body) => () => Promise.resolve(jsonResponse(body))

describe('QA2 list: many changes during one pending search', () => {
  it('category, status and Next during the wait are all kept; the search is applied once and wins page 1', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()], { total: 30 }))))
    renderAt('/vendors')
    await screen.findByText('30 vendors')

    // The clock is frozen (fake setTimeout) while the actions happen, so
    // all of them surely fall inside one debounce window however busy the
    // machine is. fireEvent is synchronous; fetch promises still resolve.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'a' } })
      fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'ab' } })
      fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'IT' } })
      fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'Active' } })
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      // Still inside the window: the typed text has not reached the URL.
      expect(currentUrl()).not.toMatch(/search=/)
      act(() => {
        vi.advanceTimersByTime(SEARCH_DELAY_MS + 50)
      })
    } finally {
      vi.useRealTimers()
    }
    await sleep(300)

    expect(currentUrl()).toBe('/vendors?category=IT&status=Active&search=ab')
    expect(lastRequestParams(fetchMock)).toEqual({ category: 'IT', status: 'Active', search: 'ab' })
    expect(screen.getByLabelText('Category')).toHaveValue('IT')
    expect(screen.getByLabelText('Status')).toHaveValue('Active')
    expect(screen.getByLabelText('Search')).toHaveValue('ab')
    expect(allRequests(fetchMock).filter((p) => p.search === 'ab')).toHaveLength(1)
    // No request ever carried a partial search.
    expect(allRequests(fetchMock).some((p) => p.search === 'a')).toBe(false)
  })
})

describe('QA2 list: outside URL changes cancel a pending search', () => {
  it('type, then Back to a URL with a different search: no later request with the typed text', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    const box = screen.getByLabelText('Search')
    await user.type(box, 'acme{Enter}')
    await waitFor(() => expect(currentUrl()).toBe('/vendors?search=acme'))

    await user.type(box, 'x')
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await sleep(SEARCH_DELAY_MS + 300)

    expect(currentUrl()).toBe('/vendors')
    expect(box).toHaveValue('')
    expect(allRequests(fetchMock).some((p) => p.search === 'acmex')).toBe(false)
  })

  it('type, then Back to a URL with the SAME (empty) search: no later request with the typed text', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    await user.selectOptions(screen.getByLabelText('Category'), 'IT')
    await waitFor(() => expect(currentUrl()).toBe('/vendors?category=IT'))

    await user.type(screen.getByLabelText('Search'), 'zz')
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await sleep(SEARCH_DELAY_MS + 300)

    // Back must land on /vendors and stay there; the typed text must not
    // be pushed on top of it (which would also wipe the Forward entry).
    expect(currentUrl()).toBe('/vendors')
    expect(allRequests(fetchMock).some((p) => p.search === 'zz')).toBe(false)
  })

  it('type, then Forward during the wait: no later request with the typed text', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    const box = screen.getByLabelText('Search')
    await user.type(box, 'one{Enter}')
    await waitFor(() => expect(currentUrl()).toBe('/vendors?search=one'))
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await waitFor(() => expect(box).toHaveValue(''))

    await user.type(box, 'typed')
    await user.click(screen.getByRole('button', { name: 'test-forward' }))
    await sleep(SEARCH_DELAY_MS + 300)

    expect(currentUrl()).toBe('/vendors?search=one')
    expect(box).toHaveValue('one')
    expect(allRequests(fetchMock).some((p) => p.search === 'typed')).toBe(false)
  })

  it('type, then "clear the filters" during the wait: the typed text is dropped', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch((url) =>
      Promise.resolve(jsonResponse(new URL(url).searchParams.get('category') ? listPage([]) : listPage([vendor()]))),
    )
    renderAt('/vendors?category=IT')
    const clear = await screen.findByRole('button', { name: 'clear the filters' })
    await user.type(screen.getByLabelText('Search'), 'zz')
    await user.click(clear)
    await sleep(SEARCH_DELAY_MS + 300)

    expect(currentUrl()).toBe('/vendors')
    expect(screen.getByLabelText('Search')).toHaveValue('')
    expect(screen.getByLabelText('Category')).toHaveValue('')
    expect(allRequests(fetchMock).some((p) => p.search === 'zz')).toBe(false)
    expect(lastRequestParams(fetchMock)).toEqual({})
  })
})

describe('QA2 list: typing right after a search was applied', () => {
  it('type, wait for the URL, type again at once: the second letter is kept', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    const box = screen.getByLabelText('Search')

    await user.type(box, 'a')
    await waitFor(() => expect(currentUrl()).toBe('/vendors?search=a'), { interval: 1 })
    await user.type(box, 'b')
    expect(box).toHaveValue('ab')
    await sleep(SEARCH_DELAY_MS + 300)

    expect(currentUrl()).toBe('/vendors?search=ab')
    expect(box).toHaveValue('ab')
    expect(lastRequestParams(fetchMock)).toEqual({ search: 'ab' })
  })

  it('a letter typed in the instant the timer fires (before the page redraws) is not lost', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor()]))))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    const box = screen.getByLabelText('Search')

    // Wrap the first search timer: right after it applies "a", and before
    // React has drawn the new URL, the user types "b".
    const realSetTimeout = globalThis.setTimeout
    let hooked = false
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((cb, ms, ...rest) => {
      if (ms === SEARCH_DELAY_MS && !hooked) {
        hooked = true
        return realSetTimeout(() => {
          cb()
          fireEvent.change(box, { target: { value: 'ab' } })
        }, ms)
      }
      return realSetTimeout(cb, ms, ...rest)
    })

    await user.type(box, 'a')
    await sleep(SEARCH_DELAY_MS + 50)
    // The user keeps typing what they see.
    expect(box).toHaveValue('ab')
    // Typing "c" at the end. fireEvent, not user.type: user-event keeps
    // its own caret after "a" (the change above happened behind its back)
    // and would give "ac" even on a plain <input> with no page code.
    fireEvent.change(box, { target: { value: 'abc' } })
    await sleep(SEARCH_DELAY_MS + 300)

    expect(box).toHaveValue('abc')
    expect(currentUrl()).toBe('/vendors?search=abc')
    expect(lastRequestParams(fetchMock)).toEqual({ search: 'abc' })
  })
})

describe('QA2 list: missing number fields (lenient ruling)', () => {
  const noJunk = (container) => {
    expect(container.textContent).not.toMatch(/NaN|undefined|null|\[object/)
  }

  it('items only: rows shown, no count, no pagination, no junk text', async () => {
    mockFetch(okBody({ items: [vendor({ id: 1, name: 'Only items' })] }))
    const { container } = renderAt('/vendors')
    expect(await screen.findByText('Only items')).toBeInTheDocument()
    expect(screen.queryByText(/^\d+ vendors?$/)).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull()
    noJunk(container)
  })

  it('total only: count shown, no pagination', async () => {
    mockFetch(okBody({ items: [vendor({ id: 1 })], total: 1 }))
    const { container } = renderAt('/vendors')
    expect(await screen.findByText('1 vendor')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull()
    noJunk(container)
  })

  it('page without total_pages, and total_pages without page: no pagination', async () => {
    mockFetch(okBody({ items: [vendor({ id: 1, name: 'P only' })], page: 1 }))
    const first = renderAt('/vendors')
    await screen.findByText('P only')
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull()
    noJunk(first.container)
    first.unmount()

    mockFetch(okBody({ items: [vendor({ id: 2, name: 'TP only' })], total_pages: 3 }))
    const second = renderAt('/vendors')
    await screen.findByText('TP only')
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull()
    noJunk(second.container)
  })

  it('page and total_pages without total: pagination works, no count', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okBody({ items: [vendor({ id: 1, name: 'No total' })], page: 1, total_pages: 2 }))
    const { container } = renderAt('/vendors')
    await screen.findByText('No total')
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
    expect(screen.queryByText(/\d+ vendors?$/)).toBeNull()
    noJunk(container)
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(lastRequestParams(fetchMock)).toEqual({ page: '2' }))
  })

  it('empty items with no numbers and a filter: empty state with clear link, no junk', async () => {
    mockFetch(okBody({ items: [] }))
    const { container } = renderAt('/vendors?status=Active')
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'clear the filters' })).toBeInTheDocument()
    noJunk(container)
  })
})

describe('QA2 list: bad bodies reach the page as the friendly message', () => {
  const cases = [
    ['items null', { items: null, page: 1, total: 0, total_pages: 0 }],
    ['items an object', { items: { 0: vendor() }, page: 1, total: 1, total_pages: 1 }],
    ['items a string', { items: 'vendors', page: 1, total: 1, total_pages: 1 }],
    ['total "3"', { items: [vendor()], page: 1, total: '3', total_pages: 1 }],
    ['page null', { items: [vendor()], page: null, total: 1, total_pages: 1 }],
    ['a JSON array body', [vendor()]],
    ['a JSON null body', null],
  ]
  for (const [label, body] of cases) {
    it(`${label}: friendly message, no crash`, async () => {
      mockFetch(okBody(body))
      renderAt('/vendors')
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The server sent an answer the page could not read. Please try again.',
      )
      expect(screen.queryByText('Something went wrong on this page.')).toBeNull()
    })
  }
})

describe('QA2 list: rows that cannot be drawn', () => {
  it('a row whose name is an array of text renders it without crashing', async () => {
    mockFetch(okBody(listPage([vendor({ id: 1, name: ['Ar', 'ray'] }), vendor({ id: 2, name: 'Fine row' })])))
    renderAt('/vendors')
    expect(await screen.findByText('Fine row')).toBeInTheDocument()
  })

  it('a row whose name is an object does not leave a blank page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFetch(okBody(listPage([vendor({ id: 1, name: { first: 'Obj' } })])))
    renderAt('/vendors')
    expect(await screen.findByText('Something went wrong on this page.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to the vendor list' })).toHaveAttribute('href', '/vendors')
  })

  it('a null row inside items does not leave a blank page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFetch(okBody(listPage([null, vendor({ id: 2 })])))
    renderAt('/vendors')
    await waitFor(() =>
      expect(
        screen.queryByText('Something went wrong on this page.') ||
          screen.queryByText('The server sent an answer the page could not read. Please try again.'),
      ).not.toBeNull(),
    )
  })

  it('status as a number or object shows an empty badge, no crash', async () => {
    mockFetch(
      okBody(
        listPage([
          vendor({ id: 1, name: 'Num status', status: 5 }),
          vendor({ id: 2, name: 'Obj status', status: { a: 1 } }),
          vendor({ id: 3, name: 'Null status', status: null }),
        ]),
      ),
    )
    renderAt('/vendors')
    expect(await screen.findByText('Num status')).toBeInTheDocument()
    expect(screen.getByText('Obj status')).toBeInTheDocument()
    expect(screen.getByText('Null status')).toBeInTheDocument()
  })
})
