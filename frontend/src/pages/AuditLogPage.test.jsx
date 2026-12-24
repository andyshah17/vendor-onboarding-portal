import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { BAD_ANSWER_ERROR, NETWORK_ERROR } from '../api'
import { auditEntry, jsonResponse, listPage, mockFetch } from '../test/fetchMock'

// Shows the current URL on the page (MemoryRouter has no address bar).
function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

// Test-only buttons: Back (MemoryRouter has no browser buttons), and
// "go to page 2" even while the page has no Next button yet (loading).
function TestButtons() {
  const navigate = useNavigate()
  return (
    <>
      <button type="button" onClick={() => navigate(-1)}>
        test-back
      </button>
      <button type="button" onClick={() => navigate('/audit-log?page=2')}>
        test-go-to-page-2
      </button>
    </>
  )
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AppRoutes />
      <LocationDisplay />
      <TestButtons />
    </MemoryRouter>,
  )
}

const currentUrl = () => screen.getByTestId('location').textContent

// One page of the log, 20 per page like the backend.
function auditPage(items, options = {}) {
  return listPage(items, { pageSize: 20, ...options })
}

// Every request answers with this page of the log.
function answerWith(body) {
  return mockFetch(() => Promise.resolve(jsonResponse(body)))
}

// A promise the test resolves by hand, to control when an answer arrives.
function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

// The cells of the table's only body row, waiting for it to appear.
async function firstRowCells() {
  const rows = await screen.findAllByRole('row')
  return within(rows[1]).getAllByRole('cell')
}

// The text of each line in the Changes cell of the first row.
async function changeLines() {
  const cells = await firstRowCells()
  return within(cells[4])
    .getAllByRole('listitem')
    .map((item) => item.textContent)
}

