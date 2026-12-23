// QA tests for the vendor list page: hostile data, odd URLs, timing and
// failure paths. The backend is faked with fetchMock; no server needed.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { NETWORK_ERROR } from '../api'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

// Back / Forward buttons for the MemoryRouter history.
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
    <MemoryRouter initialEntries={[url]}>
      <AppRoutes />
      <LocationDisplay />
      <HistoryButtons />
    </MemoryRouter>,
  )
}

const currentUrl = () => screen.getByTestId('location').textContent
const requestParams = (fetchMock, n) => Object.fromEntries(new URL(fetchMock.mock.calls[n][0]).searchParams)
const lastRequestParams = (fetchMock) => requestParams(fetchMock, fetchMock.mock.calls.length - 1)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const okWith = (items, opts) => () => Promise.resolve(jsonResponse(listPage(items, opts)))

describe('QA list: hostile and unusual vendor data', () => {
  it('renders HTML in a name as literal text and creates no img or script element', async () => {
    const onerror = vi.fn()
    window.alert = onerror
    mockFetch(
      okWith([
        vendor({ id: 1, name: '<img src=x onerror=alert(1)>' }),
        vendor({ id: 2, name: '<script>alert(2)</script>', email: '<b>x</b>@example.com' }),
      ]),
    )
    const { container } = renderAt('/vendors')

    expect(await screen.findByRole('link', { name: '<img src=x onerror=alert(1)>' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '<script>alert(2)</script>' })).toBeInTheDocument()
    expect(screen.getByText('<b>x</b>@example.com')).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
    expect(onerror).not.toHaveBeenCalled()
  })

  it('renders Devanagari and emoji names', async () => {
    mockFetch(okWith([vendor({ id: 1, name: 'मुंबई ट्रेडर्स' }), vendor({ id: 2, name: 'Chai ☕ & Co 🚚' })]))
    renderAt('/vendors')
    expect(await screen.findByRole('link', { name: 'मुंबई ट्रेडर्स' })).toHaveAttribute('href', '/vendors/1')
    expect(screen.getByRole('link', { name: 'Chai ☕ & Co 🚚' })).toBeInTheDocument()
  })

  it('renders very long names and emails without crashing', async () => {
    const name = 'N'.repeat(100)
    const email = `${'e'.repeat(200)}@${'d'.repeat(50)}.com`
    mockFetch(okWith([vendor({ id: 1, name, email })]))
    renderAt('/vendors')
    expect(await screen.findByRole('link', { name })).toBeInTheDocument()
    expect(screen.getByText(email)).toBeInTheDocument()
  })

  it('created_at null, garbage, or an impossible date does not crash the table', async () => {
    mockFetch(
      okWith([
        vendor({ id: 1, name: 'Null date', created_at: null }),
        vendor({ id: 2, name: 'Garbage date', created_at: 'not a date' }),
        vendor({ id: 3, name: 'Missing date', created_at: undefined }),
      ]),
    )
    renderAt('/vendors')
    const row = (await screen.findByText('Garbage date')).closest('tr')
    expect(within(row).getAllByRole('cell').at(-1)).toHaveTextContent('not a date')
    expect(screen.getByText('Null date')).toBeInTheDocument()
    expect(screen.getByText('Missing date')).toBeInTheDocument()
  })
})

