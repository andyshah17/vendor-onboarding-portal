import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { BAD_ANSWER_ERROR, NETWORK_ERROR } from '../api'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'

// One vendor as GET /vendors/{id} returns it: the list fields plus documents.
function detail(overrides = {}) {
  return vendor({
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
    status: 'Active',
    created_at: '2026-12-20T09:00:00',
    updated_at: '2026-12-22T18:45:00',
    documents: [],
    ...overrides,
  })
}

const panCard = { id: 11, doc_type: 'PAN_CARD', uploaded_at: '2026-12-20T09:00:00' }
const gstCertificate = { id: 12, doc_type: 'GST_CERTIFICATE', uploaded_at: '2026-12-21T09:00:00' }
const cancelledCheque = { id: 13, doc_type: 'CANCELLED_CHEQUE', uploaded_at: '2026-12-22T09:00:00' }

// A promise the test resolves by hand, to hold a request "in flight".
function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

// Shows the current address and its router state, so tests can check them.
// `onLocation` lets a test keep the latest location object.
function LocationDisplay({ onLocation }) {
  const location = useLocation()
  onLocation?.(location)
  return (
    <div data-testid="location">
      {location.pathname} {JSON.stringify(location.state)}
    </div>
  )
}

// A button that moves to another vendor inside the same router, like
// Back/Forward would, without leaving the detail page.
function GoTo({ to }) {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => navigate(to)}>
      Go to {to}
    </button>
  )
}

function renderAt(entry, { onLocation, goTo } = {}) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AppRoutes />
      <LocationDisplay onLocation={onLocation} />
      {goTo && <GoTo to={goTo} />}
    </MemoryRouter>,
  )
}

// The value next to a label in the details list (<dt>label</dt><dd>value</dd>).
function valueOf(label) {
  const term = screen.getByText(label, { selector: 'dt' })
  return term.nextElementSibling.textContent
}

describe('VendorDetailPage: details', () => {
  it('asks the backend for the vendor in the URL', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(detail())))
    renderAt('/vendors/5')
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/vendors/5')
  })

  it('shows "Loading…" until the answer comes', async () => {
    const answer = deferred()
    mockFetch(() => answer.promise)
    renderAt('/vendors/5')
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    await act(async () => answer.resolve(jsonResponse(detail())))
    expect(screen.queryByText('Loading…')).toBeNull()
  })

  it('shows the name, the status badge and every field, dates formatted', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(detail())))
    renderAt('/vendors/5')
    const heading = await screen.findByRole('heading', { level: 1 })
    expect(heading).toHaveTextContent('Acme Traders')
    expect(within(heading).getByText('Active')).toHaveClass('badge', 'badge-active')

    expect(valueOf('Email')).toBe('contact@acme.co.in')
    expect(valueOf('Phone')).toBe('9876543210')
    expect(valueOf('PAN number')).toBe('ABCDE1234F')
    expect(valueOf('Category')).toBe('Logistics')
    expect(valueOf('Address')).toBe('12 MG Road')
    expect(valueOf('City')).toBe('Pune')
    expect(valueOf('Pincode')).toBe('411001')
    expect(valueOf('Created')).toBe('20 Dec 2026')
    expect(valueOf('Last updated')).toBe('22 Dec 2026')
  })

  it('shows "—" when there is no GST number, and the number when there is one', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(detail({ gst_number: null }))))
    const { unmount } = renderAt('/vendors/5')
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(valueOf('GST number')).toBe('—')
    unmount()

    mockFetch(() => Promise.resolve(jsonResponse(detail({ gst_number: '27ABCDE1234F1Z5' }))))
    renderAt('/vendors/5')
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(valueOf('GST number')).toBe('27ABCDE1234F1Z5')
  })

  it('has a "Back to vendors" link to the list', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(detail())))
    renderAt('/vendors/5')
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(screen.getByRole('link', { name: 'Back to vendors' })).toHaveAttribute('href', '/vendors')
  })
})

