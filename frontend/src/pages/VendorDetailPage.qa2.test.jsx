// QA tests for the vendor detail page (T6c), part 2: ids typed in the
// address, timing (answers that come late, leaving early, Back/Forward),
// the "Vendor created." message, and the way in from the list and the form.
// The backend is faked with fetchMock; no server needed.
import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { getVendor } from '../api'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'

// One vendor as GET /vendors/{id} returns it (see get_vendor in
// backend/app/vendors.py), named after its id so the screen shows which
// answer it is.
const detail = (id) => ({ ...vendor({ id, name: `Vendor number ${id}` }), documents: [] })

// A fake backend: GET /vendors/{id} answers that vendor, GET /vendors
// answers a list with vendor 7 in it.
function fakeBackend() {
  return mockFetch((url) => {
    const match = /\/vendors\/(\d+)$/.exec(new URL(url).pathname)
    if (match) return Promise.resolve(jsonResponse(detail(Number(match[1]))))
    return Promise.resolve(jsonResponse(listPage([vendor({ id: 7, name: 'Vendor number 7' })], { total: 30 })))
  })
}

// A promise the test resolves by hand, to hold a request "in flight".
function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

// Shows the current address and its router state.
function LocationDisplay() {
  const location = useLocation()
  return (
    <div data-testid="location">
      {location.pathname + location.search} {JSON.stringify(location.state)}
    </div>
  )
}

// Buttons that act like the browser's Back and Forward, and one that
// moves to another address inside the app.
function TestButtons() {
  const navigate = useNavigate()
  return (
    <>
      <button type="button" onClick={() => navigate(-1)}>
        test-back
      </button>
      <button type="button" onClick={() => navigate(1)}>
        test-forward
      </button>
      <button type="button" onClick={() => navigate('/vendors/2')}>
        test-go-to-2
      </button>
      <button type="button" onClick={() => navigate('/vendors')}>
        test-go-to-list
      </button>
    </>
  )
}

function renderAt(entries, { strict = false } = {}) {
  const list = Array.isArray(entries) ? entries : [entries]
  const tree = (
    <MemoryRouter initialEntries={list} initialIndex={list.length - 1}>
      <AppRoutes />
      <LocationDisplay />
      <TestButtons />
    </MemoryRouter>
  )
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree)
}

const press = (name) => fireEvent.click(screen.getByRole('button', { name }))
const where = () => screen.getByTestId('location').textContent
const heading = (id) => screen.findByRole('heading', { level: 1, name: new RegExp(`Vendor number ${id}\\b`) })
const created = { created: true }

// Fails a test on any React warning (state set after leaving the page,
// act() warnings, duplicate keys...).
let consoleError
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error')
})
afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled()
})

