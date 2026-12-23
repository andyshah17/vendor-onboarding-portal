// QA (T6b): attacks on the create-vendor page at /vendors/new.
// Expected behaviour comes from CLAUDE.md (Validation, API responses) and
// the backend (validation.py, files.py, vendors.check_files, main.py).
import { StrictMode } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { BAD_ANSWER_ERROR, NETWORK_ERROR } from '../api'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname}</div>
}

function renderForm({ strict = false } = {}) {
  const tree = (
    <MemoryRouter initialEntries={['/vendors/new']}>
      <AppRoutes />
      <LocationDisplay />
    </MemoryRouter>
  )
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree)
}

const field = (label) => screen.getByLabelText(new RegExp(`^${label}`))
const saveButton = () => screen.getByRole('button', { name: /^Sav/ })
const where = () => screen.getByTestId('location').textContent

const fileOf = (name, size, type) => new File([new Uint8Array(size)], name, { type })
const pdf = (name = 'pan.pdf', size = 10) => fileOf(name, size, 'application/pdf')

const DOCS_HINT = 'PDF, JPG or PNG, max 2 MB each'
const MB2 = 2 * 1024 * 1024

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const TEXT = {
  'Vendor name': 'Acme Traders',
  Email: 'contact@acme.co.in',
  Phone: '+91 98765 43210',
  'PAN number': 'abcde1234f',
  Address: '12 MG Road',
  City: 'Pune',
  Pincode: '411001',
}

// Fills the form with valid values. The text goes in with fireEvent.change
// (one change per field), not user.type (one event per letter): none of
// the tests using this helper is about typing, and letter-by-letter
// typing made them take 2-3 s each, close to Vitest's 5 s limit when the
// whole suite runs in parallel (changed in T6d QA). Tests about typing
// still use user.type themselves.
async function fillValid(user, { gst = '', pan = pdf() } = {}) {
  for (const [label, value] of Object.entries(TEXT)) fireEvent.change(field(label), { target: { value } })
  if (gst) fireEvent.change(field('GST number'), { target: { value: gst } })
  await user.selectOptions(field('Category'), 'Logistics')
  if (pan) await user.upload(field('PAN card copy'), pan)
}

// Fails the test on React warnings ("state update on an unmounted
// component", act() warnings, key warnings...).
let consoleError
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error')
})
afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled()
})

// Every typed value and chosen file must still be there after a failure.
function expectValuesKept() {
  for (const [label, value] of Object.entries(TEXT)) expect(field(label)).toHaveValue(value)
  expect(field('Category')).toHaveValue('Logistics')
  expect(field('PAN card copy').files[0]?.name).toBe('pan.pdf')
}

// Route POST /vendors to `onPost`, GET /vendors to an empty list.
function mockApi(onPost) {
  return mockFetch((url, options = {}) => {
    if (options.method === 'POST') return onPost(url, options)
    return Promise.resolve(jsonResponse(listPage([])))
  })
}
const posts = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST')

