// QA tests for T6f on the list page: the once-only "Vendor deleted." and
// "This vendor was already deleted." messages that arrive as router state.
// The backend is faked with fetchMock; no server needed.
// Every test fails if React logs an error or warning (console.error).
import { StrictMode } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { SEARCH_DELAY_MS } from './VendorListPage'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The list always answers one vendor, "Still here".
function fakeList() {
  return mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor({ id: 3, name: 'Still here' })]))))
}

// Shows the current address exactly as the router holds it, and its state.
function LocationDisplay({ onLocation }) {
  const location = useLocation()
  onLocation?.(location)
  return (
    <>
      <div data-testid="url">{location.pathname + location.search}</div>
      <div data-testid="state">{JSON.stringify(location.state)}</div>
    </>
  )
}

// Back and Forward, plus a plain link to the list (an "outside" navigation).
function TestControls() {
  const navigate = useNavigate()
  return (
    <>
      <button type="button" onClick={() => navigate(-1)}>
        test-back
      </button>
      <button type="button" onClick={() => navigate(1)}>
        test-forward
      </button>
      <Link to="/vendors?status=Active">test-link-active</Link>
    </>
  )
}

// The list as the detail page opens it after a delete. `before` is the
// history entry in front of it.
function renderAfterDelete(search, state, { before = '/vendors/new', strict = false, onLocation } = {}) {
  const tree = (
    <MemoryRouter initialEntries={[before, { pathname: '/vendors', search, state }]} initialIndex={1}>
      <AppRoutes />
      <LocationDisplay onLocation={onLocation} />
      <TestControls />
    </MemoryRouter>
  )
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree)
}

const url = () => screen.getByTestId('url').textContent
const state = () => screen.getByTestId('state').textContent

let consoleError
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error')
})
afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled()
})

describe('QA T6f list: the address stays exactly as it arrived', () => {
  // Different ways the same search can be written in a URL; the replace
  // must keep each one character for character.
  const searches = [
    ['%20 for a space', '?search=a%20b', 'a b'],
    ['+ for a space', '?search=a+b', 'a b'],
    ['an encoded accent', '?search=caf%C3%A9', 'café'],
    ['an encoded % sign', '?search=50%25', '50%'],
    ['page, search and category', '?page=2&search=a%20b&category=IT', 'a b'],
  ]
  for (const [label, search, boxValue] of searches) {
    it(`${label}: URL unchanged, state cleared, message and search box kept, one fetch`, async () => {
      const fetchMock = fakeList()
      renderAfterDelete(search, { deleted: true })
      await screen.findByText('Still here')
      await waitFor(() => expect(state()).toBe('null'))
      expect(url()).toBe(`/vendors${search}`)
      expect(screen.getByLabelText('Search')).toHaveValue(boxValue)
      expect(screen.getByText('Vendor deleted.')).toBeInTheDocument()

      // Past the search pause: nothing new is searched or navigated.
      await act(() => sleep(SEARCH_DELAY_MS + 100))
      expect(url()).toBe(`/vendors${search}`)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(screen.getByText('Vendor deleted.')).toBeInTheDocument()
    })
  }
})

describe('QA T6f list: once only', () => {
  it('shows the message exactly once (one status element with it)', async () => {
    fakeList()
    renderAfterDelete('', { deleted: true })
    await screen.findByText('Still here')
    expect(screen.getAllByText('Vendor deleted.')).toHaveLength(1)
  })

  it('a refresh of the entry after the replace shows no message', async () => {
    fakeList()
    let latest
    const { unmount } = renderAfterDelete('?search=a%20b', { deleted: true }, { onLocation: (l) => (latest = l) })
    await screen.findByText('Still here')
    await waitFor(() => expect(state()).toBe('null'))
    unmount()

    render(
      <MemoryRouter initialEntries={[latest]}>
        <AppRoutes />
      </MemoryRouter>,
    )
    await screen.findByText('Still here')
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
  })

  it('a state with both flags says "Vendor deleted." (one message, not two)', async () => {
    fakeList()
    renderAfterDelete('', { deleted: true, alreadyDeleted: true })
    await screen.findByText('Still here')
    expect(screen.getByText('Vendor deleted.')).toBeInTheDocument()
    expect(screen.queryByText('This vendor was already deleted.')).toBeNull()
  })

  for (const [label, odd] of [
    ['deleted: false', { deleted: false }],
    ['a string state', 'deleted'],
    ['an unrelated flag', { created: true }],
  ]) {
    it(`no message for ${label}`, async () => {
      fakeList()
      renderAfterDelete('', odd)
      await screen.findByText('Still here')
      expect(screen.queryByText('Vendor deleted.')).toBeNull()
      expect(screen.queryByText('This vendor was already deleted.')).toBeNull()
    })
  }
})