describe('AuditLogPage: the table', () => {
  it('shows the heading, the explanation and the five columns', async () => {
    answerWith(auditPage([auditEntry()]))
    renderAt('/audit-log')

    expect(screen.getByRole('heading', { name: 'Audit log' })).toBeInTheDocument()
    expect(screen.getByText(/Every vendor created, edited or deleted, newest first/)).toBeInTheDocument()
    await screen.findByRole('table')
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent)
    expect(headers).toEqual(['When', 'Who', 'What', 'Vendor', 'Changes'])
  })

  it('asks the server for the log, page 1 by default', async () => {
    const fetchMock = answerWith(auditPage([]))
    renderAt('/audit-log')
    await screen.findByText('No changes recorded yet.')
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/audit-log')
  })

  it('shows the date and time, who made the change, and a dash for no changes', async () => {
    answerWith(auditPage([auditEntry({ changed_at: '2026-12-24T10:15:30', changed_by: 'admin' })]))
    renderAt('/audit-log')

    const cells = await firstRowCells()
    expect(cells[0]).toHaveTextContent('24 Dec 2026, 10:15')
    expect(cells[1]).toHaveTextContent('admin')
    expect(cells[4]).toHaveTextContent('—')
  })

  it('names each action in plain words', async () => {
    answerWith(
      auditPage([
        auditEntry({ action: 'DELETE' }),
        auditEntry({ action: 'UPDATE', changes: { fields: { city: { old: 'Pune', new: 'Mumbai' } } } }),
        auditEntry({ action: 'CREATE' }),
      ]),
    )
    renderAt('/audit-log')

    const rows = (await screen.findAllByRole('row')).slice(1)
    const words = rows.map((row) => within(row).getAllByRole('cell')[2].textContent)
    expect(words).toEqual(['Deleted', 'Updated', 'Created'])
  })

  it('shows the rows in the order the server sent them (newest first)', async () => {
    answerWith(auditPage([auditEntry({ vendor_name: 'Newest Co' }), auditEntry({ vendor_name: 'Oldest Co' })]))
    renderAt('/audit-log')

    const links = await screen.findAllByRole('link', { name: /Co$/ })
    expect(links.map((link) => link.textContent)).toEqual(['Newest Co', 'Oldest Co'])
  })

  it('links the vendor name to that vendor page', async () => {
    answerWith(auditPage([auditEntry({ vendor_id: 42, vendor_name: 'Linked Co' })]))
    renderAt('/audit-log')

    const link = await screen.findByRole('link', { name: 'Linked Co' })
    expect(link).toHaveAttribute('href', '/vendors/42')
  })

  it('shows a changed field with its readable name and old and new value', async () => {
    const changes = { fields: { phone: { old: '9876543210', new: '9123456789' } } }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    renderAt('/audit-log')

    expect(await changeLines()).toEqual(['Phone: 9876543210 → 9123456789'])
  })

  it('uses the form labels for every field name', async () => {
    const changes = {
      fields: {
        name: { old: 'A', new: 'B' },
        pan_number: { old: 'ABCDE1234F', new: 'ABCDE1234G' },
        pincode: { old: '411001', new: '411002' },
      },
    }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    renderAt('/audit-log')

    expect(await changeLines()).toEqual([
      'Vendor name: A → B',
      'PAN number: ABCDE1234F → ABCDE1234G',
      'Pincode: 411001 → 411002',
    ])
  })

  it('shows an empty old or new value (null or blank) as "(empty)"', async () => {
    const changes = {
      fields: {
        gst_number: { old: null, new: '27ABCDE1234F1Z5' },
        city: { old: 'Pune', new: '' },
      },
    }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    renderAt('/audit-log')

    expect(await changeLines()).toEqual(['GST number: (empty) → 27ABCDE1234F1Z5', 'City: Pune → (empty)'])
  })

  it('shows each document change with the document name', async () => {
    const changes = {
      documents: { PAN_CARD: 'replaced', CANCELLED_CHEQUE: 'added', GST_CERTIFICATE: 'removed' },
    }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    renderAt('/audit-log')

    expect(await changeLines()).toEqual(['PAN card replaced', 'GST certificate removed', 'Cancelled cheque added'])
  })

  it('lists field changes before document changes', async () => {
    const changes = {
      documents: { GST_CERTIFICATE: 'removed' },
      fields: { gst_number: { old: '27ABCDE1234F1Z5', new: null } },
    }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    renderAt('/audit-log')

    expect(await changeLines()).toEqual(['GST number: 27ABCDE1234F1Z5 → (empty)', 'GST certificate removed'])
  })

  it('shows fields and documents in form order, whatever order the server sends', async () => {
    // The order MySQL's JSON column gives back (shorter keys first), as
    // seen on a live server.
    const changes = {
      fields: {
        city: { old: 'Pune', new: 'Mumbai' },
        name: { old: 'A', new: 'B' },
        phone: { old: '9876543210', new: '9123456789' },
        status: { old: 'Active', new: 'Inactive' },
        address: { old: '1 Main Road', new: '2 Main Road' },
        pincode: { old: '411001', new: '400001' },
        category: { old: 'IT', new: 'Services' },
        gst_number: { old: null, new: '27ABCDE1234F1Z5' },
      },
      documents: { CANCELLED_CHEQUE: 'added', GST_CERTIFICATE: 'added', PAN_CARD: 'replaced' },
    }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    renderAt('/audit-log')

    expect(await changeLines()).toEqual([
      'Vendor name: A → B',
      'Phone: 9876543210 → 9123456789',
      'GST number: (empty) → 27ABCDE1234F1Z5',
      'Category: IT → Services',
      'Address: 1 Main Road → 2 Main Road',
      'City: Pune → Mumbai',
      'Pincode: 411001 → 400001',
      'Status: Active → Inactive',
      'PAN card replaced',
      'GST certificate added',
      'Cancelled cheque added',
    ])
  })

  it('puts fields and documents the app does not know last, in the order they came', async () => {
    const changes = {
      fields: {
        website: { old: 'a.in', new: 'b.in' },
        email: { old: 'a@x.in', new: 'b@x.in' },
        fax: { old: '1', new: '2' },
      },
      documents: { LICENCE: 'added', GST_CERTIFICATE: 'removed', AUDIT_REPORT: 'added' },
    }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    renderAt('/audit-log')

    expect(await changeLines()).toEqual([
      'Email: a@x.in → b@x.in',
      'website: a.in → b.in',
      'fax: 1 → 2',
      'GST certificate removed',
      'LICENCE added',
      'AUDIT_REPORT added',
    ])
  })

  it('shows a field or document type the app does not know under its own name', async () => {
    const changes = { fields: { website: { old: 'a.in', new: 'b.in' } }, documents: { LICENCE: 'added' } }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    renderAt('/audit-log')

    expect(await changeLines()).toEqual(['website: a.in → b.in', 'LICENCE added'])
  })

  it('shows changed values as plain text, never as HTML', async () => {
    const changes = { fields: { name: { old: '<b>Old</b>', new: 'New' } } }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    const { container } = renderAt('/audit-log')

    expect(await changeLines()).toEqual(['Vendor name: <b>Old</b> → New'])
    expect(container.querySelector('b')).toBeNull()
  })

  it('puts long changes in a cell that wraps', async () => {
    const changes = { fields: { address: { old: 'x'.repeat(300), new: 'y' } } }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    renderAt('/audit-log')

    const cells = await firstRowCells()
    expect(cells[4]).toHaveClass('changes-cell')
    expect(cells[3]).toHaveClass('name-cell')
  })
})