describe('QA files on the form', () => {
  it('a PAN card of exactly 2 MB is accepted and sent', async () => {
    const fetchMock = mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user, { pan: pdf('pan.pdf', MB2) })
    expect(field('PAN card copy')).not.toHaveAttribute('aria-invalid')
    await user.click(saveButton())
    await waitFor(() => expect(where()).toBe('/vendors/9'))
    expect(posts(fetchMock)[0][1].body.get('pan_card').size).toBe(MB2)
  })

  it('2 MB + 1 byte is rejected next to the field and nothing is sent', async () => {
    const fetchMock = mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user, { pan: pdf('pan.pdf', MB2 + 1) })
    expect(field('PAN card copy')).toHaveAttribute('aria-invalid', 'true')
    expect(field('PAN card copy')).toHaveAccessibleDescription(
      `${DOCS_HINT} The file is too large. The maximum size is 2 MB.`,
    )
    await user.click(saveButton())
    expect(field('PAN card copy')).toHaveFocus()
    expect(posts(fetchMock)).toHaveLength(0)
  })

  it('an empty file says "The file is empty."', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.upload(field('Cancelled cheque'), pdf('cheque.pdf', 0))
    expect(field('Cancelled cheque')).toHaveAccessibleDescription(`${DOCS_HINT} The file is empty.`)
  })

  it.each([
    ['PAN.PDF', ''],
    ['scan.JPEG', 'image/jpeg'],
    ['scan', 'image/png'],
    ['scan.txt', 'application/pdf'],
    ['scan.pdf', 'application/octet-stream'],
  ])('%s (type %j) passes the browser hint', async (name, type) => {
    const user = userEvent.setup({ applyAccept: false })
    renderForm()
    await user.upload(field('PAN card copy'), fileOf(name, 10, type))
    expect(field('PAN card copy')).not.toHaveAttribute('aria-invalid')
  })

  it('a .txt file with a text type is rejected by the browser hint', async () => {
    const user = userEvent.setup({ applyAccept: false })
    renderForm()
    await user.upload(field('PAN card copy'), fileOf('notes.txt', 10, 'text/plain'))
    expect(field('PAN card copy')).toHaveAccessibleDescription(`${DOCS_HINT} Only PDF, JPG or PNG files are allowed.`)
  })

  it('an .exe renamed to .pdf gets through the browser; the server 422 shows next to PAN card and the file is kept', async () => {
    let calls = 0
    const fetchMock = mockApi(() => {
      calls += 1
      return Promise.resolve(
        calls === 1
          ? jsonResponse({ errors: { pan_card: 'Only PDF, JPG or PNG files are allowed.' } }, 422)
          : jsonResponse(vendor({ id: 4 }), 201),
      )
    })
    const user = userEvent.setup()
    renderForm()
    const fake = new File(['MZ\x90\x00 this is a windows program'], 'pan.pdf', { type: 'application/pdf' })
    await fillValid(user, { pan: fake })
    await user.click(saveButton())
    await waitFor(() => expect(field('PAN card copy')).toHaveFocus())
    expect(field('PAN card copy')).toHaveAttribute('aria-invalid', 'true')
    expect(field('PAN card copy')).toHaveAccessibleDescription(`${DOCS_HINT} Only PDF, JPG or PNG files are allowed.`)
    expect(within(screen.getByRole('alert')).getByText(/PAN card copy: Only PDF/)).toBeInTheDocument()
    expectValuesKept()
    // Save again: the same file goes again (the server decides again).
    await user.click(saveButton())
    await waitFor(() => expect(where()).toBe('/vendors/4'))
    expect(posts(fetchMock)[1][1].body.get('pan_card')).toBe(fake)
  })

  it('cancelling the picker clears the chosen PAN card: required again, nothing sent', async () => {
    const fetchMock = mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    fireEvent.change(field('PAN card copy'), { target: { files: [] } })
    expect(field('PAN card copy')).toHaveAccessibleDescription(`${DOCS_HINT} PAN card copy is required.`)
    await user.click(saveButton())
    expect(posts(fetchMock)).toHaveLength(0)
  })

  it('a cleared optional cheque is not sent', async () => {
    const fetchMock = mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.upload(field('Cancelled cheque'), pdf('cheque.pdf'))
    fireEvent.change(field('Cancelled cheque'), { target: { files: [] } })
    expect(field('Cancelled cheque')).not.toHaveAttribute('aria-invalid')
    await user.click(saveButton())
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    expect(posts(fetchMock)[0][1].body.has('cancelled_cheque')).toBe(false)
  })
})

describe('QA GST number and certificate', () => {
  it('GST typed, certificate chosen, GST cleared -> certificate error on Save, nothing sent', async () => {
    const fetchMock = mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user, { gst: '27ABCDE1234F1Z5' })
    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    await user.clear(field('GST number'))
    await user.click(saveButton())
    expect(field('GST certificate')).toHaveAccessibleDescription(
      `${DOCS_HINT} A GST certificate was uploaded but no GST number was entered. Enter the GST number or remove the certificate.`,
    )
    expect(field('GST certificate')).toHaveFocus()
    expect(posts(fetchMock)).toHaveLength(0)
  })

  it('GST cleared and left: the certificate message appears at once on blur', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.type(field('GST number'), '27ABCDE1234F1Z5')
    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    expect(field('GST certificate')).not.toHaveAttribute('aria-invalid')
    await user.clear(field('GST number'))
    await user.tab()
    expect(field('GST certificate')).toHaveAttribute('aria-invalid', 'true')
  })

  it('a certificate with no GST number is flagged as soon as it is chosen', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    expect(field('GST certificate')).toHaveAccessibleDescription(
      `${DOCS_HINT} A GST certificate was uploaded but no GST number was entered. Enter the GST number or remove the certificate.`,
    )
  })

  it('a whitespace-only GST number counts as empty: certificate refused, and not required', async () => {
    const fetchMock = mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.type(field('GST number'), '   ')
    // No star: the certificate is not required for blanks.
    expect(screen.getByText(/^GST certificate/, { selector: 'label' })).not.toHaveTextContent('*')
    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    expect(field('GST certificate')).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(field('GST certificate'), { target: { files: [] } })
    expect(field('GST certificate')).not.toHaveAttribute('aria-invalid')
    await user.click(saveButton())
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
  })

  it('an invalid GST number still asks for the certificate (same as check_files)', async () => {
    const fetchMock = mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user, { gst: '27abc' })
    await user.click(saveButton())
    expect(field('GST number')).toHaveAttribute('aria-invalid', 'true')
    expect(field('GST certificate')).toHaveAccessibleDescription(
      `${DOCS_HINT} GST certificate is required when a GST number is entered.`,
    )
    expect(posts(fetchMock)).toHaveLength(0)
  })
})

