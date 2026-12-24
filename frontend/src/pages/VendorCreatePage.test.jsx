import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { NETWORK_ERROR } from '../api'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname}</div>
}

function renderForm() {
  return render(
    <MemoryRouter initialEntries={['/vendors/new']}>
      <AppRoutes />
      <LocationDisplay />
    </MemoryRouter>,
  )
}

// Labels of required fields end in " *", so match the start of the label.
const field = (label) => screen.getByLabelText(new RegExp(`^${label}`))

const pdf = (name = 'pan.pdf', size = 10) => new File([new Uint8Array(size)], name, { type: 'application/pdf' })

// A promise the test resolves by hand, to hold a request "in flight".
function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

// Fill every required field with a valid value, and choose a PAN card.
// fireEvent.change sets each text field in one event; user.type sends one per
// letter, which made these tests slow enough to near Vitest's 5 s limit.
async function fillValid(user, { gst = '' } = {}) {
  const set = (label, value) => fireEvent.change(field(label), { target: { value } })
  set('Vendor name', 'Acme Traders')
  set('Email', 'contact@acme.co.in')
  set('Phone', '+91 98765 43210')
  set('PAN number', 'abcde1234f')
  if (gst) set('GST number', gst)
  await user.selectOptions(field('Category'), 'Logistics')
  set('Address', '12 MG Road')
  set('City', 'Pune')
  set('Pincode', '411001')
  await user.upload(field('PAN card copy'), pdf())
}

const DOCS_HINT = 'PDF, JPG or PNG, max 2 MB each'

const saveButton = () => screen.getByRole('button', { name: /^Sav/ })

describe('VendorCreatePage: layout', () => {
  it('shows every field, Status defaults to Active, category starts empty', () => {
    renderForm()
    expect(screen.getByRole('heading', { name: 'Add vendor' })).toBeInTheDocument()
    for (const label of ['Vendor name', 'Email', 'Phone', 'PAN number', 'GST number', 'Category', 'Address', 'City', 'Pincode', 'Status', 'PAN card copy', 'GST certificate', 'Cancelled cheque']) {
      expect(field(label)).toBeInTheDocument()
    }
    expect(field('Status')).toHaveValue('Active')
    expect(field('Category')).toHaveValue('')
    expect(field('PAN card copy')).toHaveAttribute('accept', '.pdf,.jpg,.jpeg,.png')
    expect(field('PAN card copy')).toHaveAccessibleDescription(DOCS_HINT)
    expect(field('Phone')).toHaveAccessibleDescription('10 digits, +91 allowed')
  })

  it('the GST certificate becomes required once a GST number is typed', async () => {
    const user = userEvent.setup()
    renderForm()
    expect(field('GST certificate')).not.toHaveAttribute('aria-required', 'true')
    await user.type(field('GST number'), '27')
    expect(field('GST certificate')).toHaveAttribute('aria-required', 'true')
    expect(screen.getByText(/^GST certificate/).textContent).toBe('GST certificate *')
  })
})

