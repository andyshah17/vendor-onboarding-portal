import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'
import StatusBadge from './StatusBadge'

describe('StatusBadge', () => {
  it.each([
    ['Active', 'badge badge-active'],
    ['Inactive', 'badge badge-inactive'],
  ])('%s gets the classes %s', (status, classes) => {
    render(<StatusBadge status={status} />)
    expect(screen.getByText(status).className).toBe(classes)
  })

  it.each([null, undefined, 3, { a: 1 }])('a status of %j shows an empty grey badge', (status) => {
    const { container } = render(<StatusBadge status={status} />)
    const badge = container.querySelector('span')
    expect(badge.className).toBe('badge')
    expect(badge).toHaveTextContent('')
  })

  it('the list and the detail page show the same badge', async () => {
    const one = vendor({ id: 5, status: 'Inactive', documents: [] })
    mockFetch((url) => Promise.resolve(jsonResponse(url.endsWith('/vendors/5') ? one : listPage([one]))))

    const list = render(
      <MemoryRouter initialEntries={['/vendors']}>
        <AppRoutes />
      </MemoryRouter>,
    )
    // selector: the list also has an "Inactive" option in the status filter.
    const inList = (await screen.findByText('Inactive', { selector: 'span' })).outerHTML
    list.unmount()

    render(
      <MemoryRouter initialEntries={['/vendors/5']}>
        <AppRoutes />
      </MemoryRouter>,
    )
    const onDetail = (await screen.findByText('Inactive', { selector: 'span' })).outerHTML
    expect(onDetail).toBe(inList)
    expect(onDetail).toBe('<span class="badge badge-inactive">Inactive</span>')
  })
})
