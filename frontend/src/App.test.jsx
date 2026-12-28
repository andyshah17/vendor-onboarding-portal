import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import App, { AppRoutes } from './App'
import { auditEntry, jsonResponse, listPage, mockFetch, vendor } from './test/fetchMock'

// A fetch mock for a signed-in admin: GET /me answers "Angad", every
// other request goes to `answer` (App asks /me before showing a page).
function signedIn(answer) {
  return (url, options) => {
    if (url.endsWith('/me')) return Promise.resolve(jsonResponse({ username: 'Angad' }))
    return answer(url, options)
  }
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

describe('routes', () => {
  it('"/" redirects to the vendor list', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    renderAt('/')
    expect(await screen.findByRole('heading', { name: 'Vendors' })).toBeInTheDocument()
  })

  it('/vendors/new shows the create form, not a vendor called "new"', () => {
    renderAt('/vendors/new')
    expect(screen.getByRole('heading', { name: 'Add vendor' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })

  it('/vendors/:id shows the detail page for that vendor', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(vendor({ id: 5, name: 'Acme Traders', documents: [] }))))
    renderAt('/vendors/5')
    expect(await screen.findByRole('heading', { name: /Acme Traders/ })).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/vendors/5')
  })

  it('/vendors/:id says "Vendor created." only when the create page sent it there', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(vendor({ id: 7, documents: [] }))))
    const { unmount } = render(
      <MemoryRouter initialEntries={[{ pathname: '/vendors/7', state: { created: true } }]}>
        <AppRoutes />
      </MemoryRouter>,
    )
    expect(screen.getByRole('status')).toHaveTextContent('Vendor created.')
    await screen.findByRole('heading', { name: /Vendor 7/ })
    unmount()
    renderAt('/vendors/7')
    await screen.findByRole('heading', { name: /Vendor 7/ })
    expect(screen.queryByText('Vendor created.')).toBeNull()
  })

  it('/audit-log shows the audit log page', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([auditEntry({ vendor_name: 'Logged Co' })]))))
    renderAt('/audit-log')
    expect(screen.getByRole('heading', { name: 'Audit log' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Logged Co' })).toBeInTheDocument()
  })

  it('an unknown path shows Page not found', () => {
    renderAt('/nowhere')
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })
})

describe('header navigation', () => {
  // The whole app with its header, starting at `url`.
  function renderAppAt(url) {
    return render(
      <MemoryRouter initialEntries={[url]}>
        <App />
      </MemoryRouter>,
    )
  }

  // Signed in as Angad (GET /me), and every other answer is an empty
  // list: enough for the list and the audit log.
  function answerEmptyLists() {
    mockFetch(signedIn(() => Promise.resolve(jsonResponse(listPage([])))))
  }

  const mainNav = () => screen.getByRole('navigation', { name: 'Main' })

  it('links to the vendor list and the audit log', async () => {
    answerEmptyLists()
    renderAppAt('/vendors')
    await screen.findByText('No vendors found.')

    const links = within(mainNav()).getAllByRole('link')
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Vendors', '/vendors'],
      ['Audit log', '/audit-log'],
    ])
  })

  it('marks "Audit log" as the current page on the audit log', async () => {
    answerEmptyLists()
    renderAppAt('/audit-log')
    await screen.findByText('No changes recorded yet.')

    expect(within(mainNav()).getByRole('link', { name: 'Audit log' })).toHaveAttribute('aria-current', 'page')
    expect(within(mainNav()).getByRole('link', { name: 'Vendors' })).not.toHaveAttribute('aria-current')
  })

  it('marks "Vendors" on the list and on a vendor page', async () => {
    answerEmptyLists()
    const { unmount } = renderAppAt('/vendors')
    await screen.findByText('No vendors found.')
    expect(within(mainNav()).getByRole('link', { name: 'Vendors' })).toHaveAttribute('aria-current', 'page')
    expect(within(mainNav()).getByRole('link', { name: 'Audit log' })).not.toHaveAttribute('aria-current')
    unmount()

    mockFetch(signedIn(() => Promise.resolve(jsonResponse(vendor({ id: 5, documents: [] })))))
    renderAppAt('/vendors/5')
    await screen.findByRole('heading', { name: /Vendor 5/ })
    expect(within(mainNav()).getByRole('link', { name: 'Vendors' })).toHaveAttribute('aria-current', 'page')
  })

  it('clicking "Audit log" opens the audit log', async () => {
    answerEmptyLists()
    renderAppAt('/vendors')
    await screen.findByText('No vendors found.')

    await userEvent.click(within(mainNav()).getByRole('link', { name: 'Audit log' }))
    expect(screen.getByRole('heading', { name: 'Audit log' })).toBeInTheDocument()
    expect(await screen.findByText('No changes recorded yet.')).toBeInTheDocument()
  })
})