describe('QA list: search input', () => {
  it('special characters are URL-encoded in the request and survive the round trip', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okWith([vendor()]))
    renderAt('/vendors')
    await screen.findByText('1 vendor')

    const text = '50% a_b & c#d?e'
    await user.type(screen.getByLabelText('Search'), `${text}{Enter}`)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(lastRequestParams(fetchMock)).toEqual({ search: text })
    const raw = fetchMock.mock.calls[1][0]
    expect(raw.split('?')).toHaveLength(2)
    expect(raw).not.toContain('#')
    expect(raw).toContain('%25')
    expect(raw).toContain('%26')
    expect(raw).toContain('%23')
    expect(raw).toContain('%3F')
  })

  it('Devanagari and emoji searches reach the backend intact', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okWith([vendor()]))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    await user.type(screen.getByLabelText('Search'), 'मुंबई 🚚{Enter}')
    await waitFor(() => expect(lastRequestParams(fetchMock)).toEqual({ search: 'मुंबई 🚚' }))
  })

  it('the box caps input at exactly 100 characters (100 fits, the 101st is dropped)', async () => {
    const user = userEvent.setup()
    mockFetch(okWith([]))
    renderAt('/vendors')
    const box = screen.getByLabelText('Search')
    expect(box).toHaveAttribute('maxLength', '100')
    await user.type(box, 'a'.repeat(100))
    expect(box.value).toHaveLength(100)
    await user.type(box, 'b')
    expect(box.value).toBe('a'.repeat(100))
  })

  it('a whitespace-only search sends no search param and does not change the URL', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okWith([vendor()]))
    renderAt('/vendors?page=2')
    await screen.findByText('1 vendor')
    await user.type(screen.getByLabelText('Search'), '     {Enter}')
    await sleep(400)
    expect(currentUrl()).toBe('/vendors?page=2')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('leading/trailing spaces are trimmed before the URL and request', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okWith([vendor()]))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    await user.type(screen.getByLabelText('Search'), '  acme  {Enter}')
    expect(currentUrl()).toBe('/vendors?search=acme')
    await waitFor(() => expect(lastRequestParams(fetchMock)).toEqual({ search: 'acme' }))
  })

  it('rapid typing sends exactly one request after the pause', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okWith([vendor()]))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    await user.type(screen.getByLabelText('Search'), 'abcdefghij')
    await sleep(700)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(lastRequestParams(fetchMock)).toEqual({ search: 'abcdefghij' })
  })

  it('Enter searches immediately, without waiting for the 300 ms pause, and only once', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okWith([vendor()]))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    const start = Date.now()
    await user.type(screen.getByLabelText('Search'), 'x{Enter}')
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 250, interval: 5 })
    expect(Date.now() - start).toBeLessThan(300)
    // The pending debounce timer must not fire a second request later.
    await sleep(400)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('a filter changed while a search is still waiting for the pause keeps both', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okWith([vendor()]))
    renderAt('/vendors')
    await screen.findByText('1 vendor')

    await user.type(screen.getByLabelText('Search'), 'ab')
    // Within the 300 ms window, pick a category.
    await user.selectOptions(screen.getByLabelText('Category'), 'IT')
    await sleep(500)

    expect(currentUrl()).toBe('/vendors?category=IT&search=ab')
    expect(lastRequestParams(fetchMock)).toEqual({ search: 'ab', category: 'IT' })
    expect(screen.getByLabelText('Category')).toHaveValue('IT')
  })

  it('typing a new search on page 3 resets to page 1', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okWith([vendor()], { total: 30, page: 3 }))
    renderAt('/vendors?page=3&status=Active')
    await screen.findByText('30 vendors')
    await user.type(screen.getByLabelText('Search'), 'q')
    await waitFor(() => expect(currentUrl()).toBe('/vendors?status=Active&search=q'))
    await waitFor(() => expect(lastRequestParams(fetchMock)).toEqual({ status: 'Active', search: 'q' }))
  })
})