describe('QA one request at a time', () => {
  it('two synchronous submits (before React redraws) send exactly one request', async () => {
    const answer = deferred()
    const fetchMock = mockApi(() => answer.promise)
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    const form = saveButton().closest('form')
    fireEvent.submit(form)
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(posts(fetchMock)).toHaveLength(1)
    expect(saveButton()).toBeDisabled()
    expect(saveButton()).toHaveTextContent('Saving…')
    answer.resolve(jsonResponse(vendor({ id: 3 }), 201))
    expect(await screen.findByText('Vendor created.')).toBeInTheDocument()
    expect(posts(fetchMock)).toHaveLength(1)
  })

  it('Enter twice in a field sends once', async () => {
    const answer = deferred()
    const fetchMock = mockApi(() => answer.promise)
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.type(field('Pincode'), '{Enter}{Enter}')
    expect(posts(fetchMock)).toHaveLength(1)
    answer.resolve(jsonResponse(vendor({ id: 3 }), 201))
    await waitFor(() => expect(where()).toBe('/vendors/3'))
  })

  it('works under StrictMode (mounted ref survives the double effect run)', async () => {
    mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 21 }), 201)))
    const user = userEvent.setup()
    renderForm({ strict: true })
    await fillValid(user)
    await user.click(saveButton())
    await waitFor(() => expect(where()).toBe('/vendors/21'))
    expect(screen.getByRole('status')).toHaveTextContent('Vendor created.')
  })
})