describe('QA detail: ids typed in the address', () => {
  // Decided 2026-12-23 (T6c): getVendor only sends ids made of the digits
  // 0-9. Any other id is "Vendor not found" straight away, with no request.
  // Each row: [address typed, why it is here].
  it.each([
    ['/vendors/abc', 'letters'],
    ['/vendors/-1', 'a minus sign'],
    ['/vendors/1e3', 'a number in e-notation'],
    ['/vendors/1%2F2', 'an encoded slash'],
    ['/vendors/%3Fx=1', 'an encoded question mark'],
    ['/vendors/%E0%A5%A7', 'the Devanagari digit one'],
    ['/vendors/caf%C3%A9', 'an accented letter'],
    ['/vendors/%2e%2e', '".." (fetch would read /vendors/.. as /)'],
    ['/vendors/%2E%2E', '".." in capitals'],
    ['/vendors/.%2e', '".." half encoded'],
    ['/vendors/%2e', '"." (fetch would read /vendors/. as the list)'],
    ['/vendors/%205', 'a leading space'],
    ['/vendors/5%20', 'a trailing space'],
    ['/vendors/5%0A', 'a trailing newline'],
    ['/vendors/+1', 'a plus sign'],
    ['/vendors/%D9%A5', 'the Arabic-Indic digit five'],
    ['/vendors/%EF%BC%95', 'the full-width digit five'],
  ])('%s (%s) shows "Vendor not found" and sends no request', async (address) => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    renderAt(address)
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the not-found view for a non-digit id has no Try again, so it can never send a request', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(detail(5))))
    renderAt('/vendors/abc')
    await screen.findByRole('heading', { name: 'Vendor not found' })
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // Digit ids still go to the server, which decides whether they exist.
  it.each([
    ['/vendors/0', 'http://localhost:8000/vendors/0'],
    ['/vendors/007', 'http://localhost:8000/vendors/007'],
    ['/vendors/' + '9'.repeat(5000), 'http://localhost:8000/vendors/' + '9'.repeat(5000)],
  ])('a digit id is still sent to the server: %s', async (address, fetched) => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    renderAt(address)
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([fetched])
  })

  it('/vendors/ (an empty id) shows the list, not a detail page', async () => {
    const fetchMock = fakeBackend()
    renderAt('/vendors/')
    await screen.findByRole('link', { name: 'Vendor number 7' })
    expect(fetchMock.mock.calls.every(([url]) => new URL(url).pathname === '/vendors')).toBe(true)
  })

  // Ids that cannot come from an address, called straight on getVendor.
  it.each([[''], [undefined], [null], ['5\n'], ['\n5']])('getVendor(%j) is a 404 with no request', async (id) => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(detail(5))))
    const error = await getVendor(id).catch((e) => e)
    expect(error.status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('from a non-digit id to a real one: the real vendor is fetched and shown', async () => {
    const fetchMock = fakeBackend()
    renderAt('/vendors/abc')
    await screen.findByRole('heading', { name: 'Vendor not found' })
    press('test-go-to-2')
    await heading(2)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['http://localhost:8000/vendors/2'])
  })
})

describe('QA detail: answers that come late', () => {
  it('moving from 1 to 2 while 1 is pending: a late failure from 1 does not show', async () => {
    const first = deferred()
    mockFetch((url) =>
      url.endsWith('/vendors/1') ? first.promise : Promise.resolve(jsonResponse(detail(2))),
    )
    renderAt('/vendors/1')
    press('test-go-to-2')
    await heading(2)
    await act(async () => first.resolve(jsonResponse({}, 500)))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Vendor number 2')
  })

  it('leaving for the list while the vendor loads: no React warning when it answers', async () => {
    const pending = deferred()
    mockFetch((url) =>
      url.endsWith('/vendors/5') ? pending.promise : Promise.resolve(jsonResponse(listPage([]))),
    )
    renderAt('/vendors/5')
    press('test-go-to-list')
    await screen.findByText('No vendors found.')
    await act(async () => pending.resolve(jsonResponse(detail(5))))
    expect(where()).toBe('/vendors null')
    expect(screen.queryByText(/Vendor number 5/)).toBeNull()
  })

  it('Back and Forward between two vendors show the right one each time, fetched again', async () => {
    const fetchMock = fakeBackend()
    renderAt('/vendors/1')
    await heading(1)
    press('test-go-to-2')
    await heading(2)
    press('test-back')
    await heading(1)
    press('test-forward')
    await heading(2)
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/vendors/1',
      '/vendors/2',
      '/vendors/1',
      '/vendors/2',
    ])
  })
})

