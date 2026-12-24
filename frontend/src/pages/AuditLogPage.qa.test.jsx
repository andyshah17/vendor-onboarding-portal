// QA (T8b): the audit log page with tricky text, recovery from errors and
// paging that the developer's tests do not cover.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { auditEntry, jsonResponse, listPage, mockFetch } from '../test/fetchMock'

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AppRoutes />
      <LocationDisplay />
    </MemoryRouter>,
  )
}

const currentUrl = () => screen.getByTestId('location').textContent

function auditPage(items, options = {}) {
  return listPage(items, { pageSize: 20, ...options })
}

function answerWith(body) {
  return mockFetch(() => Promise.resolve(jsonResponse(body)))
}

const update = (changes, overrides = {}) => auditEntry({ action: 'UPDATE', changes, ...overrides })

// The text of each line in the Changes cell of the first body row.
async function changeLines() {
  const rows = await screen.findAllByRole('row')
  const cells = within(rows[1]).getAllByRole('cell')
  return within(cells[4])
    .getAllByRole('listitem')
    .map((item) => item.textContent)
}

describe('QA AuditLogPage: text is shown as text', () => {
  it('shows HTML in the vendor name, who and values as plain text', async () => {
    const trap = '<img src=x onerror="window.hacked=1">'
    answerWith(
      auditPage([
        update(
          { fields: { city: { old: trap, new: '<script>alert(1)</script>' } }, documents: { '<i>X</i>': 'added' } },
          { vendor_name: trap, changed_by: '<b>root</b>' },
        ),
      ]),
    )
    const { container } = renderAt('/audit-log')

    expect(await screen.findByRole('link', { name: trap })).toBeInTheDocument()
    expect(screen.getByText('<b>root</b>')).toBeInTheDocument()
    expect(await changeLines()).toEqual([`City: ${trap} → <script>alert(1)</script>`, '<i>X</i> added'])
    expect(container.querySelector('img, script, b, i')).toBeNull()
    expect(window.hacked).toBeUndefined()
  })

  it('shows Unicode and emoji values unchanged', async () => {
    answerWith(auditPage([update({ fields: { name: { old: 'Café Śrī', new: 'पुणे 😀 Traders' } } })]))
    renderAt('/audit-log')
    expect(await changeLines()).toEqual(['Vendor name: Café Śrī → पुणे 😀 Traders'])
  })

  it('shows a 100-character name and a 255-character address in full', async () => {
    const name = 'N'.repeat(100)
    const address = 'A'.repeat(255)
    answerWith(
      auditPage([update({ fields: { name: { old: 'x', new: name }, address: { old: null, new: address } } })]),
    )
    renderAt('/audit-log')
    expect(await changeLines()).toEqual([`Vendor name: x → ${name}`, `Address: (empty) → ${address}`])
  })

  it('shows a dash for an edit whose changes are empty objects', async () => {
    answerWith(auditPage([update({ fields: {}, documents: {} })]))
    renderAt('/audit-log')
    const rows = await screen.findAllByRole('row')
    expect(within(rows[1]).getAllByRole('cell')[4]).toHaveTextContent('—')
  })

  it('shows every document action the backend writes', async () => {
    answerWith(
      auditPage([
        update({ documents: { PAN_CARD: 'replaced', GST_CERTIFICATE: 'removed', CANCELLED_CHEQUE: 'added' } }),
      ]),
    )
    renderAt('/audit-log')
    expect(await changeLines()).toEqual(['PAN card replaced', 'GST certificate removed', 'Cancelled cheque added'])
  })

  it('shows a time it cannot read as it came, without crashing', async () => {
    answerWith(auditPage([auditEntry({ changed_at: 'yesterday' }), auditEntry({ changed_at: '' })]))
    renderAt('/audit-log')
    const rows = await screen.findAllByRole('row')
    expect(within(rows[1]).getAllByRole('cell')[0]).toHaveTextContent('yesterday')
    expect(within(rows[2]).getAllByRole('cell')[0].textContent).toBe('')
  })

  it('links a vendor with a very large id to its page', async () => {
    answerWith(auditPage([auditEntry({ vendor_id: 4294967295, vendor_name: 'Big Id Co' })]))
    renderAt('/audit-log')
    expect(await screen.findByRole('link', { name: 'Big Id Co' })).toHaveAttribute('href', '/vendors/4294967295')
  })
})

describe('QA AuditLogPage: getting out of an error', () => {
  it('"Go to page 1" after a bad page loads the log and the error goes away', async () => {
    mockFetch((url) =>
      Promise.resolve(
        url.includes('page=')
          ? jsonResponse({ errors: { page: 'Page must be a whole number of 1 or more.' } }, 422)
          : jsonResponse(auditPage([auditEntry({ vendor_name: 'Recovered Co' })])),
      ),
    )
    renderAt('/audit-log?page=abc')

    const alert = await screen.findByRole('alert')
    await userEvent.click(within(alert).getByRole('link', { name: 'Go to page 1' }))
    expect(currentUrl()).toBe('/audit-log')
    expect(await screen.findByRole('link', { name: 'Recovered Co' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('"Go to page 1" past the end loads page 1', async () => {
    mockFetch((url) =>
      Promise.resolve(
        jsonResponse(
          url.endsWith('page=9')
            ? auditPage([], { page: 9, total: 3 })
            : auditPage([auditEntry({ vendor_name: 'First Page Co' })], { total: 3 }),
        ),
      ),
    )
    renderAt('/audit-log?page=9')

    await userEvent.click(await screen.findByRole('link', { name: 'Go to page 1' }))
    expect(await screen.findByRole('link', { name: 'First Page Co' })).toBeInTheDocument()
  })

  it('a 500 shows the friendly message and no table', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'Internal Server Error' }, 500)))
    renderAt('/audit-log')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The server had a problem (error 500). Please try again.',
    )
    expect(screen.queryByRole('table')).toBeNull()
  })
})

describe('QA AuditLogPage: paging and the address', () => {
  it('sends a hand-typed page with other digits as text, for the server to refuse', async () => {
    const fetchMock = mockFetch(() =>
      Promise.resolve(jsonResponse({ errors: { page: 'Page must be a whole number of 1 or more.' } }, 422)),
    )
    renderAt('/audit-log?page=%E0%A5%A8')
    await screen.findByRole('alert')
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/audit-log?page=%E0%A5%A8')
  })

  it('an empty ?page= is page 1', async () => {
    const fetchMock = answerWith(auditPage([auditEntry()]))
    renderAt('/audit-log?page=')
    await screen.findByRole('table')
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/audit-log')
  })

  it('Next on page 2 of 3 goes to page 3 and keeps no other query value', async () => {
    const fetchMock = answerWith(auditPage([auditEntry()], { page: 2, total: 45 }))
    renderAt('/audit-log?page=2&junk=1')
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }))
    expect(currentUrl()).toBe('/audit-log?page=3')
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('http://localhost:8000/audit-log?page=3')
  })

  it('shows no paging when the answer has no total_pages', async () => {
    answerWith({ items: [auditEntry()] })
    renderAt('/audit-log')
    await screen.findByRole('table')
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull()
  })
})