describe('QA server answers', () => {
  const ALL_FIELD_ERRORS = {
    name: 'Vendor name must be at least 3 characters.',
    email: 'This email is already registered.',
    phone: 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.',
    pan_number: 'This PAN number is already registered.',
    gst_number: 'This GST number is already registered.',
    category: 'Category must be one of: IT, Logistics, Manufacturing, Services.',
    address: 'Address must be at most 255 characters.',
    city: 'City must be at most 100 characters.',
    pincode: 'Pincode must be 6 digits and cannot start with 0.',
    status: 'Status must be Active or Inactive.',
    pan_card: 'The file is too large. The maximum size is 2 MB.',
    gst_certificate: 'Only PDF, JPG or PNG files are allowed.',
    cancelled_cheque: 'The file is empty.',
  }
  const LABEL = {
    name: 'Vendor name', email: 'Email', phone: 'Phone', pan_number: 'PAN number', gst_number: 'GST number',
    category: 'Category', address: 'Address', city: 'City', pincode: 'Pincode', status: 'Status',
    pan_card: 'PAN card copy', gst_certificate: 'GST certificate', cancelled_cheque: 'Cancelled cheque',
  }

  it('a 422 on every field marks every field, links each in the summary, focuses Vendor name', async () => {
    mockApi(() => Promise.resolve(jsonResponse({ errors: ALL_FIELD_ERRORS }, 422)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user, { gst: '27ABCDE1234F1Z5' })
    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    await user.upload(field('Cancelled cheque'), pdf('cheque.pdf'))
    await user.click(saveButton())
    await waitFor(() => expect(field('Vendor name')).toHaveFocus())
    for (const [key, message] of Object.entries(ALL_FIELD_ERRORS)) {
      const input = field(LABEL[key])
      expect(input).toHaveAttribute('aria-invalid', 'true')
      const ids = input.getAttribute('aria-describedby').split(' ')
      for (const id of ids) expect(document.getElementById(id)).not.toBeNull()
      expect(document.getElementById(ids.at(-1))).toHaveTextContent(message)
    }
    const summary = screen.getByRole('alert')
    expect(within(summary).getAllByRole('link')).toHaveLength(13)
    // Clicking a summary link focuses that field.
    await user.click(within(summary).getByRole('link', { name: /^Pincode:/ }))
    expect(field('Pincode')).toHaveFocus()
    expect(saveButton()).toBeEnabled()
    expectValuesKept()
  })

  it('a second identical 422 after a fix attempt shows the message again', async () => {
    const fetchMock = mockApi(() =>
      Promise.resolve(jsonResponse({ errors: { email: 'This email is already registered.' } }, 422)),
    )
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    await screen.findByText('This email is already registered.')
    await user.type(field('Email'), 'x')
    await user.tab()
    expect(screen.queryByText('This email is already registered.')).toBeNull()
    await user.click(saveButton())
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(2))
    expect(await screen.findByText('This email is already registered.')).toBeInTheDocument()
    expect(field('Email')).toHaveFocus()
  })

  it('a 422 message containing HTML is shown as text', async () => {
    mockApi(() => Promise.resolve(jsonResponse({ errors: { name: '<img src=x onerror=alert(1)>' } }, 422)))
    const user = userEvent.setup()
    renderForm()
    // Filled with fireEvent.change, not typed key by key: typing speed is
    // not what this test checks, and typing made it time out under load.
    for (const [label, value] of Object.entries(TEXT)) fireEvent.change(field(label), { target: { value } })
    await user.selectOptions(field('Category'), 'Logistics')
    await user.upload(field('PAN card copy'), pdf())
    await user.click(saveButton())
    await waitFor(() => expect(field('Vendor name')).toHaveAccessibleDescription('<img src=x onerror=alert(1)>'))
    expect(document.querySelector('img')).toBeNull()
  })

  it('non-text messages are dropped (no "[object Object]"), text ones still shown', async () => {
    mockApi(() =>
      Promise.resolve(
        jsonResponse({ errors: { email: ['a', 'b'], name: { x: 1 }, phone: 5, pan_number: 'Bad PAN.' } }, 422),
      ),
    )
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    await waitFor(() => expect(field('PAN number')).toHaveFocus())
    expect(document.body.textContent).not.toContain('[object Object]')
    expect(field('Email')).not.toHaveAttribute('aria-invalid')
    expect(field('Vendor name')).not.toHaveAttribute('aria-invalid')
  })

  // Documents what the admin sees for a 422 with nothing usable in it.
  it.each([
    ['empty errors map', () => jsonResponse({ errors: {} }, 422)],
    ['only non-text messages', () => jsonResponse({ errors: { email: ['x'] } }, 422)],
    ['no errors key', () => jsonResponse({ detail: 'nope' }, 422)],
    ['non-JSON body', () => ({ ok: false, status: 422, json: () => Promise.reject(new SyntaxError('x')) })],
  ])('422 with %s: general message at the top, no field highlighted, values kept', async (_name, answer) => {
    mockApi(() => Promise.resolve(answer()))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    const box = await screen.findByRole('alert')
    expect(box).toHaveTextContent('The server rejected the request. Please try again.')
    expect(box).toHaveFocus()
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0)
    expect(saveButton()).toBeEnabled()
    expectValuesKept()
  })

  it.each([
    ['no id', () => jsonResponse({ name: 'Acme' }, 201)],
    ['id as text "12"', () => jsonResponse({ id: '12' }, 201)],
    ['id 0', () => jsonResponse({ id: 0 }, 201)],
    ['id -1', () => jsonResponse({ id: -1 }, 201)],
    ['id 1.5', () => jsonResponse({ id: 1.5 }, 201)],
    ['id true', () => jsonResponse({ id: true }, 201)],
    ['id null', () => jsonResponse({ id: null }, 201)],
    ['body null', () => jsonResponse(null, 201)],
    ['body an array', () => jsonResponse([{ id: 3 }], 201)],
    ['body a number', () => jsonResponse(3, 201)],
    ['body a string', () => jsonResponse('3', 201)],
    ['non-JSON body', () => ({ ok: true, status: 201, json: () => Promise.reject(new SyntaxError('<html>')) })],
  ])('201 with %s: bad-answer message, stays on the form, values kept, Save works again', async (_name, answer) => {
    let calls = 0
    const fetchMock = mockApi(() => {
      calls += 1
      return Promise.resolve(calls === 1 ? answer() : jsonResponse(vendor({ id: 8 }), 201))
    })
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    const box = await screen.findByRole('alert')
    expect(box).toHaveTextContent(BAD_ANSWER_ERROR)
    expect(where()).toBe('/vendors/new')
    expectValuesKept()
    await user.click(saveButton())
    await waitFor(() => expect(where()).toBe('/vendors/8'))
    expect(posts(fetchMock)).toHaveLength(2)
  })

  it.each([
    [500, 'The server had a problem (error 500). Please try again.'],
    [503, 'The server had a problem (error 503). Please try again.'],
    [400, 'The server had a problem (error 400). Please try again.'],
    [413, 'The server had a problem (error 413). Please try again.'],
  ])('%i: page message, values and file kept, Save works again', async (status, message) => {
    let calls = 0
    const fetchMock = mockApi(() => {
      calls += 1
      return Promise.resolve(calls === 1 ? jsonResponse({ detail: 'x' }, status) : jsonResponse(vendor({ id: 6 }), 201))
    })
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('alert')).toHaveFocus()
    expectValuesKept()
    await user.click(saveButton())
    await waitFor(() => expect(where()).toBe('/vendors/6'))
    expect(posts(fetchMock)[1][1].body.get('pan_card').name).toBe('pan.pdf')
  })

  it('network failure mid-save (after Saving… shows): message, button back, values kept', async () => {
    const answer = deferred()
    mockApi(() => answer.promise)
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    expect(saveButton()).toHaveTextContent('Saving…')
    answer.reject(new TypeError('Failed to fetch'))
    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR)
    expect(saveButton()).toHaveTextContent('Save')
    expect(saveButton()).toBeEnabled()
    expectValuesKept()
  })

  it('the page error goes away when Save is pressed again', async () => {
    let calls = 0
    const second = deferred()
    mockApi(() => {
      calls += 1
      return calls === 1 ? Promise.resolve(jsonResponse({}, 500)) : second.promise
    })
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    await screen.findByText(/error 500/)
    await user.click(saveButton())
    expect(screen.queryByText(/error 500/)).toBeNull()
    second.resolve(jsonResponse(vendor({ id: 2 }), 201))
    await waitFor(() => expect(where()).toBe('/vendors/2'))
  })

  it('sends the text exactly as typed and every text field, even empty GST', async () => {
    const fetchMock = mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    const body = posts(fetchMock)[0][1].body
    expect(body.get('phone')).toBe('+91 98765 43210')
    expect(body.get('pan_number')).toBe('abcde1234f')
    expect(body.get('gst_number')).toBe('')
    expect(body.get('status')).toBe('Active')
    expect(body.has('gst_certificate')).toBe(false)
    expect([...body.keys()].sort()).toEqual(
      ['address', 'category', 'city', 'email', 'gst_number', 'name', 'pan_card', 'phone', 'pan_number', 'pincode', 'status'].sort(),
    )
  })
})

