// QA: the error summary on "Edit vendor" when a 422 from PUT holds keys
// that are not form fields, above all the names every plain JavaScript
// object inherits ("constructor", "toString", "__proto__", ...).
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { jsonResponse, mockFetch, vendor } from '../test/fetchMock'

// Every name Object.prototype has, taken from the running JavaScript
// engine itself, so none is forgotten (constructor, toString, valueOf,
// hasOwnProperty, isPrototypeOf, propertyIsEnumerable, toLocaleString,
// __proto__, __defineGetter__, __defineSetter__, __lookupGetter__,
// __lookupSetter__).
const PROTOTYPE_NAMES = Object.getOwnPropertyNames(Object.prototype)

const stored = vendor({
  id: 5,
  name: 'Acme Traders',
  email: 'contact@acme.co.in',
  pan_number: 'ABCDE1234F',
  gst_number: '27ABCDE1234F1Z5',
  category: 'Logistics',
  documents: [
    { id: 11, doc_type: 'PAN_CARD', uploaded_at: '2026-12-20T09:00:00' },
    { id: 12, doc_type: 'GST_CERTIFICATE', uploaded_at: '2026-12-21T09:00:00' },
  ],
})

// GET answers with the stored vendor; PUT with a 422 built from raw JSON
// text, the way the real server's answer arrives. For "__proto__" this
// matters: JSON.parse makes it a normal key.
function backendWith422(jsonText) {
  mockFetch((url, options = {}) => {
    if (options.method === 'PUT') {
      return Promise.resolve({ ok: false, status: 422, json: () => Promise.resolve(JSON.parse(jsonText)) })
    }
    return Promise.resolve(jsonResponse(stored))
  })
}

const field = (label) => screen.getByLabelText(new RegExp(`^${label}`))
const saveButton = () => screen.getByRole('button', { name: /^Sav/ })
const summaryLines = (summary) => within(summary).getAllByRole('listitem').map((li) => li.textContent)

async function saveWith422(jsonText) {
  backendWith422(jsonText)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/vendors/5/edit']}>
      <AppRoutes />
    </MemoryRouter>,
  )
  await screen.findByRole('heading', { name: 'Edit vendor' })
  await user.click(saveButton())
  const summary = await screen.findByRole('alert')
  return { user, summary }
}

describe('VendorEditPage QA: 422 keys that are built-in object names', () => {
  it.each(PROTOTYPE_NAMES)(
    'a PUT 422 with only the key "%s": plain text, no link, the summary gets focus',
    async (key) => {
      const { summary } = await saveWith422(JSON.stringify({ errors: { [key]: 'Bad value.' } }))
      expect(summaryLines(summary)).toEqual(['Bad value.'])
      expect(within(summary).queryByRole('link')).toBeNull()
      expect(summary).not.toHaveTextContent(/function|native code|\[object/)
      await waitFor(() => expect(summary).toHaveFocus())
    },
  )

  it.each(PROTOTYPE_NAMES)(
    'the key "%s" next to a GST certificate error: the certificate linked first, the plain message after',
    async (key) => {
      const { user, summary } = await saveWith422(
        JSON.stringify({ errors: { [key]: 'Bad value.', gst_certificate: 'Please try again in a moment.' } }),
      )
      expect(summaryLines(summary)).toEqual(['GST certificate: Please try again in a moment.', 'Bad value.'])
      const link = within(summary).getByRole('link')
      expect(link).toHaveAttribute('href', '#vendor-gst-certificate')
      await waitFor(() => expect(field('GST certificate')).toHaveFocus())
      await user.click(field('City')) // move focus away, then use the link
      await user.click(link)
      expect(field('GST certificate')).toHaveFocus()
    },
  )

  it('mixed keys on edit: real fields in form order, then unknown keys as sent', async () => {
    const { summary } = await saveWith422(
      JSON.stringify({
        errors: {
          valueOf: 'One.',
          pan_card: 'PAN card bad.',
          // Computed key: a plain `__proto__:` here would set the prototype.
          ['__proto__']: 'Two.',
          name: 'Name bad.',
          Status: 'Three.',
        },
      }),
    )
    expect(summaryLines(summary)).toEqual(['Vendor name: Name bad.', 'PAN card copy: PAN card bad.', 'One.', 'Two.', 'Three.'])
    expect(within(summary).getAllByRole('link')).toHaveLength(2)
    expect(field('Status')).not.toHaveAttribute('aria-invalid')
  })

  it('the "request" key from a malformed upload is still plain text on edit', async () => {
    const { summary } = await saveWith422(JSON.stringify({ errors: { request: 'Invalid value.' } }))
    expect(summaryLines(summary)).toEqual(['Invalid value.'])
    expect(within(summary).queryByRole('link')).toBeNull()
  })
})