describe('VendorDetailPage: documents', () => {
  // The rows of the Documents table, header row left out.
  async function documentRows() {
    const table = await screen.findByRole('table')
    return within(table).getAllByRole('row').slice(1)
  }

  it('lists all three types in a fixed order, with view and download links', async () => {
    // Sent in a different order on purpose: the page must not follow it.
    mockFetch(() => Promise.resolve(jsonResponse(detail({ documents: [cancelledCheque, panCard, gstCertificate] }))))
    renderAt('/vendors/5')
    const rows = await documentRows()
    expect(rows.map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual([
      'PAN card',
      'GST certificate',
      'Cancelled cheque',
    ])
    expect(within(rows[0]).getAllByRole('cell')[1]).toHaveTextContent('20 Dec 2026')
    expect(screen.getAllByRole('link', { name: /^(View|Download) / })).toHaveLength(6)

    const cases = [
      ['PAN card', 11],
      ['GST certificate', 12],
      ['Cancelled cheque', 13],
    ]
    for (const [label, id] of cases) {
      const view = screen.getByRole('link', { name: `View ${label}` })
      expect(view).toHaveAttribute('href', `http://localhost:8000/documents/${id}`)
      expect(view).toHaveAttribute('target', '_blank')
      expect(view).toHaveAttribute('rel', 'noopener noreferrer')
      const download = screen.getByRole('link', { name: `Download ${label}` })
      expect(download).toHaveAttribute('href', `http://localhost:8000/documents/${id}?download=1`)
      expect(download).not.toHaveAttribute('target')
    }
  })

  it('shows "Not uploaded" and no links for a missing type', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(detail({ documents: [panCard] }))))
    renderAt('/vendors/5')
    const rows = await documentRows()
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getAllByRole('link')).toHaveLength(2)
    for (const row of rows.slice(1)) {
      expect(row).toHaveTextContent('Not uploaded')
      expect(within(row).queryAllByRole('link')).toHaveLength(0)
    }
  })

  it('ignores a document type it does not know', async () => {
    const odd = { id: 99, doc_type: 'PASSPORT', uploaded_at: '2026-12-22T09:00:00' }
    mockFetch(() => Promise.resolve(jsonResponse(detail({ documents: [panCard, odd] }))))
    renderAt('/vendors/5')
    const rows = await documentRows()
    expect(rows).toHaveLength(3)
    expect(screen.queryByText(/PASSPORT/)).toBeNull()
    expect(document.querySelector('a[href$="/documents/99"]')).toBeNull()
  })
})

describe('VendorDetailPage: errors', () => {
  it('a 404 shows "Vendor not found" with a way back to the list', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    renderAt('/vendors/404')
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
    expect(screen.getByText('This vendor does not exist or was deleted.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to vendors' })).toHaveAttribute('href', '/vendors')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('an id that is not all digits shows "Vendor not found" without asking the server', async () => {
    // %2e%2e is ".." once React Router decodes the address.
    for (const url of ['/vendors/%2e%2e', '/vendors/.', '/vendors/abc', '/vendors/-1']) {
      const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(detail())))
      const { unmount } = renderAt(url)
      expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
      expect(fetchMock).not.toHaveBeenCalled()
      unmount()
    }
  })

  it('a network error shows the message, and Try again asks again', async () => {
    const fetchMock = mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const user = userEvent.setup()
    renderAt('/vendors/5')
    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR)

    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(detail())))
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: /Acme Traders/ })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a 500 shows the server-problem message with Try again', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'boom' }, 500)))
    renderAt('/vendors/5')
    expect(await screen.findByRole('alert')).toHaveTextContent(/error 500/)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('an answer of the wrong shape shows the bad-answer message with Try again', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ items: [] })))
    renderAt('/vendors/5')
    expect(await screen.findByRole('alert')).toHaveTextContent(BAD_ANSWER_ERROR)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('VendorDetailPage: moving between vendors', () => {
  it('shows vendor 2 after moving from 1 to 2, even when 1 answers late', async () => {
    const first = deferred()
    mockFetch((url) => {
      if (url.endsWith('/vendors/1')) return first.promise
      return Promise.resolve(jsonResponse(detail({ id: 2, name: 'Second Vendor' })))
    })
    const user = userEvent.setup()
    renderAt('/vendors/1', { goTo: '/vendors/2' })
    await user.click(screen.getByRole('button', { name: 'Go to /vendors/2' }))
    expect(await screen.findByRole('heading', { name: /Second Vendor/ })).toBeInTheDocument()

    await act(async () => first.resolve(jsonResponse(detail({ id: 1, name: 'First Vendor' }))))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Second Vendor')
    expect(screen.queryByText(/First Vendor/)).toBeNull()
  })
})