describe('QA detail: "Vendor created."', () => {
  it('shows once on arrival and stays while the admin is on the page', async () => {
    fakeBackend()
    renderAt({ pathname: '/vendors/5', state: created })
    await heading(5)
    await waitFor(() => expect(where()).toBe('/vendors/5 null'))
    expect(screen.getAllByText('Vendor created.')).toHaveLength(1)
  })

  it('is gone after Back then Forward', async () => {
    fakeBackend()
    renderAt(['/vendors', { pathname: '/vendors/5', state: created }])
    await heading(5)
    press('test-back')
    await screen.findByText('Vendor number 7')
    press('test-forward')
    await heading(5)
    expect(screen.queryByText('Vendor created.')).toBeNull()
  })

  it('is gone after going to another vendor and coming Back', async () => {
    fakeBackend()
    renderAt({ pathname: '/vendors/5', state: created })
    await heading(5)
    press('test-go-to-2')
    await heading(2)
    expect(screen.queryByText('Vendor created.')).toBeNull()
    press('test-back')
    await heading(5)
    expect(screen.queryByText('Vendor created.')).toBeNull()
  })

  // Any truthy value counts: Boolean('false') is true. Only the create page
  // sets this state (with created: true), so this is a note, not a bug.
  it('state {created: "false"} (text) still shows the message', async () => {
    fakeBackend()
    renderAt({ pathname: '/vendors/5', state: { created: 'false' } })
    await heading(5)
    expect(screen.getByRole('status')).toHaveTextContent('Vendor created.')
  })

  it.each([null, 'created', { created: false }, { created: 0 }])('state %j shows no message', async (state) => {
    fakeBackend()
    renderAt({ pathname: '/vendors/5', state })
    await heading(5)
    expect(screen.queryByText('Vendor created.')).toBeNull()
  })

  it('under StrictMode: shown once, the state is cleared, and only one history entry is replaced', async () => {
    fakeBackend()
    renderAt(['/vendors', { pathname: '/vendors/5', state: created }], { strict: true })
    await heading(5)
    await waitFor(() => expect(where()).toBe('/vendors/5 null'))
    expect(screen.getAllByRole('status')).toHaveLength(1)
    press('test-back')
    await screen.findByText('Vendor number 7')
    expect(where()).toBe('/vendors null')
  })

  it('only one role="status" while the vendor is loading', async () => {
    mockFetch(() => new Promise(() => {}))
    renderAt({ pathname: '/vendors/5', state: created })
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('Vendor created.')
  })
})

describe('QA detail: the way in from the list and the form', () => {
  it('list page 2 with filters -> vendor -> Back returns to the same page and filters', async () => {
    const user = userEvent.setup()
    const fetchMock = fakeBackend()
    renderAt('/vendors?page=2&category=IT&status=Active')
    await user.click(await screen.findByRole('link', { name: 'Vendor number 7' }))
    await heading(7)
    expect(where()).toBe('/vendors/7 null')
    press('test-back')
    await screen.findByRole('link', { name: 'Vendor number 7' })
    expect(where()).toBe('/vendors?page=2&category=IT&status=Active null')
    expect(Object.fromEntries(new URL(fetchMock.mock.calls.at(-1)[0]).searchParams)).toEqual({
      page: '2',
      category: 'IT',
      status: 'Active',
    })
    expect(screen.getByLabelText('Category')).toHaveValue('IT')
  })

  it('the list\'s name cell (class name-cell) still holds the link to the vendor', async () => {
    fakeBackend()
    renderAt('/vendors')
    const link = await screen.findByRole('link', { name: 'Vendor number 7' })
    expect(link.closest('td')).toHaveClass('name-cell')
    expect(link).toHaveAttribute('href', '/vendors/7')
    // Only the name cell has the class; the other cells of the row do not.
    const cells = [...link.closest('tr').querySelectorAll('td')]
    expect(cells.filter((cell) => cell.classList.contains('name-cell'))).toHaveLength(1)
  })

  it('saving the create form lands on the new vendor\'s page with "Vendor created."', async () => {
    const user = userEvent.setup()
    mockFetch((url, options = {}) => {
      if (options.method === 'POST') return Promise.resolve(jsonResponse(detail(21), 201))
      return Promise.resolve(jsonResponse(detail(21)))
    })
    renderAt('/vendors/new')
    const fields = {
      'Vendor name': 'Acme Traders',
      Email: 'contact@acme.co.in',
      Phone: '9876543210',
      'PAN number': 'ABCDE1234F',
      Address: '12 MG Road',
      City: 'Pune',
      Pincode: '411001',
    }
    // fireEvent.change fills a field in one step (user.type is key by key
    // and made this test slow enough to time out in the full run).
    for (const [label, value] of Object.entries(fields)) {
      fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } })
    }
    await user.selectOptions(screen.getByLabelText(/^Category/), 'Logistics')
    await user.upload(screen.getByLabelText(/^PAN card copy/), new File(['%PDF'], 'pan.pdf', { type: 'application/pdf' }))
    await user.click(screen.getByRole('button', { name: /^Save/ }))

    await screen.findByRole('heading', { level: 1, name: /Vendor number 21/ }, { timeout: 4000 })
    // React Router runs navigations as transitions, so the vendor can show
    // a moment before the history entry loses its state: wait for it.
    await waitFor(() => expect(where()).toBe('/vendors/21 null'))
    expect(screen.getByRole('status')).toHaveTextContent('Vendor created.')
  })
})