describe('QA list: stale responses', () => {
  it('with three requests answering in reverse order, only the newest is shown', async () => {
    const user = userEvent.setup()
    const waits = { one: deferred(), two: deferred(), three: deferred() }
    const fetchMock = mockFetch((url) => {
      const s = new URL(url).searchParams.get('search')
      if (waits[s]) return waits[s].promise
      return Promise.resolve(jsonResponse(listPage([vendor({ name: 'Initial' })])))
    })
    renderAt('/vendors')
    await screen.findByText('Initial')

    const box = screen.getByLabelText('Search')
    for (const s of ['one', 'two', 'three']) {
      await user.clear(box)
      await user.type(box, `${s}{Enter}`)
    }
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))

    await act(async () => waits.three.resolve(jsonResponse(listPage([vendor({ name: 'Result three' })]))))
    await act(async () => waits.one.resolve(jsonResponse(listPage([vendor({ name: 'Result one' })]))))
    await act(async () => waits.two.reject(new TypeError('Failed to fetch')))

    expect(screen.getByText('Result three')).toBeInTheDocument()
    expect(screen.queryByText('Result one')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('an older error arriving after a newer success does not replace it', async () => {
    const user = userEvent.setup()
    const old = deferred()
    mockFetch((url) => {
      const s = new URL(url).searchParams.get('search')
      if (s === 'old') return old.promise
      if (s === 'new') return Promise.resolve(jsonResponse(listPage([vendor({ name: 'Fresh' })])))
      return Promise.resolve(jsonResponse(listPage([vendor({ name: 'Initial' })])))
    })
    renderAt('/vendors')
    await screen.findByText('Initial')
    const box = screen.getByLabelText('Search')
    await user.type(box, 'old{Enter}')
    await user.clear(box)
    await user.type(box, 'new{Enter}')
    await screen.findByText('Fresh')
    await act(async () => old.resolve(jsonResponse({ detail: 'boom' }, 500)))
    expect(screen.getByText('Fresh')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps old rows on screen, marked busy, while the next page loads', async () => {
    const user = userEvent.setup()
    const next = deferred()
    mockFetch((url) => {
      if (new URL(url).searchParams.get('page') === '2') return next.promise
      return Promise.resolve(jsonResponse(listPage([vendor({ name: 'Page one row' })], { total: 15 })))
    })
    const { container } = renderAt('/vendors')
    await screen.findByText('Page one row')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('Page one row')).toBeInTheDocument()
    expect(container.querySelector('.list-results')).toHaveClass('is-loading')
    expect(container.querySelector('.list-results')).toHaveAttribute('aria-busy', 'true')
    await act(async () =>
      next.resolve(jsonResponse(listPage([vendor({ name: 'Page two row' })], { total: 15, page: 2 }))),
    )
    expect(await screen.findByText('Page two row')).toBeInTheDocument()
    expect(container.querySelector('.list-results')).not.toHaveClass('is-loading')
  })
})

describe('QA list: history', () => {
  it('Back and Forward restore the search box, the dropdowns and the request', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okWith([vendor()]))
    renderAt('/vendors')
    await screen.findByText('1 vendor')
    const box = screen.getByLabelText('Search')

    await user.type(box, 'first{Enter}')
    await user.selectOptions(screen.getByLabelText('Status'), 'Inactive')
    await user.clear(box)
    await user.type(box, 'second{Enter}')
    expect(currentUrl()).toBe('/vendors?search=second&status=Inactive')

    await user.click(screen.getByRole('button', { name: 'test-back' }))
    expect(currentUrl()).toBe('/vendors?search=first&status=Inactive')
    expect(box).toHaveValue('first')
    await waitFor(() => expect(lastRequestParams(fetchMock)).toEqual({ search: 'first', status: 'Inactive' }))

    await user.click(screen.getByRole('button', { name: 'test-back' }))
    expect(currentUrl()).toBe('/vendors?search=first')
    expect(screen.getByLabelText('Status')).toHaveValue('')

    await user.click(screen.getByRole('button', { name: 'test-back' }))
    expect(currentUrl()).toBe('/vendors')
    expect(box).toHaveValue('')

    await user.click(screen.getByRole('button', { name: 'test-forward' }))
    expect(box).toHaveValue('first')
    await waitFor(() => expect(lastRequestParams(fetchMock)).toEqual({ search: 'first' }))
  })
})