describe('QA T6f list: when the message goes away', () => {
  it('Back to another entry with the same URL hides it, with no extra fetch and the search box kept', async () => {
    const user = userEvent.setup()
    const fetchMock = fakeList()
    renderAfterDelete('?search=a%20b', { deleted: true }, { before: '/vendors?search=a%20b' })
    await screen.findByText('Still here')
    await waitFor(() => expect(state()).toBe('null'))

    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await waitFor(() => expect(screen.queryByText('Vendor deleted.')).toBeNull())
    expect(url()).toBe('/vendors?search=a%20b')
    expect(screen.getByLabelText('Search')).toHaveValue('a b')
    await act(() => sleep(SEARCH_DELAY_MS + 100))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('Forward again after that Back does not bring the message back', async () => {
    const user = userEvent.setup()
    fakeList()
    renderAfterDelete('', { alreadyDeleted: true }, { before: '/vendors?category=IT' })
    await screen.findByText('This vendor was already deleted.')
    await waitFor(() => expect(state()).toBe('null'))
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await waitFor(() => expect(url()).toBe('/vendors?category=IT'))
    await user.click(screen.getByRole('button', { name: 'test-forward' }))
    await waitFor(() => expect(url()).toBe('/vendors'))
    await screen.findByText('Still here')
    expect(screen.queryByText('This vendor was already deleted.')).toBeNull()
  })

  it('a link to another list address hides it', async () => {
    const user = userEvent.setup()
    fakeList()
    renderAfterDelete('', { deleted: true })
    await screen.findByText('Vendor deleted.')
    await user.click(screen.getByRole('link', { name: 'test-link-active' }))
    await waitFor(() => expect(url()).toBe('/vendors?status=Active'))
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
  })

  it("the page's own search keeps it (typing is not an outside navigation)", async () => {
    const user = userEvent.setup()
    fakeList()
    renderAfterDelete('', { deleted: true })
    await screen.findByText('Vendor deleted.')
    await user.type(screen.getByLabelText('Search'), 'acme')
    await waitFor(() => expect(url()).toBe('/vendors?search=acme'))
    expect(screen.getByText('Vendor deleted.')).toBeInTheDocument()
  })
})

describe('QA T6f list: StrictMode (as in main.jsx)', () => {
  for (const [label, search] of [
    ['no query', ''],
    ['an encoded search', '?search=a%20b&category=IT'],
  ]) {
    it(`${label}: the message stays, shown once, the state is cleared, the URL kept`, async () => {
      fakeList()
      renderAfterDelete(search, { deleted: true }, { strict: true })
      await screen.findByText('Still here')
      await waitFor(() => expect(state()).toBe('null'))
      await act(() => sleep(SEARCH_DELAY_MS + 100))
      expect(url()).toBe(`/vendors${search}`)
      expect(screen.getAllByText('Vendor deleted.')).toHaveLength(1)
    })
  }

  it('Back from the list after a delete goes to the entry before it, in one step', async () => {
    const user = userEvent.setup()
    fakeList()
    renderAfterDelete('', { deleted: true }, { strict: true, before: '/vendors/new' })
    await screen.findByText('Still here')
    await waitFor(() => expect(state()).toBe('null'))
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await waitFor(() => expect(url()).toBe('/vendors/new'))
  })
})
