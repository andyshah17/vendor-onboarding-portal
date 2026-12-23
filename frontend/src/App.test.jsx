import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from './App'
import { jsonResponse, listPage, mockFetch, vendor } from './test/fetchMock'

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

  it('an unknown path shows Page not found', () => {
    renderAt('/nowhere')
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })
})