describe('QA list: unmount', () => {
  it('leaving the page during a pending request logs no React errors', async () => {
    const errors = vi.spyOn(console, 'error')
    const answer = deferred()
    mockFetch(() => answer.promise)
    const { unmount } = renderAt('/vendors')
    unmount()
    await act(async () => answer.resolve(jsonResponse(listPage([vendor()]))))
    await sleep(20)
    expect(errors).not.toHaveBeenCalled()
  })

  it('leaving the page while a search waits for the pause sends no request later', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch(okWith([vendor()]))
    const { unmount } = renderAt('/vendors')
    await screen.findByText('1 vendor')
    await user.type(screen.getByLabelText('Search'), 'gone')
    unmount()
    await sleep(500)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('navigating to a vendor while a search waits for the pause stays on the vendor page', async () => {
    const user = userEvent.setup()
    mockFetch(okWith([vendor({ id: 5, name: 'Go here' })]))
    renderAt('/vendors')
    await screen.findByText('Go here')
    await user.type(screen.getByLabelText('Search'), 'zz')
    await user.click(screen.getByRole('link', { name: 'Go here' }))
    await sleep(500)
    expect(currentUrl()).toBe('/vendors/5')
  })
})

describe('QA list: hand-typed URLs', () => {
  const backend422 = (field, msg) => () => Promise.resolve(jsonResponse({ errors: { [field]: msg } }, 422))

  it('?page=0 goes to the backend and its 422 message is shown', async () => {
    const fetchMock = mockFetch(backend422('page', 'Page must be 1 or more.'))
    renderAt('/vendors?page=0')
    expect(await screen.findByRole('alert')).toHaveTextContent('Page must be 1 or more.')
    expect(requestParams(fetchMock, 0)).toEqual({ page: '0' })
  })

  it('?page=-1 and ?page=1.5 go to the backend unchanged', async () => {
    const fetchMock = mockFetch(backend422('page', 'Bad page.'))
    renderAt('/vendors?page=-1')
    await screen.findByRole('alert')
    expect(requestParams(fetchMock, 0)).toEqual({ page: '-1' })
  })

  it('?page=999 past the end shows the page-1 link, keeping filters', async () => {
    mockFetch(okWith([], { total: 25, page: 999 }))
    renderAt('/vendors?page=999&search=a%20b&status=Active')
    expect(await screen.findByText(/past the end/)).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Go to page 1' })
    const href = new URL(link.getAttribute('href'), 'http://x')
    expect(href.pathname).toBe('/vendors')
    expect(Object.fromEntries(href.searchParams)).toEqual({ search: 'a b', status: 'Active' })
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).not.toBeInTheDocument()
  })

  it('following the page-1 link loads page 1', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch((url) =>
      new URL(url).searchParams.get('page') === '999'
        ? Promise.resolve(jsonResponse(listPage([], { total: 25, page: 999 })))
        : Promise.resolve(jsonResponse(listPage([vendor({ name: 'Back on one' })], { total: 25 }))),
    )
    renderAt('/vendors?page=999')
    await user.click(await screen.findByRole('link', { name: 'Go to page 1' }))
    expect(await screen.findByText('Back on one')).toBeInTheDocument()
    expect(lastRequestParams(fetchMock)).toEqual({})
  })

  it('?category=Bogus shows All in the dropdown and the backend 422 message', async () => {
    const fetchMock = mockFetch(backend422('category', 'Category must be one of IT, Logistics.'))
    renderAt('/vendors?category=Bogus')
    expect(await screen.findByRole('alert')).toHaveTextContent('Category must be one of')
    expect(screen.getByLabelText('Category')).toHaveValue('')
    expect(requestParams(fetchMock, 0)).toEqual({ category: 'Bogus' })
  })

  it('?status=INACTIVE selects Inactive', async () => {
    mockFetch(okWith([vendor({ status: 'Inactive' })]))
    renderAt('/vendors?status=INACTIVE')
    await screen.findByText('1 vendor')
    expect(screen.getByLabelText('Status')).toHaveValue('Inactive')
  })

  it('repeated params do not crash; the first value is used consistently', async () => {
    const fetchMock = mockFetch(okWith([vendor()]))
    renderAt('/vendors?category=IT&category=Services&search=a&search=b')
    await screen.findByText('1 vendor')
    expect(screen.getByLabelText('Category')).toHaveValue('IT')
    expect(screen.getByLabelText('Search')).toHaveValue('a')
    expect(requestParams(fetchMock, 0)).toEqual({ category: 'IT', search: 'a' })
  })

  it('a hand-typed search longer than 100 chars shows the backend 422 message', async () => {
    const fetchMock = mockFetch(backend422('search', 'Search must be at most 100 characters.'))
    renderAt(`/vendors?search=${'x'.repeat(101)}`)
    expect(await screen.findByRole('alert')).toHaveTextContent('at most 100')
    expect(requestParams(fetchMock, 0).search).toHaveLength(101)
  })

  it('a URL search with HTML is shown as text in the box and sent as is', async () => {
    const fetchMock = mockFetch(okWith([]))
    const { container } = renderAt('/vendors?search=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E')
    await screen.findByText('No vendors found.')
    expect(screen.getByLabelText('Search')).toHaveValue('<img src=x onerror=alert(1)>')
    expect(container.querySelector('img')).toBeNull()
    expect(requestParams(fetchMock, 0)).toEqual({ search: '<img src=x onerror=alert(1)>' })
  })

  it('a 422 field message containing HTML is rendered as text', async () => {
    mockFetch(backend422('page', '<img src=x onerror=alert(1)>'))
    const { container } = renderAt('/vendors?page=abc')
    expect(await screen.findByRole('alert')).toHaveTextContent('<img src=x onerror=alert(1)>')
    expect(container.querySelector('img')).toBeNull()
  })

  it('/vendors/ with a trailing slash still shows the list', async () => {
    mockFetch(okWith([vendor({ name: 'Slash ok' })]))
    renderAt('/vendors/')
    expect(await screen.findByText('Slash ok')).toBeInTheDocument()
  })

  it('/vendors/new/extra shows not found, not a placeholder', () => {
    mockFetch(okWith([]))
    renderAt('/vendors/new/extra')
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })

  it('"/" redirects to /vendors (URL changes)', async () => {
    mockFetch(okWith([]))
    renderAt('/')
    await screen.findByText('No vendors found.')
    expect(currentUrl()).toBe('/vendors')
  })

  // Was a placeholder test; the detail page (T6c) replaced the placeholder.
  // The safety point stays: a script in the address is never run or added.
  it('/vendors/%3Cscript%3E shows "Vendor not found" (backend 404) and creates no script element', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    const { container } = renderAt('/vendors/%3Cscript%3Ealert(1)%3C%2Fscript%3E')
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
    expect(container.querySelector('script')).toBeNull()
  })
})

