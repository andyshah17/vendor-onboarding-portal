// QA (T6d): StatusBadge moved out of the list and detail pages into its own
// file. Both pages must still draw the same badge, and the list's name
// cell must still link to the vendor.
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'
import StatusBadge from './StatusBadge'

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

// The badge exactly as the list page and the detail page draw it.
async function badgeHtmlOnList(status) {
  mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor({ id: 3, name: 'Acme Traders', status })]))))
  const { unmount } = renderAt('/vendors')
  const link = await screen.findByRole('link', { name: 'Acme Traders' })
  const html = link.closest('tr').querySelector('.badge').outerHTML
  unmount()
  return html
}

async function badgeHtmlOnDetail(status) {
  mockFetch(() => Promise.resolve(jsonResponse({ ...vendor({ id: 3, name: 'Acme Traders', status }), documents: [] })))
  const { unmount } = renderAt('/vendors/3')
  const heading = await screen.findByRole('heading', { name: /Acme Traders/ })
  const html = heading.querySelector('.badge').outerHTML
  unmount()
  return html
}

describe('QA StatusBadge on the list and the detail page', () => {
  it.each([
    ['Active', '<span class="badge badge-active">Active</span>'],
    ['Inactive', '<span class="badge badge-inactive">Inactive</span>'],
    [null, '<span class="badge"></span>'],
    [42, '<span class="badge"></span>'],
  ])('status %j: the same badge HTML on both pages', async (status, expected) => {
    expect(await badgeHtmlOnList(status)).toBe(expected)
    expect(await badgeHtmlOnDetail(status)).toBe(expected)
  })

  it('a status with HTML in it is shown as text, not markup', () => {
    render(<StatusBadge status="<img src=x onerror=alert(1)>" />)
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
  })

  it('the list name cell still links to /vendors/{id} and shows the badge in the same row', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([vendor({ id: 3, name: 'Acme Traders', status: 'Inactive' })]))))
    renderAt('/vendors')
    const link = await screen.findByRole('link', { name: 'Acme Traders' })
    expect(link).toHaveAttribute('href', '/vendors/3')
    expect(within(link.closest('tr')).getByText('Inactive')).toHaveClass('badge', 'badge-inactive')
  })
})
