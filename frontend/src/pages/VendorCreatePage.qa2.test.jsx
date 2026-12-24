// QA: the error summary on "Add vendor" when a 422 holds keys that are not
// form fields, above all the names every plain JavaScript object inherits
// ("constructor", "toString", "__proto__", ...).
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { mockFetch } from '../test/fetchMock'

// Every name Object.prototype has, taken from the running JavaScript
// engine itself, so none is forgotten (constructor, toString, valueOf,
// hasOwnProperty, isPrototypeOf, propertyIsEnumerable, toLocaleString,
// __proto__, __defineGetter__, __defineSetter__, __lookupGetter__,
// __lookupSetter__).
const PROTOTYPE_NAMES = Object.getOwnPropertyNames(Object.prototype)

// A 422 whose body is built from raw JSON text, the way the real server's
// answer arrives. This matters for "__proto__": in a JS object literal it
// would set the prototype instead of making a key, but JSON.parse makes it
// a normal key.
function rawJson422(jsonText) {
  return Promise.resolve({ ok: false, status: 422, json: () => Promise.resolve(JSON.parse(jsonText)) })
}

function renderForm() {
  return render(
    <MemoryRouter initialEntries={['/vendors/new']}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

// Labels of required fields end in " *", so match the start of the label.
const field = (label) => screen.getByLabelText(new RegExp(`^${label}`))
const saveButton = () => screen.getByRole('button', { name: /^Sav/ })
const pdf = (name) => new File([new Uint8Array(10)], name, { type: 'application/pdf' })

// Fill every required field with a valid value, and choose a PAN card.
async function fillValid(user) {
  const set = (label, value) => fireEvent.change(field(label), { target: { value } })
  set('Vendor name', 'Acme Traders')
  set('Email', 'contact@acme.co.in')
  set('Phone', '9876543210')
  set('PAN number', 'ABCDE1234F')
  await user.selectOptions(field('Category'), 'Logistics')
  set('Address', '12 MG Road')
  set('City', 'Pune')
  set('Pincode', '411001')
  await user.upload(field('PAN card copy'), pdf('pan.pdf'))
}

async function saveWith422(jsonText) {
  mockFetch(() => rawJson422(jsonText))
  const user = userEvent.setup()
  renderForm()
  await fillValid(user)
  await user.click(saveButton())
  const summary = await screen.findByRole('alert')
  return { user, summary }
}

// The text of each summary line, top to bottom.
const summaryLines = (summary) => within(summary).getAllByRole('listitem').map((li) => li.textContent)

describe('VendorCreatePage QA: 422 keys that are built-in object names', () => {
  it('JSON.parse keeps "__proto__" as a normal own key (the case the page must handle)', () => {
    const errors = JSON.parse('{"__proto__": "Bad value."}')
    expect(Object.hasOwn(errors, '__proto__')).toBe(true)
    expect(Object.entries(errors)).toEqual([['__proto__', 'Bad value.']])
  })

  it.each(PROTOTYPE_NAMES)(
    'a 422 with only the key "%s": message as plain text, no link, the summary gets focus',
    async (key) => {
      const { summary } = await saveWith422(JSON.stringify({ errors: { [key]: 'Bad value.' } }))
      expect(summaryLines(summary)).toEqual(['Bad value.'])
      expect(within(summary).queryByRole('link')).toBeNull()
      expect(summary).not.toHaveTextContent(/function|native code|\[object/)
      await waitFor(() => expect(summary).toHaveFocus())
    },
  )

  it.each(PROTOTYPE_NAMES)(
    'the key "%s" next to a real email error: Email linked first, the plain message after it',
    async (key) => {
      const { summary } = await saveWith422(
        JSON.stringify({ errors: { [key]: 'Bad value.', email: 'This email is already registered.' } }),
      )
      expect(summaryLines(summary)).toEqual(['Email: This email is already registered.', 'Bad value.'])
      const links = within(summary).getAllByRole('link')
      expect(links).toHaveLength(1)
      expect(links[0]).toHaveAttribute('href', '#vendor-email')
      await waitFor(() => expect(field('Email')).toHaveFocus())
      expect(field('Email')).toHaveAttribute('aria-invalid', 'true')
    },
  )

  it('real fields come in form order, unknown keys after them in the order the server sent', async () => {
    const { summary } = await saveWith422(
      JSON.stringify({
        errors: {
          constructor: 'One.',
          cancelled_cheque: 'Cheque bad.',
          request: 'Two.',
          email: 'Email bad.',
          // Computed key: a plain `__proto__:` here would set the prototype.
          ['__proto__']: 'Three.',
          pan_card: 'PAN card bad.',
        },
      }),
    )
    expect(summaryLines(summary)).toEqual([
      'Email: Email bad.',
      'PAN card copy: PAN card bad.',
      'Cancelled cheque: Cheque bad.',
      'One.',
      'Two.',
      'Three.',
    ])
    expect(within(summary).getAllByRole('link')).toHaveLength(3)
  })

  it('a real field name in another case ("Name", "PAN_CARD", "Email ") is not a form field: plain text', async () => {
    const { summary } = await saveWith422(
      JSON.stringify({ errors: { Name: 'A.', PAN_CARD: 'B.', 'Email ': 'C.' } }),
    )
    expect(summaryLines(summary)).toEqual(['A.', 'B.', 'C.'])
    expect(within(summary).queryByRole('link')).toBeNull()
    expect(field('Vendor name')).not.toHaveAttribute('aria-invalid')
    expect(field('PAN card copy')).not.toHaveAttribute('aria-invalid')
    expect(field('Email')).not.toHaveAttribute('aria-invalid')
  })

  it.each([
    ['pan_card', 'PAN card copy'],
    ['gst_certificate', 'GST certificate'],
    ['cancelled_cheque', 'Cancelled cheque'],
  ])('the file key "%s" is still linked, and its link focuses that file input', async (key, label) => {
    const { user, summary } = await saveWith422(
      JSON.stringify({ errors: { toString: 'Odd.', [key]: 'File refused.' } }),
    )
    const link = within(summary).getByRole('link', { name: `${label}: File refused.` })
    expect(link).toHaveAttribute('href', `#vendor-${key.replaceAll('_', '-')}`)
    await user.click(field('City')) // move focus away first
    await user.click(link)
    expect(field(label)).toHaveFocus()
  })

  it('after a "constructor" error, fixing and leaving a real field keeps the plain message and draws no label', async () => {
    const { summary } = await saveWith422(
      JSON.stringify({ errors: { constructor: 'Bad value.', city: 'City bad.' } }),
    )
    fireEvent.change(field('City'), { target: { value: 'Mumbai' } })
    fireEvent.blur(field('City'))
    await waitFor(() => expect(summaryLines(summary)).toEqual(['Bad value.']))
    expect(summary).not.toHaveTextContent(/function|native code/)
    expect(screen.getByRole('alert')).toBe(summary)
  })

  it('a 422 message that is itself "constructor" text is shown as given, under a real label', async () => {
    const { summary } = await saveWith422(JSON.stringify({ errors: { name: 'constructor' } }))
    expect(summaryLines(summary)).toEqual(['Vendor name: constructor'])
  })

  it('browser checks on an empty form still link every message (no plain lines)', async () => {
    mockFetch(() => Promise.reject(new Error('must not be called')))
    const user = userEvent.setup()
    renderForm()
    await user.click(saveButton())
    const summary = screen.getByRole('alert')
    const lines = within(summary).getAllByRole('listitem')
    for (const li of lines) expect(within(li).getByRole('link')).toBeInTheDocument()
    expect(summary).toHaveAttribute('tabindex', '-1')
    expect(field('Vendor name')).toHaveFocus()
  })
})
