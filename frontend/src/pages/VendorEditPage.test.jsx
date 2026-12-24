import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { NETWORK_ERROR } from '../api'
import { jsonResponse, mockFetch, vendor } from '../test/fetchMock'

const panCard = { id: 11, doc_type: 'PAN_CARD', uploaded_at: '2026-12-20T09:00:00' }
const gstCertificate = { id: 12, doc_type: 'GST_CERTIFICATE', uploaded_at: '2026-12-21T09:00:00' }

// One vendor as GET /vendors/{id} (and PUT) returns it.
function detail(overrides = {}) {
  return vendor({
    id: 5,
    name: 'Acme Traders',
    email: 'contact@acme.co.in',
    phone: '9876543210',
    pan_number: 'ABCDE1234F',
    gst_number: '27ABCDE1234F1Z5',
    category: 'Logistics',
    address: '12 MG Road',
    city: 'Pune',
    pincode: '411001',
    status: 'Active',
    documents: [panCard, gstCertificate],
    ...overrides,
  })
}

// A fake backend: GET answers with `stored`, PUT with `onPut(form)`.
// Returns the fetch mock and a list of the FormData bodies PUT received.
function fakeBackend({ stored = detail(), onPut = () => Promise.resolve(jsonResponse(stored)) } = {}) {
  const puts = []
  const fetchMock = mockFetch((url, options = {}) => {
    if (options.method === 'PUT') {
      puts.push(options.body)
      return onPut(options.body)
    }
    return Promise.resolve(jsonResponse(stored))
  })
  return { fetchMock, puts }
}

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname}</div>
}

function renderAt(path = '/vendors/5/edit') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
      <LocationDisplay />
    </MemoryRouter>,
  )
}

// Wait for the form to replace "Loading…".
const formReady = () => screen.findByRole('heading', { name: 'Edit vendor' })

// Labels of required fields end in " *", so match the start of the label.
const field = (label) => screen.getByLabelText(new RegExp(`^${label}`))
const labelText = (label) => screen.getByText(new RegExp(`^${label}`), { selector: 'label' }).textContent
const saveButton = () => screen.getByRole('button', { name: /^Sav/ })
const where = () => screen.getByTestId('location').textContent

const pdf = (name = 'pan.pdf') => new File([new Uint8Array(10)], name, { type: 'application/pdf' })

// A promise the test resolves by hand, to hold a request "in flight".
function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const PAN_CARD_NEW_NUMBER = 'Upload the PAN card copy for the new PAN number.'
const GST_CERT_NEW_NUMBER = 'Upload the GST certificate for the new GST number.'
const GST_NOTE = 'Saving will delete the GST certificate on file.'

