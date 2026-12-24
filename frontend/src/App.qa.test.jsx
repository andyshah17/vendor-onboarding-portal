// QA (T8b): the header nav marks the right section on every kind of
// address, and the new route does not swallow other paths.
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import App from './App'
import { jsonResponse, listPage, mockFetch } from './test/fetchMock'

function renderAppAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <App />
    </MemoryRouter>,
  )
}

// Every request answers with an empty list (enough for both list pages).
function answerEmptyLists() {
  mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
}

const navLink = (name) => within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name })

describe('QA header navigation', () => {
  it.each(['/audit-log/', '/audit-log?page=2'])('marks "Audit log" on %s', async (url) => {
    answerEmptyLists()
    renderAppAt(url)
    await screen.findByRole('heading', { name: 'Audit log' })
    expect(navLink('Audit log')).toHaveAttribute('aria-current', 'page')
    expect(navLink('Vendors')).not.toHaveAttribute('aria-current')
  })

  it('marks "Vendors" on the create form', () => {
    answerEmptyLists()
    renderAppAt('/vendors/new')
    expect(navLink('Vendors')).toHaveAttribute('aria-current', 'page')
    expect(navLink('Audit log')).not.toHaveAttribute('aria-current')
  })

  it.each(['/audit-logs', '/audit'])('%s is Page not found, with nothing marked', (url) => {
    answerEmptyLists()
    renderAppAt(url)
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(navLink('Vendors')).not.toHaveAttribute('aria-current')
    expect(navLink('Audit log')).not.toHaveAttribute('aria-current')
  })

  // NavLink marks every address under a section, also one that does not
  // exist, the same way /vendors/5/oops keeps "Vendors" marked. Recorded
  // here as the current behaviour (reported to the tech lead as a note).
  it('/audit-log/5 is Page not found, still marked as the audit log section', () => {
    answerEmptyLists()
    renderAppAt('/audit-log/5')
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(navLink('Audit log')).toHaveAttribute('aria-current', 'page')
  })

  it('keeps the site title linking to the vendor list', () => {
    answerEmptyLists()
    renderAppAt('/audit-log')
    expect(screen.getByRole('link', { name: 'Vendor Onboarding Portal' })).toHaveAttribute('href', '/vendors')
  })
})
