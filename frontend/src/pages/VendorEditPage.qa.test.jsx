// QA (T6d): attacks on the edit-vendor page at /vendors/:id/edit.
// Expected behaviour comes from CLAUDE.md ("Edit rules", "API responses")
// and the backend (check_edit_files and update_vendor in vendors.py, the
// PUT route in main.py).
import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { BAD_ANSWER_ERROR, NETWORK_ERROR, REJECTED_ERROR } from '../api'
import { jsonResponse, mockFetch, vendor } from '../test/fetchMock'

const panCard = { id: 11, doc_type: 'PAN_CARD', uploaded_at: '2026-12-20T09:00:00' }
const gstCertificate = { id: 12, doc_type: 'GST_CERTIFICATE', uploaded_at: '2026-12-21T09:00:00' }
const cheque = { id: 13, doc_type: 'CANCELLED_CHEQUE', uploaded_at: '2026-12-22T09:00:00' }

// The stored vendor as GET /vendors/{id} and PUT return it.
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

// GET answers with `stored`; PUT with onPut(form).
function fakeBackend({ stored = detail(), onPut = () => Promise.resolve(jsonResponse(stored)) } = {}) {
  const fetchMock = mockFetch((url, options = {}) => {
    if (options.method === 'PUT') return onPut(options.body)
    return Promise.resolve(jsonResponse(stored))
  })
  return fetchMock
}
const putCalls = (fetchMock) => fetchMock.mock.calls.filter(([, options]) => options?.method === 'PUT')
const getCalls = (fetchMock) => fetchMock.mock.calls.filter(([, options]) => options?.method !== 'PUT')

// Shows where the router is, and gives the test buttons for Back,
// Forward and "go to another address".
function RouterTools() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <div>
      <div data-testid="location">{location.pathname}</div>
      <div data-testid="state">{JSON.stringify(location.state)}</div>
      <button type="button" onClick={() => navigate(-1)}>
        test-back
      </button>
      <button type="button" onClick={() => navigate(1)}>
        test-forward
      </button>
      <button type="button" onClick={() => navigate('/vendors/6/edit')}>
        test-go-6
      </button>
    </div>
  )
}

function renderAt(entries = ['/vendors/5/edit'], { strict = false, index } = {}) {
  const tree = (
    <MemoryRouter initialEntries={entries} initialIndex={index}>
      <AppRoutes />
      <RouterTools />
    </MemoryRouter>
  )
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree)
}

const formReady = () => screen.findByRole('heading', { name: 'Edit vendor' })
const field = (label) => screen.getByLabelText(new RegExp(`^${label}`))
const labelText = (label) => screen.getByText(new RegExp(`^${label}`), { selector: 'label' }).textContent
const saveButton = () => screen.getByRole('button', { name: /^Sav/ })
const where = () => screen.getByTestId('location').textContent
// Set a text field in one change event: fast, for tests not about typing.
const setValue = (label, value) => fireEvent.change(field(label), { target: { value } })
const pdf = (name = 'pan.pdf') => new File([new Uint8Array(10)], name, { type: 'application/pdf' })

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// Backend wording, typed out so a change on either side fails here.
const PAN_CARD_NEW_NUMBER = 'Upload the PAN card copy for the new PAN number.'
const GST_CERT_NEW_NUMBER = 'Upload the GST certificate for the new GST number.'
const PAN_REQUIRED = 'PAN card copy is required.'
const GST_CERT_WITHOUT_NUMBER =
  'A GST certificate was uploaded but no GST number was entered. Enter the GST number or remove the certificate.'
const GST_NOTE = 'Saving will delete the GST certificate on file.'
const TRY_AGAIN = 'Please try again in a moment.'
const DOCS_HINT = 'PDF, JPG or PNG, max 2 MB each'
const KEEP_HINT = 'Leave empty to keep the current file.'

// Fails the test on any React warning (act(), unmounted updates, keys).
let consoleError
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error')
})
afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled()
})