describe('VendorEditPage: loading', () => {
  it('shows "Loading…", then the form filled in with the stored vendor', async () => {
    const answer = deferred()
    const fetchMock = mockFetch(() => answer.promise)
    renderAt()
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    await act(async () => answer.resolve(jsonResponse(detail())))
    await formReady()

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/vendors/5')
    expect(field('Vendor name')).toHaveValue('Acme Traders')
    expect(field('Email')).toHaveValue('contact@acme.co.in')
    expect(field('Phone')).toHaveValue('9876543210')
    expect(field('PAN number')).toHaveValue('ABCDE1234F')
    expect(field('GST number')).toHaveValue('27ABCDE1234F1Z5')
    expect(field('Category')).toHaveValue('Logistics')
    expect(field('Address')).toHaveValue('12 MG Road')
    expect(field('City')).toHaveValue('Pune')
    expect(field('Pincode')).toHaveValue('411001')
    expect(field('Status')).toHaveValue('Active')
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument()
  })

  it('a stored GST number of null shows an empty box and no "will delete" note', async () => {
    fakeBackend({ stored: detail({ gst_number: null, documents: [panCard] }) })
    renderAt()
    await formReady()
    expect(field('GST number')).toHaveValue('')
    expect(screen.queryByText(GST_NOTE)).toBeNull()
  })

  it('each document on file shows its date, a View link and the "leave empty" hint', async () => {
    fakeBackend()
    renderAt()
    await formReady()

    const view = screen.getByRole('link', { name: 'View the PAN card copy on file' })
    expect(view).toHaveAttribute('href', 'http://localhost:8000/documents/11')
    expect(view).toHaveAttribute('target', '_blank')
    expect(view).toHaveAttribute('rel', 'noopener noreferrer')
    expect(view.closest('p')).toHaveTextContent('On file: uploaded 20 Dec 2026 · View')
    expect(screen.getByRole('link', { name: 'View the GST certificate on file' })).toHaveAttribute(
      'href',
      'http://localhost:8000/documents/12',
    )
    expect(field('PAN card copy')).toHaveAccessibleDescription(
      'PDF, JPG or PNG, max 2 MB each Leave empty to keep the current file.',
    )
    // No cheque on file: no line, no hint.
    expect(screen.queryByRole('link', { name: /Cancelled cheque/ })).toBeNull()
    expect(field('Cancelled cheque')).toHaveAccessibleDescription('PDF, JPG or PNG, max 2 MB each')
  })

  it('no "*" on the documents while nothing that needs a new one has changed', async () => {
    fakeBackend()
    renderAt()
    await formReady()
    expect(labelText('PAN card copy')).toBe('PAN card copy')
    expect(labelText('GST certificate')).toBe('GST certificate')
    expect(field('PAN card copy')).not.toHaveAttribute('aria-required')
  })

  it.each(['/vendors/999/edit', '/vendors/abc/edit'])('%s shows "Vendor not found"', async (path) => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    renderAt(path)
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
    // A non-digit id never reaches the server.
    if (path.includes('abc')) expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a failed load shows the error and Try again loads once more', async () => {
    let calls = 0
    mockFetch(() => {
      calls += 1
      return calls === 1 ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(jsonResponse(detail()))
    })
    const user = userEvent.setup()
    renderAt()
    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await formReady()
    expect(field('Vendor name')).toHaveValue('Acme Traders')
  })
})