describe('VendorCreatePage: checks in the browser', () => {
  it('shows a field error on blur, not while typing', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.type(field('Vendor name'), 'ab')
    expect(screen.queryByText('Vendor name must be at least 3 characters.')).toBeNull()
    expect(field('Vendor name')).not.toHaveAttribute('aria-invalid', 'true')

    await user.tab()
    const name = field('Vendor name')
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveAccessibleDescription('Vendor name must be at least 3 characters.')
  })

  it('tabbing through an untouched field does not complain', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.click(field('Vendor name'))
    await user.tab()
    expect(screen.queryByText('Vendor name is required.')).toBeNull()
  })

  it('the error stays while fixing, and clears when the fixed field is left', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.type(field('Pincode'), '011001')
    await user.tab()
    expect(screen.getByText('Pincode must be 6 digits and cannot start with 0.')).toBeInTheDocument()

    await user.clear(field('Pincode'))
    await user.type(field('Pincode'), '411001')
    expect(screen.getByText('Pincode must be 6 digits and cannot start with 0.')).toBeInTheDocument()
    await user.tab()
    expect(screen.queryByText('Pincode must be 6 digits and cannot start with 0.')).toBeNull()
    expect(field('Pincode')).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('Save with errors sends nothing, lists them at the top and focuses the first bad field', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({}, 500)))
    const user = userEvent.setup()
    renderForm()
    await user.click(saveButton())

    expect(fetchMock).not.toHaveBeenCalled()
    const summary = screen.getByRole('alert')
    expect(within(summary).getByText(/Vendor name: Vendor name is required\./)).toBeInTheDocument()
    expect(within(summary).getByText(/PAN card copy: PAN card copy is required\./)).toBeInTheDocument()
    expect(field('Vendor name')).toHaveFocus()
    expect(screen.getByText('Category is required.')).toBeInTheDocument()
    expect(screen.getByText('PAN card copy is required.')).toBeInTheDocument()
  })

  it('focus goes to the first bad field in form order', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({}, 500)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.clear(field('City'))
    await user.click(saveButton())
    expect(field('City')).toHaveFocus()
    expect(screen.getByText('City is required.')).toBeInTheDocument()
  })

  it('a GST number without a certificate is caught before sending', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({}, 500)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user, { gst: '27abcde1234f1z5' })
    await user.click(saveButton())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByText('GST certificate is required when a GST number is entered.')).toBeInTheDocument()
    expect(field('GST certificate')).toHaveFocus()
  })

  it('a chosen file is checked at once (wrong type, too big)', async () => {
    // applyAccept: false lets the test pick a file the picker would hide,
    // like a user choosing "All files" in the dialog.
    const user = userEvent.setup({ applyAccept: false })
    renderForm()
    await user.upload(field('PAN card copy'), new File(['x'], 'pan.gif', { type: 'image/gif' }))
    expect(field('PAN card copy')).toHaveAccessibleDescription(`${DOCS_HINT} Only PDF, JPG or PNG files are allowed.`)

    await user.upload(field('Cancelled cheque'), pdf('c.pdf', 2 * 1024 * 1024 + 1))
    expect(field('Cancelled cheque')).toHaveAccessibleDescription(
      `${DOCS_HINT} The file is too large. The maximum size is 2 MB.`,
    )

    await user.upload(field('PAN card copy'), pdf())
    expect(field('PAN card copy')).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('a GST certificate without a GST number is flagged, and clears once a number is entered', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    expect(screen.getByText(/A GST certificate was uploaded but no GST number was entered/)).toBeInTheDocument()

    await user.type(field('GST number'), '27ABCDE1234F1Z5')
    await user.tab()
    expect(screen.queryByText(/A GST certificate was uploaded/)).toBeNull()
  })
})

