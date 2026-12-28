// Tests for signing in and out in App (T8c): the start-up check, the
// redirects, the header and a session that ends mid-use.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import App from './App'
import { NETWORK_ERROR } from './api'
import { SESSION_ENDED_MESSAGE } from './pages/LoginPage'
import { jsonResponse, listPage, mockFetch } from './test/fetchMock'

// Shows the current address, so tests can check where the app went.
function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function renderAppAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <App />
      <LocationDisplay />
    </MemoryRouter>,
  )
}

const currentAddress = () => screen.getByTestId('location').textContent

const answer = (body, status = 200) => Promise.resolve(jsonResponse(body, status))
const noContent = () => Promise.resolve({ ok: true, status: 204, json: () => Promise.reject(new SyntaxError()) })

// A fake backend. `me` is who GET /me says is signed in (null: nobody);
// every other request answers an empty list unless `other` says else.
function fakeServer({ me = 'Angad', other = () => answer(listPage([])) } = {}) {
  return mockFetch((url, options) => {
    if (url.endsWith('/me')) return me ? answer({ username: me }) : answer({ error: 'Please sign in.' }, 401)
    if (url.endsWith('/logout')) return noContent()
    if (url.endsWith('/login')) return answer({ username: 'Angad' })
    return other(url, options)
  })
}

const requestedUrls = (fetchMock) => fetchMock.mock.calls.map(([url]) => url)

describe('App start-up', () => {
  it('shows "Loading…" until it knows who is signed in', () => {
    mockFetch(() => new Promise(() => {}))
    renderAppAt('/vendors')
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()
  })

  it('asks GET /me first and nothing else while waiting', () => {
    const fetchMock = mockFetch(() => new Promise(() => {}))
    renderAppAt('/vendors')
    expect(requestedUrls(fetchMock)).toEqual(['http://localhost:8000/me'])
  })

  it('when /me fails, shows the message and asks again on Try again', async () => {
    let failing = true
    mockFetch((url) => {
      if (url.endsWith('/me')) {
        return failing ? Promise.reject(new TypeError('Failed to fetch')) : answer({ username: 'Angad' })
      }
      return answer(listPage([]))
    })
    renderAppAt('/vendors')
    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR)

    failing = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
  })
})

