// QA (T8c): signing in and out in the whole App: redirect loops, Back
// after Log out, a session that ends mid-edit, double submits and odd
// names.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import App from './App'
import { SESSION_ENDED_MESSAGE } from './pages/LoginPage'
import { jsonResponse, listPage, mockFetch, vendor } from './test/fetchMock'

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function BackButton() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => navigate(-1)}>
      test-back
    </button>
  )
}

function renderApp(entries, initialIndex = entries.length - 1) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={initialIndex}>
      <App />
      <LocationDisplay />
      <BackButton />
    </MemoryRouter>,
  )
}

const currentAddress = () => screen.getByTestId('location').textContent
const answer = (body, status = 200) => Promise.resolve(jsonResponse(body, status))
const noContent = () => Promise.resolve({ ok: true, status: 204, json: () => Promise.reject(new SyntaxError()) })
const requestedUrls = (fetchMock) => fetchMock.mock.calls.map(([url]) => url)

// A fake backend. `me`: who GET /me says is signed in (null: nobody).
// `other` answers every request that is not /me, /login or /logout.
function fakeServer({ me = 'Angad', other = () => answer(listPage([])) } = {}) {
  return mockFetch((url, options) => {
    if (url.endsWith('/me')) return me ? answer({ username: me }) : answer({ error: 'Please sign in.' }, 401)
    if (url.endsWith('/logout')) return noContent()
    if (url.endsWith('/login')) return answer({ username: 'Angad' })
    return other(url, options)
  })
}

async function signIn() {
  await userEvent.type(await screen.findByLabelText('Username'), 'angad')
  await userEvent.type(screen.getByLabelText('Password'), 'secret')
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('QA redirects after signing in', () => {
  it.each([
    '/login?next=%2Flogin',
    '/login?next=%2Flogin%3Fnext%3D%252Flogin',
    `/login?${new URLSearchParams({ next: '/login?next=//evil.example' })}`,
    '/login?next=%2F%2Fevil.example',
    '/login?next=%2F%5Cevil.example',
    '/login?next=%2F%09%2Fevil.example',
  ])('signed in at %s ends on the vendor list, with no loop', async (url) => {
    const fetchMock = fakeServer()
    renderApp([url])
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
    expect(currentAddress()).toBe('/vendors')
    // One /me check only: the redirects did not restart the app.
    expect(requestedUrls(fetchMock).filter((u) => u.endsWith('/me'))).toHaveLength(1)
  })

  it('signing in from a link with next=//evil.example lands on the vendor list', async () => {
    fakeServer({ me: null })
    renderApp([`/login?${new URLSearchParams({ next: '//evil.example' })}`])
    await signIn()
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
    expect(currentAddress()).toBe('/vendors')
  })

  it('signed out at /login?next=/login, signing in still ends on the list', async () => {
    fakeServer({ me: null })
    renderApp(['/login?next=%2Flogin'])
    await signIn()
    expect(await screen.findByText('No vendors found.')).toBeInTheDocument()
    expect(currentAddress()).toBe('/vendors')
  })

  it('the header shows the name the server sent, not the one typed', async () => {
    fakeServer({ me: null })
    renderApp(['/login'])
    await signIn()
    expect(await screen.findByText('Signed in as Angad')).toBeInTheDocument()
  })
})

describe('QA Log out and Back', () => {
  it('Back after Log out shows the sign-in page and asks the server for nothing more', async () => {
    const fetchMock = fakeServer({
      other: (url) => (url.includes('/vendors/5') ? answer(vendor({ id: 5, documents: [] })) : answer(listPage([]))),
    })
    renderApp(['/vendors', '/vendors/5'])
    await screen.findByRole('heading', { name: /Vendor 5/ })

    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    await screen.findByRole('heading', { name: 'Sign in' })
    const callsAfterLogout = fetchMock.mock.calls.length

    // After Log out the app sends every address to the plain /login (by
    // design, see SessionGate in App.jsx), so Back lands there too.
    await userEvent.click(screen.getByRole('button', { name: 'test-back' }))
    await waitFor(() => expect(currentAddress()).toBe('/login'))
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByText('No vendors found.')).toBeNull()
    expect(fetchMock.mock.calls.length).toBe(callsAfterLogout)
  })

  it('Log out while the list is still loading: its late answer changes nothing', async () => {
    let answerList
    mockFetch((url) => {
      if (url.endsWith('/me')) return answer({ username: 'Angad' })
      if (url.endsWith('/logout')) return noContent()
      return new Promise((resolve) => {
        answerList = resolve
      })
    })
    renderApp(['/vendors'])
    await userEvent.click(await screen.findByRole('button', { name: 'Log out' }))
    await screen.findByRole('heading', { name: 'Sign in' })

    answerList(jsonResponse(listPage([vendor({ id: 9, name: 'Late row' })])))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(currentAddress()).toBe('/login')
    expect(screen.queryByText('Late row')).toBeNull()
  })

  it('a name with HTML in it is shown as plain text in the header', async () => {
    fakeServer({ me: '<b>boss</b>' })
    renderApp(['/vendors'])
    const header = screen.getByRole('banner')
    expect(await within(header).findByText('Signed in as <b>boss</b>')).toBeInTheDocument()
    expect(header.querySelector('b')).toBeNull()
  })
})