describe('AuditLogPage: paging', () => {
  it('shows "Page 2 of 3" and sends the page from the address', async () => {
    const fetchMock = answerWith(auditPage([auditEntry()], { page: 2, total: 45 }))
    renderAt('/audit-log?page=2')

    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/audit-log?page=2')
  })

  it('Next puts the next page in the address and loads it', async () => {
    const fetchMock = answerWith(auditPage([auditEntry()], { page: 1, total: 45 }))
    renderAt('/audit-log')

    await userEvent.click(await screen.findByRole('button', { name: 'Next' }))
    expect(currentUrl()).toBe('/audit-log?page=2')
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('http://localhost:8000/audit-log?page=2')
  })

  it('Prev back to page 1 leaves the page out of the address', async () => {
    answerWith(auditPage([auditEntry()], { page: 2, total: 45 }))
    renderAt('/audit-log?page=2')

    await userEvent.click(await screen.findByRole('button', { name: 'Prev' }))
    expect(currentUrl()).toBe('/audit-log')
  })

  it('disables Prev on the first page and Next on the last', async () => {
    answerWith(auditPage([auditEntry()], { page: 1, total: 5 }))
    renderAt('/audit-log')

    expect(await screen.findByRole('button', { name: 'Prev' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('Back after Next shows page 1 again', async () => {
    const fetchMock = answerWith(auditPage([auditEntry()], { page: 1, total: 45 }))
    renderAt('/audit-log')

    await userEvent.click(await screen.findByRole('button', { name: 'Next' }))
    await userEvent.click(screen.getByRole('button', { name: 'test-back' }))
    expect(currentUrl()).toBe('/audit-log')
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('http://localhost:8000/audit-log')
  })
})

describe('AuditLogPage: states', () => {
  it('says it is loading until the first answer arrives', async () => {
    const answer = deferred()
    mockFetch(() => answer.promise)
    renderAt('/audit-log')

    expect(screen.getByRole('status')).toHaveTextContent('Loading the audit log...')
    await act(async () => answer.resolve(jsonResponse(auditPage([auditEntry({ vendor_name: 'Arrived Co' })]))))
    expect(screen.getByRole('link', { name: 'Arrived Co' })).toBeInTheDocument()
    expect(screen.queryByText('Loading the audit log...')).toBeNull()
  })

  it('says "No changes recorded yet." when the log is empty', async () => {
    answerWith(auditPage([]))
    renderAt('/audit-log')

    expect(await screen.findByText('No changes recorded yet.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull()
  })

  it('offers page 1 when the page is past the end of the log', async () => {
    answerWith(auditPage([], { page: 9, total: 45 }))
    renderAt('/audit-log?page=9')

    expect(await screen.findByText(/This page is past the end of the log/)).toBeInTheDocument()
    expect(screen.queryByText('No changes recorded yet.')).toBeNull()
    expect(screen.getByRole('link', { name: 'Go to page 1' })).toHaveAttribute('href', '/audit-log')
  })

  it('shows the server message for a bad page, with a link to page 1', async () => {
    mockFetch(() =>
      Promise.resolve(jsonResponse({ errors: { page: 'Page must be a whole number of 1 or more.' } }, 422)),
    )
    renderAt('/audit-log?page=abc')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Page must be a whole number of 1 or more.')
    expect(within(alert).getByRole('link', { name: 'Go to page 1' })).toHaveAttribute('href', '/audit-log')
  })

  it('shows the friendly message when the server cannot be reached', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    renderAt('/audit-log')

    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR)
  })

  it('shows the friendly message, not a crash, for an entry of the wrong shape', async () => {
    answerWith(auditPage([auditEntry({ action: 'RESTORE' })]))
    renderAt('/audit-log')

    expect(await screen.findByRole('alert')).toHaveTextContent(BAD_ANSWER_ERROR)
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('shows the friendly message for changes holding an object where text belongs', async () => {
    const changes = { fields: { city: { old: { text: 'Pune' }, new: 'Mumbai' } } }
    answerWith(auditPage([auditEntry({ action: 'UPDATE', changes })]))
    renderAt('/audit-log')

    expect(await screen.findByRole('alert')).toHaveTextContent(BAD_ANSWER_ERROR)
  })

  it('keeps the old rows on screen, faded, while the next page loads', async () => {
    const page2 = deferred()
    mockFetch((url) =>
      url.endsWith('page=2')
        ? page2.promise
        : Promise.resolve(jsonResponse(auditPage([auditEntry({ vendor_name: 'Page One Co' })], { total: 45 }))),
    )
    const { container } = renderAt('/audit-log')

    await userEvent.click(await screen.findByRole('button', { name: 'Next' }))
    expect(screen.getByRole('link', { name: 'Page One Co' })).toBeInTheDocument()
    expect(container.querySelector('.list-results')).toHaveClass('is-loading')

    const pageTwo = auditPage([auditEntry({ vendor_name: 'Page Two Co' })], { page: 2, total: 45 })
    await act(async () => page2.resolve(jsonResponse(pageTwo)))
    expect(screen.getByRole('link', { name: 'Page Two Co' })).toBeInTheDocument()
    expect(container.querySelector('.list-results')).not.toHaveClass('is-loading')
  })

  it('ignores a late answer for a page the user has already left', async () => {
    const page1 = deferred()
    const page2 = deferred()
    mockFetch((url) => (url.endsWith('page=2') ? page2.promise : page1.promise))
    renderAt('/audit-log')

    // Page 1 is still on its way when the user goes to page 2.
    await userEvent.click(screen.getByRole('button', { name: 'test-go-to-page-2' }))
    await act(async () =>
      page2.resolve(jsonResponse(auditPage([auditEntry({ vendor_name: 'Page Two Co' })], { page: 2, total: 45 }))),
    )
    // Page 1's answer arrives last, and must not replace page 2.
    await act(async () => page1.resolve(jsonResponse(auditPage([auditEntry({ vendor_name: 'Page One Co' })]))))

    expect(screen.getByRole('link', { name: 'Page Two Co' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Page One Co' })).toBeNull()
  })

  it('keeps waiting for the new page when the old page answers first', async () => {
    const page1 = deferred()
    const page2 = deferred()
    mockFetch((url) => (url.endsWith('page=2') ? page2.promise : page1.promise))
    renderAt('/audit-log')

    await userEvent.click(screen.getByRole('button', { name: 'test-go-to-page-2' }))
    await act(async () => page1.resolve(jsonResponse(auditPage([auditEntry({ vendor_name: 'Page One Co' })]))))

    expect(screen.getByRole('status')).toHaveTextContent('Loading the audit log...')
    expect(screen.queryByRole('link', { name: 'Page One Co' })).toBeNull()
  })
})
