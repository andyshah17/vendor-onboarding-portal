// QA round 2: the ErrorBoundary as the real App uses it (header + routes),
// triggered by a vendor row the table cannot draw.
// Updated in T8c: App now asks GET /me before showing any page, so the
// fake server answers /me as signed in, and the call counts below count
// only the list requests (not /me).
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import App from './App'
import { jsonResponse, listPage, mockFetch, vendor } from './test/fetchMock'

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function NavButtons() {
  const navigate = useNavigate()
  return (
    <>
      <button type="button" onClick={() => navigate('/vendors/new')}>
        test-go-new
      </button>
      <button type="button" onClick={() => navigate('/nowhere')}>
        test-go-missing
      </button>
      <button type="button" onClick={() => navigate(-1)}>
        test-back
      </button>
    </>
  )
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <App />
      <LocationDisplay />
      <NavButtons />
    </MemoryRouter>,
  )
}

const BOUNDARY = 'Something went wrong on this page.'
const currentUrl = () => screen.getByTestId('location').textContent

// GET /me answers "signed in as Angad"; every other request goes to `answer`.
function signedIn(answer) {
  return (url) => {
    if (url.endsWith('/me')) return Promise.resolve(jsonResponse({ username: 'Angad' }))
    return answer(url)
  }
}

// How many requests were for the vendor list (every one except /me).
const listCalls = (fetchMock) => fetchMock.mock.calls.filter(([url]) => !url.endsWith('/me')).length

// First list answer has a row whose name is an object (React cannot draw
// it); later answers are fine.
function crashThenFine() {
  let calls = 0
  return mockFetch(signedIn(() => {
    calls += 1
    const items = calls === 1 ? [vendor({ id: 1, name: { bad: true } })] : [vendor({ id: 2, name: 'Good row' })]
    return Promise.resolve(jsonResponse(listPage(items)))
  }))
}

describe('QA2 ErrorBoundary inside the App', () => {
  it('a crashing row shows the message; the header stays visible', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    crashThenFine()
    renderAt('/vendors')
    expect(await screen.findByText(BOUNDARY)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Vendor Onboarding Portal' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Vendors' })).toBeNull()
  })

  it('the crash is logged to the console for debugging', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    crashThenFine()
    renderAt('/vendors')
    await screen.findByText(BOUNDARY)
    expect(errors.mock.calls.some((args) => args[0] === 'Page crashed while rendering:')).toBe(true)
  })

  it('clicking "Go to the vendor list" while already on /vendors recovers the list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    const fetchMock = crashThenFine()
    renderAt('/vendors')
    await screen.findByText(BOUNDARY)
    await user.click(screen.getByRole('link', { name: 'Go to the vendor list' }))
    expect(await screen.findByText('Good row')).toBeInTheDocument()
    expect(screen.queryByText(BOUNDARY)).toBeNull()
    expect(listCalls(fetchMock)).toBe(2)
  })

  it('clicking the link from a filtered URL goes to the plain list and recovers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    crashThenFine()
    renderAt('/vendors?search=x&status=Active')
    await screen.findByText(BOUNDARY)
    await user.click(screen.getByRole('link', { name: 'Go to the vendor list' }))
    expect(await screen.findByText('Good row')).toBeInTheDocument()
    expect(currentUrl()).toBe('/vendors')
    expect(screen.getByLabelText('Search')).toHaveValue('')
  })

  it('the header link also recovers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    crashThenFine()
    renderAt('/vendors')
    await screen.findByText(BOUNDARY)
    await user.click(screen.getByRole('link', { name: 'Vendor Onboarding Portal' }))
    expect(await screen.findByText('Good row')).toBeInTheDocument()
  })

  it('navigating to another route clears the error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    crashThenFine()
    renderAt('/vendors')
    await screen.findByText(BOUNDARY)
    await user.click(screen.getByRole('button', { name: 'test-go-new' }))
    expect(screen.getByRole('heading', { name: 'Add vendor' })).toBeInTheDocument()
    expect(screen.queryByText(BOUNDARY)).toBeNull()

    await user.click(screen.getByRole('button', { name: 'test-go-missing' }))
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.queryByText(BOUNDARY)).toBeNull()
  })

  it('Back to the crashed page re-fetches and shows good data if the server now sends it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    crashThenFine()
    renderAt('/vendors')
    await screen.findByText(BOUNDARY)
    await user.click(screen.getByRole('button', { name: 'test-go-new' }))
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    expect(await screen.findByText('Good row')).toBeInTheDocument()
    expect(screen.queryByText(BOUNDARY)).toBeNull()
  })

  it('a row that keeps crashing shows the message again (no endless loop, no blank page)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    const fetchMock = mockFetch(
      signedIn(() => Promise.resolve(jsonResponse(listPage([vendor({ id: 1, name: { always: 'bad' } })])))),
    )
    renderAt('/vendors')
    await screen.findByText(BOUNDARY)
    await user.click(screen.getByRole('link', { name: 'Go to the vendor list' }))
    await waitFor(() => expect(listCalls(fetchMock)).toBe(2))
    expect(await screen.findByText(BOUNDARY)).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 200))
    expect(listCalls(fetchMock)).toBe(2)
    expect(screen.getByRole('link', { name: 'Vendor Onboarding Portal' })).toBeInTheDocument()
  })
})