describe('VendorCreatePage: sending', () => {
  it('a valid form sends FormData with all fields and only the chosen files', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse(vendor({ id: 12 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('http://localhost:8000/vendors')
    expect(options.method).toBe('POST')
    const body = options.body
    expect(Object.fromEntries([...body.entries()].filter(([, v]) => typeof v === 'string'))).toEqual({
      name: 'Acme Traders',
      email: 'contact@acme.co.in',
      phone: '+91 98765 43210',
      pan_number: 'abcde1234f',
      gst_number: '',
      category: 'Logistics',
      address: '12 MG Road',
      city: 'Pune',
      pincode: '411001',
      status: 'Active',
    })
    expect(body.get('pan_card').name).toBe('pan.pdf')
    expect(body.has('gst_certificate')).toBe(false)
    expect(body.has('cancelled_cheque')).toBe(false)
  })

  it('201 goes to the new vendor and says "Vendor created."', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(vendor({ id: 12 }), 201)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())

    expect(await screen.findByText('Vendor created.')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/vendors/12')
  })

  it('Save is disabled and says "Saving…" while waiting; a double click sends once', async () => {
    const answer = deferred()
    const fetchMock = mockFetch(() => answer.promise)
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.dblClick(saveButton())

    expect(saveButton()).toBeDisabled()
    expect(saveButton()).toHaveTextContent('Saving…')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    // Enter in a field submits the form too; it must not send again.
    await user.type(field('City'), '{Enter}')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    answer.resolve(jsonResponse(vendor({ id: 3 }), 201))
    expect(await screen.findByText('Vendor created.')).toBeInTheDocument()
  })

  it('server field errors show next to the right fields, unknown keys in the summary only', async () => {
    const fetchMock = mockFetch(() =>
      Promise.resolve(
        jsonResponse(
          {
            errors: {
              email: 'This email is already registered.',
              pan_number: 'This PAN number is already registered.',
              cancelled_cheque: 'Only PDF, JPG or PNG files are allowed.',
              request: 'Invalid value.',
            },
          },
          422,
        ),
      ),
    )
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.upload(field('Cancelled cheque'), pdf('cheque.pdf'))
    await user.click(saveButton())

    await waitFor(() => expect(field('Email')).toHaveAttribute('aria-invalid', 'true'))
    expect(field('Email')).toHaveAccessibleDescription('This email is already registered.')
    expect(field('PAN number')).toHaveAccessibleDescription('e.g. ABCDE1234F This PAN number is already registered.')
    expect(field('Cancelled cheque')).toHaveAccessibleDescription(`${DOCS_HINT} Only PDF, JPG or PNG files are allowed.`)
    expect(field('Email')).toHaveFocus()

    const summary = screen.getByRole('alert')
    expect(within(summary).getByText(/Email: This email is already registered\./)).toBeInTheDocument()
    expect(within(summary).getByText('Invalid value.')).toBeInTheDocument()
    // Shown once: in the summary, not next to any field.
    expect(screen.getAllByText(/Invalid value\./)).toHaveLength(1)

    // Leaving the field without changing it keeps the server's message...
    await user.click(field('Email'))
    await user.tab()
    expect(screen.getByText('This email is already registered.')).toBeInTheDocument()
    // ...changing it and leaving clears it.
    await user.type(field('Email'), 'x')
    await user.tab()
    expect(screen.queryByText('This email is already registered.')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a 422 with only an unknown key focuses the summary', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { request: 'Invalid value.' } }, 422)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid value.')
  })

  // Every plain object has these built-in names, so a careless label
  // lookup would find a function and show its source code as the label.
  it.each(['constructor', 'toString', 'hasOwnProperty'])(
    'a 422 key named "%s" shows its message as plain text, with no link and no function text',
    async (key) => {
      mockFetch(() =>
        Promise.resolve(
          jsonResponse({ errors: { [key]: 'Bad value.', name: 'Name must be 3-100 characters.' } }, 422),
        ),
      )
      const user = userEvent.setup()
      renderForm()
      await fillValid(user)
      await user.click(saveButton())

      const summary = await screen.findByRole('alert')
      const links = within(summary).getAllByRole('link')
      expect(links).toHaveLength(1)
      expect(links[0]).toHaveTextContent('Vendor name: Name must be 3-100 characters.')
      expect(within(summary).getByText('Bad value.').tagName).toBe('LI')
      expect(summary).not.toHaveTextContent(/function|native code/)
    },
  )

  it('a 422 with no field messages shows the general message at the top', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: {} }, 422)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    expect(await screen.findByText('The server rejected the request. Please try again.')).toBeInTheDocument()
    expect(screen.queryByText('Please check the highlighted values.')).toBeNull()
    expect(saveButton()).toBeEnabled()
  })

  it('a GST certificate error from the server shows next to the certificate', async () => {
    mockFetch(() =>
      Promise.resolve(jsonResponse({ errors: { gst_certificate: 'Only PDF, JPG or PNG files are allowed.' } }, 422)),
    )
    const user = userEvent.setup()
    renderForm()
    await fillValid(user, { gst: '27ABCDE1234F1Z5' })
    await user.upload(field('GST certificate'), pdf('gst.pdf'))
    await user.click(saveButton())
    await waitFor(() => expect(field('GST certificate')).toHaveFocus())
    expect(field('GST certificate')).toHaveAccessibleDescription(`${DOCS_HINT} Only PDF, JPG or PNG files are allowed.`)
  })

  it('a network error keeps every typed value and file, and Save can be pressed again', async () => {
    let calls = 0
    const fetchMock = mockFetch(() => {
      calls += 1
      return calls === 1
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(jsonResponse(vendor({ id: 5 }), 201))
    })
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())

    expect(await screen.findByText(NETWORK_ERROR)).toBeInTheDocument()
    expect(field('Vendor name')).toHaveValue('Acme Traders')
    expect(field('Category')).toHaveValue('Logistics')
    expect(field('PAN card copy').files[0].name).toBe('pan.pdf')
    expect(saveButton()).toBeEnabled()
    expect(saveButton()).toHaveTextContent('Save')

    await user.click(saveButton())
    expect(await screen.findByText('Vendor created.')).toBeInTheDocument()
    expect(fetchMock.mock.calls[1][1].body.get('pan_card').name).toBe('pan.pdf')
  })

  it('a 500 shows the server-problem message at the top', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ detail: 'x' }, 500)))
    const user = userEvent.setup()
    renderForm()
    await fillValid(user)
    await user.click(saveButton())
    expect(await screen.findByText(/error 500/)).toBeInTheDocument()
    expect(field('City')).toHaveValue('Pune')
  })

  it('Cancel goes back to the vendor list', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    const user = userEvent.setup()
    renderForm()
    await user.click(screen.getByRole('link', { name: 'Cancel' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/vendors')
    expect(await screen.findByRole('heading', { name: 'Vendors' })).toBeInTheDocument()
  })
})