describe('VendorDetailPage: "Vendor created."', () => {
  it('is shown after a create, stays, and the history entry loses the flag', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(detail())))
    let latest
    const { unmount } = renderAt(
      { pathname: '/vendors/5', state: { created: true } },
      { onLocation: (location) => (latest = location) },
    )
    await screen.findByRole('heading', { name: /Acme Traders/ })

    // The entry was replaced without the state, but the message stays.
    expect(screen.getByTestId('location')).toHaveTextContent('/vendors/5 null')
    expect(screen.getByRole('status')).toHaveTextContent('Vendor created.')

    // A refresh (or Back/Forward to this entry) renders it again from the
    // stored entry, which no longer carries the flag.
    unmount()
    renderAt(latest)
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(screen.queryByText('Vendor created.')).toBeNull()
  })

  it('is not shown on a normal visit', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(detail())))
    renderAt('/vendors/5')
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(screen.queryByText('Vendor created.')).toBeNull()
  })

  it('is still shown when loading the vendor fails', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    renderAt({ pathname: '/vendors/5', state: { created: true } })
    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR)
    expect(screen.getByRole('status')).toHaveTextContent('Vendor created.')
  })
})

describe('VendorDetailPage: Edit and "Vendor updated."', () => {
  it('has an Edit button that goes to the edit page', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(detail())))
    const user = userEvent.setup()
    renderAt('/vendors/5')
    await screen.findByRole('heading', { name: /Acme Traders/ })
    const edit = screen.getByRole('link', { name: 'Edit' })
    expect(edit).toHaveAttribute('href', '/vendors/5/edit')
    await user.click(edit)
    expect(await screen.findByRole('heading', { name: 'Edit vendor' })).toBeInTheDocument()
  })

  it('"Vendor updated." is shown after an edit, stays, and the history entry loses the flag', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(detail())))
    let latest
    const { unmount } = renderAt(
      { pathname: '/vendors/5', state: { updated: true } },
      { onLocation: (location) => (latest = location) },
    )
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(screen.getByTestId('location')).toHaveTextContent('/vendors/5 null')
    expect(screen.getByRole('status')).toHaveTextContent('Vendor updated.')
    expect(screen.queryByText('Vendor created.')).toBeNull()

    unmount()
    renderAt(latest)
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(screen.queryByText('Vendor updated.')).toBeNull()
  })
})