describe('App when signed out', () => {
  it('sends any address to /login, keeping it (with its search) in next', async () => {
    const fetchMock = fakeServer({ me: null })
    renderAppAt('/vendors?page=2&search=acme')
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(currentAddress()).toBe('/login?next=%2Fvendors%3Fpage%3D2%26search%3Dacme')
    // The vendor list never asked for data.
    expect(requestedUrls(fetchMock)).toEqual(['http://localhost:8000/me'])
  })

  it('shows /login itself with no next', async () => {
    fakeServer({ me: null })
    renderAppAt('/login')
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(currentAddress()).toBe('/login')
  })

  it('shows no section links and no name on the sign-in page', async () => {
    fakeServer({ me: null })
    renderAppAt('/vendors')
    await screen.findByRole('heading', { name: 'Sign in' })
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()
    expect(screen.queryByText(/Signed in as/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull()
  })

  it('after signing in, goes to the page in next and shows the header', async () => {
    fakeServer({ me: null })
    renderAppAt('/audit-log')
    await screen.findByRole('heading', { name: 'Sign in' })

    await userEvent.type(screen.getByLabelText('Username'), 'angad')
    await userEvent.type(screen.getByLabelText('Password'), 'secret')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Audit log' })).toBeInTheDocument()
    expect(currentAddress()).toBe('/audit-log')
    expect(screen.getByText('Signed in as Angad')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
  })

  it('after signing in with no next, goes to the vendor list', async () => {
    fakeServer({ me: null })
    renderAppAt('/login')
    await userEvent.type(await screen.findByLabelText('Username'), 'Angad')
    await userEvent.type(screen.getByLabelText('Password'), 'secret')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
    expect(currentAddress()).toBe('/vendors')
  })
})

describe('App when signed in', () => {
  it('/login goes to the vendor list', async () => {
    fakeServer()
    renderAppAt('/login')
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
    expect(currentAddress()).toBe('/vendors')
  })

  it('/login?next= goes to that page when it is inside the app', async () => {
    fakeServer()
    renderAppAt('/login?next=%2Faudit-log')
    expect(await screen.findByRole('heading', { name: 'Audit log' })).toBeInTheDocument()
    expect(currentAddress()).toBe('/audit-log')
  })

  it.each(['//evil.example', '/\\evil', 'https://evil.example', 'javascript:alert(1)'])(
    '/login?next=%s goes to the vendor list instead',
    async (next) => {
      fakeServer()
      renderAppAt(`/login?${new URLSearchParams({ next })}`)
      await screen.findByText('No vendors found.')
      expect(currentAddress()).toBe('/vendors')
    },
  )

  it('shows "Signed in as" with the name and a Log out button', async () => {
    fakeServer({ me: 'Angad' })
    renderAppAt('/vendors')
    await screen.findByText('No vendors found.')
    const header = screen.getByRole('banner')
    expect(within(header).getByText('Signed in as Angad')).toBeInTheDocument()
    expect(within(header).getByRole('button', { name: 'Log out' })).toBeInTheDocument()
  })

  it('Log out calls POST /logout and goes to the plain sign-in page', async () => {
    const fetchMock = fakeServer()
    renderAppAt('/vendors?page=2')
    await screen.findByText('No vendors found.')

    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(currentAddress()).toBe('/login')
    const logoutCall = fetchMock.mock.calls.find(([url]) => url.endsWith('/logout'))
    expect(logoutCall[1].method).toBe('POST')
    expect(screen.queryByText(/Signed in as/)).toBeNull()
    expect(screen.queryByText(SESSION_ENDED_MESSAGE)).toBeNull()
  })

  it('Log out still goes to the sign-in page when the server cannot be reached', async () => {
    mockFetch((url) => {
      if (url.endsWith('/me')) return answer({ username: 'Angad' })
      if (url.endsWith('/logout')) return Promise.reject(new TypeError('Failed to fetch'))
      return answer(listPage([]))
    })
    renderAppAt('/vendors')
    await screen.findByText('No vendors found.')
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(currentAddress()).toBe('/login')
  })

  it('Log out shows "Logging out…" and is locked while waiting', async () => {
    const fetchMock = mockFetch((url) => {
      if (url.endsWith('/me')) return answer({ username: 'Angad' })
      if (url.endsWith('/logout')) return new Promise(() => {})
      return answer(listPage([]))
    })
    renderAppAt('/vendors')
    await screen.findByText('No vendors found.')
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    const button = screen.getByRole('button', { name: 'Logging out…' })
    expect(button).toBeDisabled()
    await userEvent.click(button)
    expect(requestedUrls(fetchMock).filter((url) => url.endsWith('/logout'))).toHaveLength(1)
  })
})

describe('App when the session ends mid-use', () => {
  it('a 401 from a page goes to /login with next, and says the session ended', async () => {
    let expired = false
    fakeServer({ other: () => (expired ? answer({ error: 'Please sign in.' }, 401) : answer(listPage([]))) })
    renderAppAt('/vendors')
    await screen.findByText('No vendors found.')

    // The session runs out; the next request (opening the audit log) is 401.
    expired = true
    await userEvent.click(screen.getByRole('link', { name: 'Audit log' }))

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(currentAddress()).toBe('/login?next=%2Faudit-log')
    expect(screen.getByRole('status')).toHaveTextContent(SESSION_ENDED_MESSAGE)
    expect(screen.queryByText(/Signed in as/)).toBeNull()
  })

  it('signing in again goes back to that page, and the message is gone', async () => {
    let expired = false
    fakeServer({ other: () => (expired ? answer({ error: 'Please sign in.' }, 401) : answer(listPage([]))) })
    renderAppAt('/vendors')
    await screen.findByText('No vendors found.')
    expired = true
    await userEvent.click(screen.getByRole('link', { name: 'Audit log' }))
    await screen.findByRole('heading', { name: 'Sign in' })

    expired = false
    await userEvent.type(screen.getByLabelText('Username'), 'Angad')
    await userEvent.type(screen.getByLabelText('Password'), 'secret')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByText('No changes recorded yet.')).toBeInTheDocument()
    expect(currentAddress()).toBe('/audit-log')
    expect(screen.queryByText(SESSION_ENDED_MESSAGE)).toBeNull()
  })

  it('after Log out, a late 401 does not show "session ended"', async () => {
    // The list's answer is held back until after Log out, then is a 401.
    let answerList
    mockFetch((url) => {
      if (url.endsWith('/me')) return answer({ username: 'Angad' })
      if (url.endsWith('/logout')) return noContent()
      return new Promise((resolve) => {
        answerList = resolve
      })
    })
    renderAppAt('/vendors')
    await userEvent.click(await screen.findByRole('button', { name: 'Log out' }))
    await screen.findByRole('heading', { name: 'Sign in' })

    answerList(jsonResponse({ error: 'Please sign in.' }, 401))
    await waitFor(() => expect(currentAddress()).toBe('/login'))
    expect(screen.queryByText(SESSION_ENDED_MESSAGE)).toBeNull()
  })
})