describe('QA edit form: stars and the GST note follow the typing', () => {
  it('PAN card star: on for a new PAN, off for the same PAN in lower case, with spaces or HTML', async () => {
    fakeBackend()
    renderAt()
    await formReady()
    expect(labelText('PAN card copy')).toBe('PAN card copy')
    setValue('PAN number', 'ZZZZZ9999Z')
    expect(labelText('PAN card copy')).toBe('PAN card copy *')
    expect(field('PAN card copy')).toHaveAttribute('aria-required', 'true')
    for (const same of ['abcde1234f', '  ABCDE1234F  ', '<b>abcde1234f</b>']) {
      setValue('PAN number', same)
      expect(labelText('PAN card copy')).toBe('PAN card copy')
      expect(field('PAN card copy')).not.toHaveAttribute('aria-required')
    }
  })

  it('GST certificate star: same number (any case) off, new number on, blank off', async () => {
    fakeBackend()
    renderAt()
    await formReady()
    setValue('GST number', ' 27abcde1234f1z5 ')
    expect(labelText('GST certificate')).toBe('GST certificate')
    setValue('GST number', '29ABCDE1234F1Z5')
    expect(labelText('GST certificate')).toBe('GST certificate *')
    setValue('GST number', '')
    expect(labelText('GST certificate')).toBe('GST certificate')
  })

  it('same GST number but no certificate on file: the certificate is starred and Save is blocked', async () => {
    const fetchMock = fakeBackend({ stored: detail({ documents: [panCard] }) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    expect(labelText('GST certificate')).toBe('GST certificate *')
    await user.click(saveButton())
    expect(putCalls(fetchMock)).toHaveLength(0)
    expect(field('GST certificate')).toHaveFocus()
    expect(field('GST certificate')).toHaveAccessibleDescription(
      `${DOCS_HINT} GST certificate is required when a GST number is entered.`,
    )
  })

  it('the GST note shows for blank, spaces only and HTML only, and goes away for any real text', async () => {
    fakeBackend()
    renderAt()
    await formReady()
    for (const blank of ['', '   ', '<b></b>', '<script>x</script>']) {
      setValue('GST number', blank)
      expect(screen.getByText(GST_NOTE)).toBeInTheDocument()
    }
    setValue('GST number', 'X')
    expect(screen.queryByText(GST_NOTE)).toBeNull()
  })

  it('the GST note: exact text, read by screen readers, not marked invalid, not in role=alert', async () => {
    fakeBackend()
    renderAt()
    await formReady()
    setValue('GST number', '')
    const note = screen.getByText(GST_NOTE)
    expect(note).toHaveTextContent(/^Saving will delete the GST certificate on file\.$/)
    expect(note.id).toBeTruthy()
    expect(field('GST number').getAttribute('aria-describedby').split(' ')).toContain(note.id)
    expect(field('GST number')).toHaveAccessibleDescription(GST_NOTE)
    expect(field('GST number')).not.toHaveAttribute('aria-invalid')
    expect(note.closest('[role="alert"]')).toBeNull()
    expect(note).not.toHaveClass('field-error')
  })

  it('with notes, hints and errors all showing: every aria-describedby id exists and no id repeats', async () => {
    fakeBackend({ stored: detail({ documents: [panCard, gstCertificate, cheque] }) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    setValue('PAN number', 'ZZZZZ9999Z')
    setValue('GST number', '')
    setValue('Vendor name', '')
    await user.click(saveButton())
    expect(screen.getByText(GST_NOTE)).toBeInTheDocument()
    for (const element of document.querySelectorAll('[aria-describedby]')) {
      for (const id of element.getAttribute('aria-describedby').split(' ')) {
        expect(document.getElementById(id)).not.toBeNull()
      }
    }
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('no GST note when no certificate is on file, even with the box blank', async () => {
    fakeBackend({ stored: detail({ documents: [panCard] }) })
    renderAt()
    await formReady()
    setValue('GST number', '')
    expect(screen.queryByText(GST_NOTE)).toBeNull()
  })
})

describe('QA edit form: rechecks on blur', () => {
  it('new PAN -> Save error; the old PAN typed back in lower case with spaces, then Tab: error gone', async () => {
    fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.clear(field('PAN number'))
    await user.type(field('PAN number'), 'ZZZZZ9999Z')
    await user.click(saveButton())
    expect(field('PAN card copy')).toHaveAccessibleDescription(`${DOCS_HINT} ${KEEP_HINT} ${PAN_CARD_NEW_NUMBER}`)

    await user.clear(field('PAN number'))
    await user.type(field('PAN number'), ' abcde1234f ')
    await user.tab()
    expect(screen.queryByText(PAN_CARD_NEW_NUMBER)).toBeNull()
    expect(field('PAN card copy')).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('new GST -> Save error; the GST box cleared and left: the certificate error goes', async () => {
    fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.clear(field('GST number'))
    await user.type(field('GST number'), '29ABCDE1234F1Z5')
    await user.click(saveButton())
    expect(screen.getAllByText(new RegExp(GST_CERT_NEW_NUMBER)).length).toBeGreaterThan(0)
    await user.clear(field('GST number'))
    await user.tab()
    expect(screen.queryByText(new RegExp(GST_CERT_NEW_NUMBER))).toBeNull()
    expect(screen.getByText(GST_NOTE)).toBeInTheDocument()
  })

  it('a certificate chosen with a cleared GST: typing the stored GST back and leaving clears the error', async () => {
    fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.clear(field('GST number'))
    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    expect(field('GST certificate')).toHaveAccessibleDescription(expect.stringContaining(GST_CERT_WITHOUT_NUMBER))
    await user.type(field('GST number'), '27ABCDE1234F1Z5')
    await user.tab()
    expect(field('GST certificate')).not.toHaveAttribute('aria-invalid')
  })
})

describe('QA edit form: choosing and clearing files', () => {
  it('new PAN: a chosen card clears the error; clearing the picker brings it back at once; nothing sent', async () => {
    const fetchMock = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    setValue('PAN number', 'ZZZZZ9999Z')
    await user.upload(field('PAN card copy'), pdf())
    expect(field('PAN card copy')).not.toHaveAttribute('aria-invalid')
    fireEvent.change(field('PAN card copy'), { target: { files: [] } })
    expect(field('PAN card copy')).toHaveAccessibleDescription(expect.stringContaining(PAN_CARD_NEW_NUMBER))
    await user.click(saveButton())
    expect(putCalls(fetchMock)).toHaveLength(0)
  })

  it('same PAN: a card chosen then cleared leaves no error and is not sent', async () => {
    const fetchMock = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.upload(field('PAN card copy'), pdf())
    fireEvent.change(field('PAN card copy'), { target: { files: [] } })
    expect(field('PAN card copy')).not.toHaveAttribute('aria-invalid')
    await user.click(saveButton())
    await waitFor(() => expect(putCalls(fetchMock)).toHaveLength(1))
    expect(putCalls(fetchMock)[0][1].body.has('pan_card')).toBe(false)
  })

  it('an empty, a too-large and a .exe file on edit get the same messages as on create', async () => {
    const fetchMock = fakeBackend()
    const user = userEvent.setup({ applyAccept: false })
    renderAt()
    await formReady()
    await user.upload(field('PAN card copy'), new File([], 'empty.pdf', { type: 'application/pdf' }))
    await user.upload(
      field('GST certificate'),
      new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.pdf', { type: 'application/pdf' }),
    )
    await user.upload(field('Cancelled cheque'), new File(['MZ'], 'setup.exe', { type: 'application/x-msdownload' }))
    expect(field('PAN card copy')).toHaveAccessibleDescription(`${DOCS_HINT} ${KEEP_HINT} The file is empty.`)
    expect(field('GST certificate')).toHaveAccessibleDescription(
      `${DOCS_HINT} ${KEEP_HINT} The file is too large. The maximum size is 2 MB.`,
    )
    expect(field('Cancelled cheque')).toHaveAccessibleDescription(
      `${DOCS_HINT} Only PDF, JPG or PNG files are allowed.`,
    )
    await user.click(saveButton())
    expect(putCalls(fetchMock)).toHaveLength(0)
  })

  it('a vendor with no PAN card on file: the card is starred and required (PAN unchanged)', async () => {
    const fetchMock = fakeBackend({ stored: detail({ documents: [gstCertificate] }) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    expect(labelText('PAN card copy')).toBe('PAN card copy *')
    await user.click(saveButton())
    expect(putCalls(fetchMock)).toHaveLength(0)
    expect(field('PAN card copy')).toHaveAccessibleDescription(`${DOCS_HINT} ${PAN_REQUIRED}`)
  })
})

describe('QA edit form: documents on file', () => {
  it('each "On file" line has a View link to /documents/{id}, a new tab and noopener noreferrer', async () => {
    fakeBackend({ stored: detail({ documents: [panCard, gstCertificate, cheque] }) })
    renderAt()
    await formReady()
    const links = [
      ['View the PAN card copy on file', 11, '20 Dec 2026'],
      ['View the GST certificate on file', 12, '21 Dec 2026'],
      ['View the Cancelled cheque on file', 13, '22 Dec 2026'],
    ]
    for (const [name, id, date] of links) {
      const link = screen.getByRole('link', { name })
      expect(link).toHaveAttribute('href', `http://localhost:8000/documents/${id}`)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      expect(link.closest('p')).toHaveTextContent(`On file: uploaded ${date} · View`)
    }
    expect(field('Cancelled cheque')).toHaveAccessibleDescription(`${DOCS_HINT} ${KEEP_HINT}`)
  })

  it('a vendor with no cheque shows no "On file" line for it, and unknown doc types are ignored', async () => {
    const odd = { id: 99, doc_type: 'PASSPORT', uploaded_at: '2026-12-22T09:00:00' }
    fakeBackend({ stored: detail({ documents: [panCard, odd] }) })
    renderAt()
    await formReady()
    expect(screen.getAllByText(/^On file:/)).toHaveLength(1)
    expect(screen.queryByRole('link', { name: /Cancelled cheque/ })).toBeNull()
    expect(document.querySelector('a[href$="/documents/99"]')).toBeNull()
  })
})

describe('QA edit save: what is sent', () => {
  it('no changes: all ten text fields as stored, no files, PUT to /vendors/5', async () => {
    const fetchMock = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.click(saveButton())
    await waitFor(() => expect(where()).toBe('/vendors/5'))
    const [[url, options]] = putCalls(fetchMock)
    expect(url).toBe('http://localhost:8000/vendors/5')
    expect([...options.body.entries()]).toEqual([
      ['name', 'Acme Traders'],
      ['email', 'contact@acme.co.in'],
      ['phone', '9876543210'],
      ['pan_number', 'ABCDE1234F'],
      ['gst_number', '27ABCDE1234F1Z5'],
      ['category', 'Logistics'],
      ['address', '12 MG Road'],
      ['city', 'Pune'],
      ['pincode', '411001'],
      ['status', 'Active'],
    ])
  })

  it('a stored GST of null is sent back as an empty gst_number', async () => {
    const fetchMock = fakeBackend({ stored: detail({ gst_number: null, documents: [panCard] }) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.click(saveButton())
    await waitFor(() => expect(putCalls(fetchMock)).toHaveLength(1))
    expect(putCalls(fetchMock)[0][1].body.get('gst_number')).toBe('')
  })

  it('a new PAN and GST with both files, plus a cheque, sends all three files', async () => {
    const fetchMock = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    setValue('PAN number', 'zzzzz9999z')
    setValue('GST number', '29ABCDE1234F1Z5')
    await user.upload(field('PAN card copy'), pdf('pan.pdf'))
    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    await user.upload(field('Cancelled cheque'), pdf('cheque.pdf'))
    await user.click(saveButton())
    await waitFor(() => expect(putCalls(fetchMock)).toHaveLength(1))
    const body = putCalls(fetchMock)[0][1].body
    expect(body.get('pan_number')).toBe('zzzzz9999z')
    expect(body.get('pan_card').name).toBe('pan.pdf')
    expect(body.get('gst_certificate').name).toBe('gst.pdf')
    expect(body.get('cancelled_cheque').name).toBe('cheque.pdf')
  })

  it('clearing GST (certificate on file) sends gst_number "" and no certificate', async () => {
    const fetchMock = fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    setValue('GST number', '   ')
    await user.click(saveButton())
    await waitFor(() => expect(putCalls(fetchMock)).toHaveLength(1))
    const body = putCalls(fetchMock)[0][1].body
    // Sent as typed; the server trims it to NULL like validation.js does.
    expect(body.get('gst_number').trim()).toBe('')
    expect(body.has('gst_certificate')).toBe(false)
  })
})

describe('QA edit save: server answers', () => {
  it.each([
    ['pan_card', 'PAN card copy'],
    ['gst_certificate', 'GST certificate'],
    ['cancelled_cheque', 'Cancelled cheque'],
  ])('"Please try again in a moment." on %s shows next to it and the values stay', async (key, label) => {
    fakeBackend({ onPut: () => Promise.resolve(jsonResponse({ errors: { [key]: TRY_AGAIN } }, 422)) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    setValue('City', 'Mumbai')
    await user.click(saveButton())
    await waitFor(() => expect(field(label)).toHaveFocus())
    expect(field(label)).toHaveAttribute('aria-invalid', 'true')
    expect(field(label)).toHaveAccessibleDescription(expect.stringContaining(TRY_AGAIN))
    expect(within(screen.getByRole('alert')).getByRole('link', { name: `${label}: ${TRY_AGAIN}` })).toBeInTheDocument()
    expect(field('City')).toHaveValue('Mumbai')
    expect(where()).toBe('/vendors/5/edit')
  })

  it('duplicate email, PAN and GST from another vendor show next to their fields, focus on Email', async () => {
    const duplicates = {
      email: 'This email is already registered.',
      pan_number: 'This PAN number is already registered.',
      gst_number: 'This GST number is already registered.',
    }
    fakeBackend({ onPut: () => Promise.resolve(jsonResponse({ errors: duplicates }, 422)) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.click(saveButton())
    await waitFor(() => expect(field('Email')).toHaveFocus())
    expect(field('Email')).toHaveAccessibleDescription(duplicates.email)
    expect(field('PAN number')).toHaveAccessibleDescription(`e.g. ABCDE1234F ${duplicates.pan_number}`)
    expect(field('GST number')).toHaveAccessibleDescription(duplicates.gst_number)
    expect(field('Vendor name')).not.toHaveAttribute('aria-invalid')
    // A server message stays when the field is only visited, not changed.
    await user.click(field('Email'))
    await user.tab()
    expect(field('Email')).toHaveAccessibleDescription(duplicates.email)
  })

  it('a 404 on save shows "Vendor not found", stays on the address, no "Saving…" left', async () => {
    fakeBackend({ onPut: () => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)) })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.click(saveButton())
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
    expect(screen.queryByText('Saving…')).toBeNull()
    expect(where()).toBe('/vendors/5/edit')
  })

  it.each([
    ['500', () => Promise.resolve(jsonResponse({ detail: 'boom' }, 500)), 'The server had a problem (error 500). Please try again.'],
    ['a network failure', () => Promise.reject(new TypeError('Failed to fetch')), NETWORK_ERROR],
    ['200 with no documents', () => Promise.resolve(jsonResponse(detail({ documents: undefined }))), BAD_ANSWER_ERROR],
    ['200 with id as text', () => Promise.resolve(jsonResponse(detail({ id: '5' }))), BAD_ANSWER_ERROR],
    ['200 with id 0', () => Promise.resolve(jsonResponse(detail({ id: 0 }))), BAD_ANSWER_ERROR],
    ['200 with a null document', () => Promise.resolve(jsonResponse(detail({ documents: [null] }))), BAD_ANSWER_ERROR],
    ['200 with body null', () => Promise.resolve(jsonResponse(null)), BAD_ANSWER_ERROR],
    [
      '200 with a non-JSON body',
      () => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('bad')) }),
      BAD_ANSWER_ERROR,
    ],
    ['422 with an empty errors map', () => Promise.resolve(jsonResponse({ errors: {} }, 422)), REJECTED_ERROR],
  ])('%s: message at the top, values and chosen file kept, Save works again', async (_name, answer, message) => {
    let puts = 0
    fakeBackend({
      onPut: () => {
        puts += 1
        return puts === 1 ? answer() : Promise.resolve(jsonResponse(detail()))
      },
    })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    setValue('City', 'Mumbai')
    await user.upload(field('Cancelled cheque'), pdf('cheque.pdf'))
    await user.click(saveButton())
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(message)
    expect(alert).toHaveFocus()
    expect(field('City')).toHaveValue('Mumbai')
    expect(field('Cancelled cheque').files[0].name).toBe('cheque.pdf')
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0)
    expect(where()).toBe('/vendors/5/edit')
    await user.click(saveButton())
    await waitFor(() => expect(where()).toBe('/vendors/5'))
  })
})

describe('QA edit save: one request at a time, and leaving early', () => {
  it('three synchronous submits (before React redraws) send one PUT', async () => {
    const answer = deferred()
    const fetchMock = fakeBackend({ onPut: () => answer.promise })
    renderAt()
    await formReady()
    const form = saveButton().closest('form')
    fireEvent.submit(form)
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(putCalls(fetchMock)).toHaveLength(1)
    await act(async () => answer.resolve(jsonResponse(detail())))
    await waitFor(() => expect(where()).toBe('/vendors/5'))
    expect(putCalls(fetchMock)).toHaveLength(1)
  })

  it('Enter twice in a field sends one PUT', async () => {
    const answer = deferred()
    const fetchMock = fakeBackend({ onPut: () => answer.promise })
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.type(field('Pincode'), '{Enter}{Enter}')
    expect(putCalls(fetchMock)).toHaveLength(1)
    await act(async () => answer.resolve(jsonResponse(detail())))
    await waitFor(() => expect(where()).toBe('/vendors/5'))
  })

  it.each([
    ['a late 200', (answer) => answer.resolve(jsonResponse(detail()))],
    ['a late 422', (answer) => answer.resolve(jsonResponse({ errors: { email: 'x' } }, 422))],
    ['a late 500', (answer) => answer.resolve(jsonResponse({}, 500))],
    ['a late network failure', (answer) => answer.reject(new TypeError('Failed to fetch'))],
  ])('%s after the page is gone: no navigation and no React warning', async (_name, finish) => {
    const answer = deferred()
    fakeBackend({ onPut: () => answer.promise })
    const user = userEvent.setup()
    const { unmount } = renderAt()
    await formReady()
    await user.click(saveButton())
    unmount()
    await act(async () => finish(answer))
    // consoleError is checked in afterEach.
  })

  it('a late 200 after Back to the list does not move the admin', async () => {
    const answer = deferred()
    const fetchMock = mockFetch((url, options = {}) => {
      if (options.method === 'PUT') return answer.promise
      if (url.includes('/vendors?') || url.endsWith('/vendors')) {
        return Promise.resolve(jsonResponse({ items: [], page: 1, page_size: 10, total: 0, total_pages: 0 }))
      }
      return Promise.resolve(jsonResponse(detail()))
    })
    const user = userEvent.setup()
    renderAt(['/vendors', '/vendors/5/edit'], { index: 1 })
    await formReady()
    await user.click(saveButton())
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    expect(where()).toBe('/vendors')
    await act(async () => answer.resolve(jsonResponse(detail())))
    expect(where()).toBe('/vendors')
    expect(putCalls(fetchMock)).toHaveLength(1)
  })

  it('/vendors/007/edit loads 007, saves to 007 and lands on /vendors/7', async () => {
    const fetchMock = fakeBackend({ stored: detail({ id: 7 }) })
    const user = userEvent.setup()
    renderAt(['/vendors/007/edit'])
    await formReady()
    expect(getCalls(fetchMock)[0][0]).toBe('http://localhost:8000/vendors/007')
    await user.click(saveButton())
    await waitFor(() => expect(where()).toBe('/vendors/7'))
    expect(putCalls(fetchMock)[0][0]).toBe('http://localhost:8000/vendors/007')
    expect(await screen.findByText('Vendor updated.')).toBeInTheDocument()
  })

  it('works under StrictMode: save lands on the detail page with "Vendor updated."', async () => {
    const fetchMock = fakeBackend()
    const user = userEvent.setup()
    renderAt(['/vendors/5/edit'], { strict: true })
    await formReady()
    await user.click(saveButton())
    await waitFor(() => expect(where()).toBe('/vendors/5'))
    expect(await screen.findByRole('status')).toHaveTextContent('Vendor updated.')
    expect(putCalls(fetchMock)).toHaveLength(1)
  })
})

describe('QA edit page: loading', () => {
  it.each(['abc', '-1', '1.5', '5a', '%2e%2e', '%20%205', '%EF%BC%95', '%E0%A5%AB', '1e3'])(
    '/vendors/%s/edit sends no request and shows "Vendor not found"',
    async (id) => {
      const fetchMock = fakeBackend()
      renderAt([`/vendors/${id}/edit`])
      expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
      expect(fetchMock).not.toHaveBeenCalled()
      expect(screen.queryByRole('button', { name: /^Sav/ })).toBeNull()
    },
  )

  it('a 404 on load shows "Vendor not found" and no Try again', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    renderAt()
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('a 500, then Try again: Loading… shows, then the filled form', async () => {
    const second = deferred()
    let calls = 0
    mockFetch(() => {
      calls += 1
      return calls === 1 ? Promise.resolve(jsonResponse({}, 500)) : second.promise
    })
    const user = userEvent.setup()
    renderAt()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The server had a problem (error 500). Please try again.',
    )
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    await act(async () => second.resolve(jsonResponse(detail())))
    await formReady()
    expect(field('Vendor name')).toHaveValue('Acme Traders')
  })

  it('a bad 200 on load (no documents) shows the bad-answer message, not a crash', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(detail({ documents: null }))))
    renderAt()
    expect(await screen.findByRole('alert')).toHaveTextContent(BAD_ANSWER_ERROR)
  })

  it('switching from vendor 5 to 6 while 5 is loading: the late answer for 5 is dropped', async () => {
    const five = deferred()
    const six = deferred()
    mockFetch((url) => (url.endsWith('/vendors/5') ? five.promise : six.promise))
    const user = userEvent.setup()
    renderAt()
    await user.click(screen.getByRole('button', { name: 'test-go-6' }))
    await act(async () => six.resolve(jsonResponse(detail({ id: 6, name: 'Sixth Vendor' }))))
    await formReady()
    await act(async () => five.resolve(jsonResponse(detail())))
    expect(field('Vendor name')).toHaveValue('Sixth Vendor')
    expect(where()).toBe('/vendors/6/edit')
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/vendors/6')
  })

  it('values typed for vendor 5 do not carry over to vendor 6', async () => {
    mockFetch((url) =>
      Promise.resolve(jsonResponse(url.endsWith('/vendors/5') ? detail() : detail({ id: 6, name: 'Sixth Vendor' }))),
    )
    const user = userEvent.setup()
    renderAt()
    await formReady()
    setValue('Vendor name', 'Typed for five')
    await user.click(screen.getByRole('button', { name: 'test-go-6' }))
    await waitFor(() => expect(field('Vendor name')).toHaveValue('Sixth Vendor'))
  })
})

describe('QA detail page: Edit link and "Vendor updated."', () => {
  it('the Edit link uses the id from the server: /vendors/007 links to /vendors/7/edit', async () => {
    fakeBackend({ stored: detail({ id: 7 }) })
    renderAt(['/vendors/007'])
    const edit = await screen.findByRole('link', { name: 'Edit' })
    expect(edit).toHaveAttribute('href', '/vendors/7/edit')
  })

  it('no Edit link while loading, on a 404 or on an error', async () => {
    const answer = deferred()
    mockFetch(() => answer.promise)
    renderAt(['/vendors/5'])
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull()
    await act(async () => answer.resolve(jsonResponse({ error: 'Vendor not found.' }, 404)))
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull()
  })

  it.each([false, true])('StrictMode %s: "Vendor updated." shows once, the state is cleared, Back/Forward do not bring it back', async (strict) => {
    fakeBackend()
    const user = userEvent.setup()
    renderAt(['/vendors/5/edit'], { strict })
    await formReady()
    await user.click(saveButton())
    expect(await screen.findByRole('status')).toHaveTextContent('Vendor updated.')
    expect(screen.getAllByText('Vendor updated.')).toHaveLength(1)
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('null'))
    // The message stays while the admin is on the page.
    expect(screen.getByText('Vendor updated.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await formReady()
    await user.click(screen.getByRole('button', { name: 'test-forward' }))
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(where()).toBe('/vendors/5')
    expect(screen.queryByText('Vendor updated.')).toBeNull()
  })

  it('a refresh (the same entry with its state already cleared) shows no message', async () => {
    fakeBackend()
    renderAt([{ pathname: '/vendors/5', state: null }])
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(screen.queryByText('Vendor updated.')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it.each([false, true])('StrictMode %s: "Vendor created." still shows once', async (strict) => {
    fakeBackend()
    renderAt([{ pathname: '/vendors/5', state: { created: true } }], { strict })
    expect(await screen.findByRole('status')).toHaveTextContent(/^Vendor created\.$/)
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('null'))
    expect(screen.getAllByText('Vendor created.')).toHaveLength(1)
  })

  it('Cancel from the edit page shows no message on the detail page', async () => {
    fakeBackend()
    const user = userEvent.setup()
    renderAt()
    await formReady()
    await user.click(screen.getByRole('link', { name: 'Cancel' }))
    await screen.findByRole('heading', { name: /Acme Traders/ })
    expect(screen.queryByRole('status')).toBeNull()
  })
})