describe('VendorDetailPage: Delete', () => {
  // A 204 "No Content" answer, as DELETE /vendors/{id} sends it.
  const noContent = () => ({ ok: true, status: 204, json: () => Promise.reject(new SyntaxError('no body')) })

  // A fake backend for the whole delete flow: GET of vendor 5 (404 once it
  // is deleted, like the real server), GET of the list, and DELETE, whose
  // answer each test chooses with `remove`.
  function mockBackend(remove) {
    let deleted = false
    return mockFetch((url, options = {}) => {
      if (options.method === 'DELETE') {
        return Promise.resolve(remove()).then((response) => {
          if (response.status === 204) deleted = true
          return response
        })
      }
      if (url.startsWith('http://localhost:8000/vendors?') || url === 'http://localhost:8000/vendors') {
        return Promise.resolve(jsonResponse(listPage([vendor({ name: 'Other Vendor' })])))
      }
      if (deleted) return Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404))
      return Promise.resolve(jsonResponse(detail()))
    })
  }

  // Back and Forward buttons for the MemoryRouter history.
  function HistoryButtons() {
    const navigate = useNavigate()
    return (
      <>
        <button type="button" onClick={() => navigate(-1)}>
          test-back
        </button>
        <button type="button" onClick={() => navigate(1)}>
          test-forward
        </button>
      </>
    )
  }

  // `entries` is the history; the last one (the vendor) is the current page.
  function renderVendor({ entries = ['/vendors/5'], onLocation } = {}) {
    return render(
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <AppRoutes />
        <LocationDisplay onLocation={onLocation} />
        <HistoryButtons />
      </MemoryRouter>,
    )
  }

  const deleteCalls = (fetchMock) => fetchMock.mock.calls.filter(([, options]) => options?.method === 'DELETE')

  // The heading's Delete button (the panel has a Delete button too).
  const headingDelete = () => screen.getAllByRole('button', { name: 'Delete' })[0]

  async function openPanel(user) {
    await screen.findByRole('heading', { name: /Acme Traders/ })
    await user.click(headingDelete())
    return screen.getByRole('alertdialog')
  }

  it('shows the Delete button only once the vendor has loaded', async () => {
    const answer = deferred()
    mockFetch(() => answer.promise)
    renderVendor()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    await act(async () => answer.resolve(jsonResponse(detail())))
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveClass('button', 'button-danger')
    // No panel until it is clicked.
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('shows no Delete button when the vendor is not found', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    renderVendor()
    await screen.findByRole('heading', { name: 'Vendor not found' })
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  })

  it('opens the panel with the name and the note, focus on Cancel', async () => {
    const user = userEvent.setup()
    mockBackend(noContent)
    renderVendor()
    const panel = await openPanel(user)
    expect(panel).toHaveAccessibleName('Delete Acme Traders?')
    expect(panel).toHaveAccessibleDescription('It will disappear from the list. Its documents are kept.')
    expect(within(panel).getByRole('button', { name: 'Delete' })).toHaveClass('button-danger')
    expect(within(panel).getByRole('button', { name: 'Cancel' })).toHaveFocus()
  })

  it('Cancel closes the panel, sends nothing, and puts focus back on Delete', async () => {
    const user = userEvent.setup()
    const fetchMock = mockBackend(noContent)
    renderVendor()
    const panel = await openPanel(user)
    await user.click(within(panel).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveFocus()
    expect(deleteCalls(fetchMock)).toHaveLength(0)
  })

  it('Escape closes the panel and puts focus back on Delete', async () => {
    const user = userEvent.setup()
    const fetchMock = mockBackend(noContent)
    renderVendor()
    await openPanel(user)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveFocus()
    expect(deleteCalls(fetchMock)).toHaveLength(0)
  })

  it('confirming sends DELETE /vendors/5, shows "Deleting…" and disables both buttons', async () => {
    const user = userEvent.setup()
    const answer = deferred()
    const fetchMock = mockBackend(() => answer.promise)
    renderVendor()
    const panel = await openPanel(user)
    await user.click(within(panel).getByRole('button', { name: 'Delete' }))

    const calls = deleteCalls(fetchMock)
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe('http://localhost:8000/vendors/5')
    expect(within(panel).getByRole('button', { name: 'Deleting…' })).toBeDisabled()
    expect(within(panel).getByRole('button', { name: 'Cancel' })).toBeDisabled()

    await act(async () => answer.resolve(noContent()))
  })

  it('two clicks before the page redraws send one request', async () => {
    const user = userEvent.setup()
    const answer = deferred()
    const fetchMock = mockBackend(() => answer.promise)
    renderVendor()
    const panel = await openPanel(user)
    const confirm = within(panel).getByRole('button', { name: 'Delete' })
    // Both clicks inside one act(): React has not redrawn the disabled
    // button yet, so only the ref lock can stop the second request.
    act(() => {
      confirm.click()
      confirm.click()
    })
    expect(deleteCalls(fetchMock)).toHaveLength(1)
    await act(async () => answer.resolve(noContent()))
  })

  it('a 204 goes to the list, which says "Vendor deleted." only once', async () => {
    const user = userEvent.setup()
    mockBackend(noContent)
    renderVendor({ entries: ['/vendors', '/vendors/5'] })
    const panel = await openPanel(user)
    await user.click(within(panel).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('Vendor deleted.')).toHaveAttribute('role', 'status')
    // The list then replaces its entry without the state.
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/vendors null'))
    await screen.findByText('Other Vendor')

    // Back to the first list entry, then Forward to the list the delete
    // opened: that entry no longer carries the state, so no message.
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await user.click(screen.getByRole('button', { name: 'test-forward' }))
    await screen.findByText('Other Vendor')
    expect(screen.getByTestId('location')).toHaveTextContent('/vendors null')
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
  })

  // The delete replaces the vendor's history entry, so Back never shows
  // the deleted vendor's "Vendor not found" page.
  for (const [label, remove, message] of [
    ['204', noContent, 'Vendor deleted.'],
    ['404', () => jsonResponse({ error: 'Vendor not found.' }, 404), 'This vendor was already deleted.'],
  ]) {
    it(`after a ${label}, Back skips the deleted vendor's page`, async () => {
      const user = userEvent.setup()
      mockBackend(remove)
      const seen = []
      renderVendor({ entries: ['/vendors', '/vendors/5'], onLocation: (location) => seen.push(location.pathname) })
      const panel = await openPanel(user)
      await user.click(within(panel).getByRole('button', { name: 'Delete' }))
      await screen.findByText(message)
      const deletedAt = seen.length

      // Back lands on the list entry from before /vendors/5 (the vendor's
      // entry was replaced by the list, so there is nothing in between).
      await user.click(screen.getByRole('button', { name: 'test-back' }))
      await screen.findByText('Other Vendor')
      expect(screen.getByTestId('location')).toHaveTextContent('/vendors null')
      expect(screen.queryByText(message)).toBeNull()

      // Forward is the list again, never the vendor.
      await user.click(screen.getByRole('button', { name: 'test-forward' }))
      await screen.findByText('Other Vendor')
      expect(screen.getByTestId('location')).toHaveTextContent('/vendors null')

      expect(seen.slice(deletedAt)).not.toContain('/vendors/5')
      expect(screen.queryByRole('heading', { name: 'Vendor not found' })).toBeNull()
    })
  }

  it('a 404 goes to the list, which says "This vendor was already deleted."', async () => {
    const user = userEvent.setup()
    mockBackend(() => jsonResponse({ error: 'Vendor not found.' }, 404))
    renderVendor()
    const panel = await openPanel(user)
    await user.click(within(panel).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('This vendor was already deleted.')).toHaveAttribute('role', 'status')
    // The list then replaces its entry without the state.
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/vendors null'))
  })

  it('a 500 shows the error in the panel, stays, and Delete can be tried again', async () => {
    const user = userEvent.setup()
    const answers = [jsonResponse({ detail: 'boom' }, 500), noContent()]
    const fetchMock = mockBackend(() => answers.shift())
    renderVendor()
    const panel = await openPanel(user)
    await user.click(within(panel).getByRole('button', { name: 'Delete' }))

    expect(await within(panel).findByRole('alert')).toHaveTextContent(
      'The server had a problem (error 500). Please try again.',
    )
    expect(screen.getByTestId('location')).toHaveTextContent('/vendors/5 null')
    expect(screen.getByRole('heading', { name: /Acme Traders/ })).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Cancel' })).toBeEnabled()

    await user.click(within(panel).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Vendor deleted.')).toBeInTheDocument()
    expect(deleteCalls(fetchMock)).toHaveLength(2)
  })

  it('a network failure shows the friendly message in the panel, and Cancel still closes it', async () => {
    const user = userEvent.setup()
    mockBackend(() => Promise.reject(new TypeError('Failed to fetch')))
    renderVendor()
    const panel = await openPanel(user)
    await user.click(within(panel).getByRole('button', { name: 'Delete' }))
    expect(await within(panel).findByRole('alert')).toHaveTextContent(NETWORK_ERROR)
    expect(screen.getByTestId('location')).toHaveTextContent('/vendors/5 null')

    await user.click(within(panel).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveFocus()
  })

  it('leaving during the delete: the late answer moves nobody and warns nothing', async () => {
    const consoleError = vi.spyOn(console, 'error')
    const user = userEvent.setup()
    const answer = deferred()
    mockBackend(() => answer.promise)
    renderVendor()
    const panel = await openPanel(user)
    await user.click(within(panel).getByRole('button', { name: 'Delete' }))

    await user.click(screen.getByRole('link', { name: 'Back to vendors' }))
    await screen.findByText('Other Vendor')
    await act(async () => answer.resolve(noContent()))

    expect(screen.getByTestId('location')).toHaveTextContent('/vendors null')
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })
})