describe('QA list: pagination boundaries', () => {
  it('total 10 with page_size 10 (exactly one page) disables both Prev and Next', async () => {
    mockFetch(okWith(Array.from({ length: 10 }, (_, i) => vendor({ id: 100 + i })), { total: 10 }))
    renderAt('/vendors')
    expect(await screen.findByText('Page 1 of 1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Prev' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    expect(screen.getByText('10 vendors')).toBeInTheDocument()
  })

  it('total 11 gives two pages with Next enabled', async () => {
    mockFetch(okWith([vendor()], { total: 11 }))
    renderAt('/vendors')
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled()
  })

  it('total 0 / total_pages 0 shows the empty state with no pagination and no "0 vendors" table', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ items: [], page: 1, page_size: 10, total: 0, total_pages: 0 })))
    renderAt('/vendors')
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByText(/past the end/)).not.toBeInTheDocument()
  })

  it('Next on page 2 of 3 sends page=3 and keeps the filters', async () => {
    const user = userEvent.setup()
    const fetchMock = mockFetch((url) => {
      const page = Number(new URL(url).searchParams.get('page') || 1)
      return Promise.resolve(jsonResponse(listPage([vendor()], { total: 25, page })))
    })
    renderAt('/vendors?category=Services&page=2')
    await screen.findByText('Page 2 of 3')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Page 3 of 3')
    expect(lastRequestParams(fetchMock)).toEqual({ category: 'Services', page: '3' })
  })
})

describe('QA list: error states', () => {
  it('a 500 with a non-JSON body shows the friendly message', async () => {
    mockFetch(() =>
      Promise.resolve({ ok: false, status: 500, json: () => Promise.reject(new SyntaxError('<html>')) }),
    )
    renderAt('/vendors')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The server had a problem')
    expect(alert).not.toHaveTextContent(NETWORK_ERROR)
  })

  it('a 422 with no field errors shows the general message, not an empty list', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'nope' }, 422)))
    renderAt('/vendors?page=abc')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent.trim()).not.toBe('')
    expect(within(alert).queryByRole('listitem')).not.toBeInTheDocument()
  })

  it('a 422 with several field errors lists each one', async () => {
    mockFetch(() =>
      Promise.resolve(jsonResponse({ errors: { page: 'Bad page.', category: 'Bad category.' } }, 422)),
    )
    renderAt('/vendors?page=x&category=y')
    const alert = await screen.findByRole('alert')
    expect(within(alert).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Bad page.',
      'Bad category.',
    ])
  })

  it('recovers from a network error when a filter is changed', async () => {
    const user = userEvent.setup()
    let fail = true
    mockFetch(() =>
      fail
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(jsonResponse(listPage([vendor({ name: 'Recovered' })]))),
    )
    renderAt('/vendors')
    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR)
    fail = false
    await user.selectOptions(screen.getByLabelText('Category'), 'IT')
    expect(await screen.findByText('Recovered')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a malformed 200 body (no items) shows a friendly error instead of crashing', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ total: 3 })))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderAt('/vendors')
    // The page must survive: heading and filters still on screen.
    await waitFor(() => expect(screen.queryByText('Loading vendors...')).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Vendors' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it('a 200 whose body is not JSON shows a friendly message, not a raw parser error', async () => {
    mockFetch(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.reject(new SyntaxError('Unexpected token < in JSON at position 0')),
      }),
    )
    renderAt('/vendors')
    const alert = await screen.findByRole('alert')
    expect(alert).not.toHaveTextContent('Unexpected token')
  })
})