describe('QA the sign-in page', () => {
  it('pressing Enter twice quickly sends one sign-in request', async () => {
    let finish
    const fetchMock = mockFetch((url) => {
      if (url.endsWith('/me')) return answer({ error: 'Please sign in.' }, 401)
      return new Promise((resolve) => {
        finish = resolve
      })
    })
    renderApp(['/login'])
    await userEvent.type(await screen.findByLabelText('Username'), 'angad')
    await userEvent.type(screen.getByLabelText('Password'), 'secret{Enter}{Enter}')
    expect(requestedUrls(fetchMock).filter((u) => u.endsWith('/login'))).toHaveLength(1)
    finish(jsonResponse({ username: 'Angad' }))
    expect(await screen.findByText('Signed in as Angad')).toBeInTheDocument()
  })

  it('a wrong password does not say the session ended', async () => {
    mockFetch((url) => {
      if (url.endsWith('/me')) return answer({ error: 'Please sign in.' }, 401)
      return answer({ error: 'Wrong username or password.' }, 401)
    })
    renderApp(['/login'])
    await signIn()
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong username or password.')
    expect(screen.queryByText(SESSION_ENDED_MESSAGE)).toBeNull()
    expect(currentAddress()).toBe('/login')
  })
})

describe('QA the session ends mid-edit', () => {
  const stored = vendor({
    id: 5,
    name: 'Acme Traders',
    email: 'contact@acme.co.in',
    phone: '9876543210',
    pan_number: 'ABCDE1234F',
    gst_number: null,
    category: 'Logistics',
    address: '12 MG Road',
    city: 'Pune',
    pincode: '411001',
    documents: [{ id: 11, doc_type: 'PAN_CARD', uploaded_at: '2026-12-20T09:00:00' }],
  })

  it('Save answered 401 goes to sign in with next = the edit page, then back to it', async () => {
    let expired = false
    const fetchMock = fakeServer({
      other: (url, options = {}) => {
        if (options.method === 'PUT') return answer({ error: 'Please sign in.' }, 401)
        return expired ? answer({ error: 'Please sign in.' }, 401) : answer(stored)
      },
    })
    renderApp(['/vendors/5/edit'])
    await screen.findByRole('heading', { name: 'Edit vendor' })

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(currentAddress()).toBe('/login?next=%2Fvendors%2F5%2Fedit')
    expect(screen.getByRole('status')).toHaveTextContent(SESSION_ENDED_MESSAGE)
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'PUT')).toHaveLength(1)

    expired = false
    await signIn()
    expect(await screen.findByRole('heading', { name: 'Edit vendor' })).toBeInTheDocument()
    expect(currentAddress()).toBe('/vendors/5/edit')
  })
})