describe('VendorEditPage: saving', () => {
  it('saving without changes sends a PUT with no files and shows "Vendor updated." on the detail page', async () => {
    const { fetchMock, puts } = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.click(saveButton())

    expect(await screen.findByRole('status')).toHaveTextContent('Vendor updated.')
    expect(where()).toBe('/vendors/5')
    expect(puts).toHaveLength(1)
    const putCall = fetchMock.mock.calls.find(([, options]) => options?.method === 'PUT')
    expect(putCall[0]).toBe('http://localhost:8000/vendors/5')
    const body = puts[0]
    expect(body.get('name')).toBe('Acme Traders')
    expect(body.get('gst_number')).toBe('27ABCDE1234F1Z5')
    expect(body.get('status')).toBe('Active')
    for (const file of ['pan_card', 'gst_certificate', 'cancelled_cheque']) expect(body.has(file)).toBe(false)
  })

  it('a changed text field is sent as typed', async () => {
    const { puts } = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.clear(field('City'))
    await user.type(field('City'), 'Mumbai')
    await user.selectOptions(field('Status'), 'Inactive')
    await user.click(saveButton())
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].get('city')).toBe('Mumbai')
    expect(puts[0].get('status')).toBe('Inactive')
  })

  it('a new PAN number without a PAN card is refused in the browser; with one it is sent', async () => {
    const { puts } = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.clear(field('PAN number'))
    await user.type(field('PAN number'), 'zzzzz9999z')
    expect(labelText('PAN card copy')).toBe('PAN card copy *')

    await user.click(saveButton())
    expect(puts).toHaveLength(0)
    expect(field('PAN card copy')).toHaveFocus()
    expect(field('PAN card copy')).toHaveAccessibleDescription(expect.stringContaining(PAN_CARD_NEW_NUMBER))

    await user.upload(field('PAN card copy'), pdf())
    expect(screen.queryByText(PAN_CARD_NEW_NUMBER)).toBeNull()
    await user.click(saveButton())
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].get('pan_number')).toBe('zzzzz9999z')
    expect(puts[0].get('pan_card').name).toBe('pan.pdf')
  })

  it('the same PAN in lower case is not a new PAN', async () => {
    const { puts } = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.clear(field('PAN number'))
    await user.type(field('PAN number'), 'abcde1234f')
    expect(labelText('PAN card copy')).toBe('PAN card copy')
    await user.click(saveButton())
    await waitFor(() => expect(puts).toHaveLength(1))
  })

  it('putting the old PAN back clears "upload the PAN card" when the PAN field is left', async () => {
    fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.clear(field('PAN number'))
    await user.type(field('PAN number'), 'ZZZZZ9999Z')
    await user.click(saveButton())
    expect(screen.getAllByText(PAN_CARD_NEW_NUMBER).length).toBeGreaterThan(0)

    await user.clear(field('PAN number'))
    await user.type(field('PAN number'), 'ABCDE1234F')
    await user.tab()
    expect(screen.queryByText(PAN_CARD_NEW_NUMBER)).toBeNull()
  })

  it('clearing the GST number shows the note, and Save sends an empty gst_number', async () => {
    const { puts } = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    expect(screen.queryByText(GST_NOTE)).toBeNull()

    await user.clear(field('GST number'))
    // The note follows the typing: no blur needed.
    expect(screen.getByText(GST_NOTE)).toBeInTheDocument()
    expect(field('GST number')).toHaveAccessibleDescription(GST_NOTE)
    expect(field('GST number')).not.toHaveAttribute('aria-invalid')
    await user.type(field('GST number'), '2')
    expect(screen.queryByText(GST_NOTE)).toBeNull()
    await user.clear(field('GST number'))
    await user.type(field('GST number'), '   ')
    expect(screen.getByText(GST_NOTE)).toBeInTheDocument()
    await user.clear(field('GST number'))

    await user.click(saveButton())
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].get('gst_number')).toBe('')
    expect(puts[0].has('gst_certificate')).toBe(false)
  })

  it('a GST certificate chosen while the GST number is cleared is refused', async () => {
    const { puts } = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.clear(field('GST number'))
    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    expect(screen.getByText(/A GST certificate was uploaded but no GST number was entered/)).toBeInTheDocument()
    await user.click(saveButton())
    expect(puts).toHaveLength(0)
  })

  it('a changed GST number needs a new certificate', async () => {
    const { puts } = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.clear(field('GST number'))
    await user.type(field('GST number'), '29ABCDE1234F1Z5')
    expect(labelText('GST certificate')).toBe('GST certificate *')

    await user.click(saveButton())
    expect(puts).toHaveLength(0)
    expect(field('GST certificate')).toHaveFocus()
    expect(screen.getAllByText(new RegExp(GST_CERT_NEW_NUMBER)).length).toBeGreaterThan(0)

    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    await user.click(saveButton())
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].get('gst_certificate').name).toBe('gst.pdf')
  })

  it('a GST number added where none was stored needs a certificate', async () => {
    fakeBackend({ stored: detail({ gst_number: null, documents: [panCard] }) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    expect(labelText('GST certificate')).toBe('GST certificate')
    await user.type(field('GST number'), '27ABCDE1234F1Z5')
    expect(labelText('GST certificate')).toBe('GST certificate *')
    await user.click(saveButton())
    expect(screen.getAllByText(new RegExp(GST_CERT_NEW_NUMBER)).length).toBeGreaterThan(0)
  })

  it('shows a server 422 next to every field, "try again" on the PAN card included', async () => {
    const serverErrors = {
      name: 'Name from server.',
      email: 'This email is already registered.',
      phone: 'Phone from server.',
      pan_number: 'This PAN number is already registered.',
      gst_number: 'This GST number is already registered.',
      category: 'Category from server.',
      address: 'Address from server.',
      city: 'City from server.',
      pincode: 'Pincode from server.',
      status: 'Status from server.',
      pan_card: 'Please try again in a moment.',
      gst_certificate: 'Certificate from server.',
      cancelled_cheque: 'Cheque from server.',
    }
    fakeBackend({ onPut: () => Promise.resolve(jsonResponse({ errors: serverErrors }, 422)) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.click(saveButton())

    const summary = await screen.findByRole('alert')
    expect(within(summary).getByText('PAN card copy: Please try again in a moment.')).toBeInTheDocument()
    const inputs = {
      name: 'Vendor name', email: 'Email', phone: 'Phone', pan_number: 'PAN number', gst_number: 'GST number',
      category: 'Category', address: 'Address', city: 'City', pincode: 'Pincode', status: 'Status',
      pan_card: 'PAN card copy', gst_certificate: 'GST certificate', cancelled_cheque: 'Cancelled cheque',
    }
    for (const [key, label] of Object.entries(inputs)) {
      expect(field(label)).toHaveAttribute('aria-invalid', 'true')
      expect(field(label)).toHaveAccessibleDescription(expect.stringContaining(serverErrors[key]))
    }
    expect(field('Vendor name')).toHaveFocus()
    expect(where()).toBe('/vendors/5/edit')
    expect(saveButton()).toBeEnabled()
  })

  // Every plain object has these built-in names, so a careless label
  // lookup would find a function and show its source code as the label.
  it.each(['constructor', 'toString', 'hasOwnProperty'])(
    'a 422 key named "%s" shows its message as plain text, with no link and no function text',
    async (key) => {
      const serverErrors = { [key]: 'Bad value.', name: 'Name must be 3-100 characters.' }
      fakeBackend({ onPut: () => Promise.resolve(jsonResponse({ errors: serverErrors }, 422)) })
      const user = userEvent.setup()
      renderAt()
      await formReady()
      await user.click(saveButton())

      const summary = await screen.findByRole('alert')
      const links = within(summary).getAllByRole('link')
      expect(links).toHaveLength(1)
      expect(links[0]).toHaveTextContent('Vendor name: Name must be 3-100 characters.')
      expect(within(summary).getByText('Bad value.').tagName).toBe('LI')
      expect(summary).not.toHaveTextContent(/function|native code/)
    },
  )

  it('a 404 on save (vendor deleted meanwhile) shows "Vendor not found"', async () => {
    fakeBackend({ onPut: () => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.click(saveButton())
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Sav/ })).toBeNull()
  })

  it('a network error shows a message at the top and keeps every value', async () => {
    fakeBackend({ onPut: () => Promise.reject(new TypeError('Failed to fetch')) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.clear(field('City'))
    await user.type(field('City'), 'Mumbai')
    await user.click(saveButton())

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(NETWORK_ERROR)
    expect(alert).toHaveFocus()
    expect(field('City')).toHaveValue('Mumbai')
    expect(saveButton()).toHaveTextContent('Save changes')
    expect(where()).toBe('/vendors/5/edit')
  })

  it('a double click sends one request, and the button says "Saving…" meanwhile', async () => {
    const answer = deferred()
    const { puts } = fakeBackend({ onPut: () => answer.promise })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.dblClick(saveButton())
    expect(saveButton()).toHaveTextContent('Saving…')
    expect(saveButton()).toBeDisabled()
    await act(async () => answer.resolve(jsonResponse(detail())))
    expect(await screen.findByText('Vendor updated.')).toBeInTheDocument()
    expect(puts).toHaveLength(1)
  })

  it('Cancel goes to the detail page', async () => {
    fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.click(screen.getByRole('link', { name: 'Cancel' }))
    expect(where()).toBe('/vendors/5')
    expect(screen.queryByText('Vendor updated.')).toBeNull()
  })

  it('an answer that comes after Cancel does not move the admin', async () => {
    const answer = deferred()
    fakeBackend({ onPut: () => answer.promise })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.click(saveButton())
    await user.click(screen.getByRole('link', { name: 'Cancel' }))
    await screen.findByRole('heading', { name: /Acme Traders/ })
    await act(async () => answer.resolve(jsonResponse(detail())))
    expect(where()).toBe('/vendors/5')
    expect(screen.queryByText('Vendor updated.')).toBeNull()
  })
})