describe('QA Cancel while saving', () => {
  it('a late 201 after Cancel does not navigate away from the list', async () => {
    const answer = deferred()
    mockApi(() => answer.promise)
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    await user.click(screen.getByRole('link', { name: 'Cancel' }))
    expect(where()).toBe('/vendors')
    answer.resolve(jsonResponse(vendor({ id: 77 }), 201))
    await new Promise((r) => setTimeout(r, 20))
    expect(where()).toBe('/vendors')
    expect(screen.queryByText('Vendor created.')).toBeNull()
  })

  it('a late 422 after Cancel changes nothing and warns nothing', async () => {
    const first = deferred()
    mockApi(() => first.promise)
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    await user.click(screen.getByRole('link', { name: 'Cancel' }))
    first.resolve(jsonResponse({ errors: { email: 'This email is already registered.' } }, 422))
    await new Promise((r) => setTimeout(r, 20))
    expect(where()).toBe('/vendors')
    expect(screen.queryByText('This email is already registered.')).toBeNull()
  })
})

describe('QA accessibility', () => {
  it('Save on an empty form: every aria-describedby id exists, summary is role=alert, focus on Vendor name', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.click(saveButton())
    expect(field('Vendor name')).toHaveFocus()
    const invalid = document.querySelectorAll('[aria-invalid="true"]')
    expect([...invalid].map((el) => el.name)).toEqual([
      'name', 'email', 'phone', 'pan_number', 'category', 'address', 'city', 'pincode', 'pan_card',
    ])
    for (const el of document.querySelectorAll('[aria-describedby]')) {
      for (const id of el.getAttribute('aria-describedby').split(' ')) {
        expect(document.getElementById(id), `${el.name} -> #${id}`).not.toBeNull()
      }
    }
    // Every summary link points at an input that exists.
    for (const link of within(screen.getByRole('alert')).getAllByRole('link')) {
      expect(document.querySelector(link.getAttribute('href'))).not.toBeNull()
    }
    // ids are unique on the page.
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('the summary disappears once every problem is fixed', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.type(field('Vendor name'), 'Acme Traders')
    await user.click(saveButton())
    expect(screen.getByRole('alert')).toBeInTheDocument()
    await fillValid(user)
    await user.clear(field('Vendor name'))
    await user.type(field('Vendor name'), 'Acme Traders')
    for (const label of Object.keys(TEXT)) {
      await user.click(field(label))
      await user.tab()
    }
    // Only fields changed after Save are rechecked; the category select
    // was changed by fillValid, the file by upload.
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('QA round 2: blank 422 messages and the safe-integer id gate', () => {
  it('a 422 with only blank messages: rejected message, no bare "Email:" summary, nothing highlighted', async () => {
    mockApi(() => Promise.resolve(jsonResponse({ errors: { email: '', name: '   ', phone: '\n\t' } }, 422)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    const box = await screen.findByRole('alert')
    expect(box).toHaveTextContent('The server rejected the request. Please try again.')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(document.body.textContent).not.toMatch(/Email:/)
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0)
    expectValuesKept()
  })

  it('a 422 mixing blank and real messages highlights only the real one', async () => {
    mockApi(() =>
      Promise.resolve(jsonResponse({ errors: { name: '', email: 'This email is already registered.', city: ' ' } }, 422)),
    )
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    await waitFor(() => expect(field('Email')).toHaveFocus())
    expect([...document.querySelectorAll('[aria-invalid="true"]')].map((el) => el.name)).toEqual(['email'])
    const summary = screen.getByRole('alert')
    expect(summary).toHaveTextContent('Please check the highlighted values.')
    expect(within(summary).getAllByRole('listitem')).toHaveLength(1)
  })

  it.each([
    ['2^53', 2 ** 53],
    ['2^53 + 2', 2 ** 53 + 2],
    ['1e300', 1e300],
  ])('201 with id %s: bad-answer message, no navigation to a wrong id', async (_name, id) => {
    mockApi(() => Promise.resolve(jsonResponse({ id }, 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(BAD_ANSWER_ERROR)
    expect(where()).toBe('/vendors/new')
    expectValuesKept()
  })

  it('201 with id 2^53 - 1 (largest safe) navigates to that exact id', async () => {
    mockApi(() => Promise.resolve(jsonResponse({ id: Number.MAX_SAFE_INTEGER }, 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    await waitFor(() => expect(where()).toBe('/vendors/9007199254740991'))
  })
})

describe('QA T6d regression: create is unchanged by the edit rules', () => {
  it('no "On file" lines, no "Leave empty" hint, no GST note, PAN card starred', async () => {
    mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    renderForm()
    expect(screen.queryByText(/^On file:/)).toBeNull()
    expect(screen.queryByText('Leave empty to keep the current file.')).toBeNull()
    expect(screen.queryByText('Saving will delete the GST certificate on file.')).toBeNull()
    expect(screen.getByText(/^PAN card copy/, { selector: 'label' })).toHaveTextContent('PAN card copy *')
    expect(field('PAN card copy')).toHaveAccessibleDescription(DOCS_HINT)
    // Typing a GST number and clearing it again never shows the edit note.
    fireEvent.change(field('GST number'), { target: { value: '27ABCDE1234F1Z5' } })
    fireEvent.change(field('GST number'), { target: { value: '' } })
    expect(screen.queryByText('Saving will delete the GST certificate on file.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })

  it('PAN card is still required on create, with the create message (not the edit one)', async () => {
    const fetchMock = mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user, { pan: null })
    await user.click(saveButton())
    expect(posts(fetchMock)).toHaveLength(0)
    expect(field('PAN card copy')).toHaveFocus()
    expect(field('PAN card copy')).toHaveAccessibleDescription(`${DOCS_HINT} PAN card copy is required.`)
    expect(screen.queryByText('Upload the PAN card copy for the new PAN number.')).toBeNull()
  })

  it('a changed PAN, then leaving the field, does not add a PAN card message on create', async () => {
    mockApi(() => Promise.resolve(jsonResponse(vendor({ id: 9 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await user.upload(field('PAN card copy'), pdf())
    await user.type(field('PAN number'), 'ZZZZZ9999Z')
    await user.tab()
    expect(field('PAN card copy')).not.toHaveAttribute('aria-invalid')
  })
})
