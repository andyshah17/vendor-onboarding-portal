// QA tests for the vendor detail page (T6c), part 1: hostile server
// answers, the document links and the error views.
// The backend is faked with fetchMock; no server needed.
import { readFileSync } from 'node:fs'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { BAD_ANSWER_ERROR, NETWORK_ERROR } from '../api'
import { jsonResponse, mockFetch, vendor } from '../test/fetchMock'

// The app's style sheet as text. npm test runs from frontend/, so the path
// is relative to that folder. (Vite's "?raw" import gives "" for CSS in tests.)
const css = readFileSync('src/index.css', 'utf8')

// One vendor as GET /vendors/{id} returns it (see get_vendor in
// backend/app/vendors.py): the vendor's columns plus a documents list.
function detail(overrides = {}) {
  return { ...vendor({ id: 5, name: 'Acme Traders' }), documents: [], ...overrides }
}

const panCard = { id: 11, doc_type: 'PAN_CARD', uploaded_at: '2026-12-20T09:00:00' }

// Every request answers with `body` (status 200 unless given).
function answerWith(body, status = 200) {
  return mockFetch(() => Promise.resolve(jsonResponse(body, status)))
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

// The value next to a label in the details list (<dt>label</dt><dd>value</dd>).
function valueOf(label) {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling.textContent
}

// The table row for one document type, e.g. row('PAN card').
function row(label) {
  return screen.getByRole('cell', { name: label }).closest('tr')
}

const loaded = () => screen.findByRole('heading', { level: 1, name: /Acme Traders/ })
const badAnswerShown = async () => expect(await screen.findByRole('alert')).toHaveTextContent(BAD_ANSWER_ERROR)

describe('QA detail: the shape gate on hostile answers', () => {
  // The same bad ids the create page refuses: text, zero, negative,
  // fraction and the first number JavaScript cannot hold exactly.
  it.each(['5', 0, -1, 1.5, 2 ** 53])('vendor id %s shows the bad-answer message, not the vendor', async (id) => {
    answerWith(detail({ id }))
    renderAt('/vendors/5')
    await badAnswerShown()
    expect(screen.queryByText('Acme Traders')).toBeNull()
  })

  it.each([
    ['missing', undefined],
    ['null', null],
    ['an object', { PAN_CARD: panCard }],
    ['a list with null', [null]],
    ['a list with a string', ['PAN_CARD']],
    ['an entry with no id', [{ doc_type: 'PAN_CARD' }]],
    ['an entry with a string id', [{ id: '11', doc_type: 'PAN_CARD' }]],
  ])('documents %s shows the bad-answer message', async (_, documents) => {
    answerWith(detail({ documents }))
    renderAt('/vendors/5')
    await badAnswerShown()
  })

  it('two PAN_CARD entries: the first one in the list is linked, and only one row shows', async () => {
    const second = { id: 22, doc_type: 'PAN_CARD', uploaded_at: '2026-12-21T09:00:00' }
    answerWith(detail({ documents: [panCard, second] }))
    renderAt('/vendors/5')
    await loaded()
    expect(screen.getAllByRole('cell', { name: 'PAN card' })).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'View PAN card' })).toHaveAttribute('href', 'http://localhost:8000/documents/11')
  })

  it('extra fields (file_path, is_deleted) are ignored and never shown', async () => {
    answerWith(detail({ file_path: 'C:/uploads/secret.pdf', is_deleted: true, documents: [{ ...panCard, file_path: 'x/y.pdf' }] }))
    renderAt('/vendors/5')
    await loaded()
    expect(document.body.textContent).not.toMatch(/secret|y\.pdf|is_deleted/)
  })

  it('HTML in name, email and address shows as text; no element is created and nothing runs', async () => {
    const onerror = vi.fn()
    window.qaDetailHook = onerror
    const html = '<img src=x onerror="window.qaDetailHook()"><script>window.qaDetailHook()</script>'
    answerWith(detail({ name: `Acme Traders ${html}`, email: html, address: html }))
    const { container } = renderAt('/vendors/5')
    await loaded()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(html)
    expect(valueOf('Email')).toBe(html)
    expect(valueOf('Address')).toBe(html)
    expect(container.querySelector('img, script')).toBeNull()
    expect(onerror).not.toHaveBeenCalled()
    delete window.qaDetailHook
  })

  it('a 5000-character address with no spaces is shown whole', async () => {
    const address = 'A'.repeat(5000)
    answerWith(detail({ address }))
    renderAt('/vendors/5')
    await loaded()
    expect(valueOf('Address')).toBe(address)
  })

  // jsdom cannot lay out a page, so these two check the CSS rule that makes
  // a long word wrap instead of pushing the page wider than the screen.
  it('the CSS wraps a long unbroken value inside the details list (overflow-wrap: anywhere)', () => {
    const rule = /\.detail-list dd \{([^}]*)\}/.exec(css)
    expect(rule[1]).toMatch(/overflow-wrap:\s*anywhere/)
  })

  // A name may be 100 characters with no space (validation.py only checks
  // the length). At the h1 size that is far wider than a phone, or the
  // 1200px page, and nothing in .detail-title or h1 lets it wrap.
  it('the CSS lets a long unbroken vendor name wrap in the heading', () => {
    const titleRules = [/\.detail-title \{([^}]*)\}/.exec(css)[1], /\nh1 \{([^}]*)\}/.exec(css)[1]]
    expect(titleRules.some((rule) => /overflow-wrap:\s*anywhere|word-break:\s*break-word/.test(rule))).toBe(true)
  })

  it('every h1 wraps a long word (the global h1 rule has overflow-wrap: anywhere)', () => {
    expect(/\nh1 \{([^}]*)\}/.exec(css)[1]).toMatch(/overflow-wrap:\s*anywhere/)
  })

  it('in the list table only the name cell wraps; the table itself keeps nowrap', () => {
    expect(/\n\.vendor-table \{([^}]*)\}/.exec(css)[1]).toMatch(/white-space:\s*nowrap/)
    const nameCell = /\.vendor-table \.name-cell \{([^}]*)\}/.exec(css)[1]
    expect(nameCell).toMatch(/white-space:\s*normal/)
    expect(nameCell).toMatch(/overflow-wrap:\s*anywhere/)
    expect(nameCell).toMatch(/max-width:\s*20rem/)
    // No other rule turns wrapping back on for every cell.
    expect(css).not.toMatch(/\.vendor-table (td|th) \{[^}]*white-space:\s*normal/)
  })

  it('null in every field but id and documents shows blanks (GST "—") without crashing', async () => {
    const empty = { name: null, email: null, phone: null, pan_number: null, gst_number: null, category: null }
    answerWith(detail({ ...empty, address: null, city: null, pincode: null, status: null, created_at: null, updated_at: null }))
    renderAt('/vendors/5')
    await screen.findByRole('heading', { level: 1 })
    expect(valueOf('Email')).toBe('')
    expect(valueOf('GST number')).toBe('—')
    expect(valueOf('Created')).toBe('')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a missing or invalid date is shown as it came, never as a wrong date', async () => {
    const doc = { id: 11, doc_type: 'PAN_CARD' } // no uploaded_at at all
    answerWith(detail({ created_at: '2026-02-30T10:00:00', updated_at: 'yesterday', documents: [doc] }))
    renderAt('/vendors/5')
    await loaded()
    expect(valueOf('Created')).toBe('2026-02-30T10:00:00')
    expect(valueOf('Last updated')).toBe('yesterday')
    expect(within(row('PAN card')).getAllByRole('cell')[1].textContent).toBe('')
  })

  // The gate only checks id and documents. A text field that arrives as an
  // object cannot be drawn by React; this checks the page does not go blank.
  it.each([
    ['name', { name: { first: 'Acme' } }],
    ['created_at', { created_at: { date: '2026-12-20' } }],
    ['a document uploaded_at', { documents: [{ ...panCard, uploaded_at: {} }] }],
  ])('%s as an object shows an error message, not a blank page', async (_, overrides) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    answerWith(detail(overrides))
    renderAt('/vendors/5')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})

describe('QA detail: document links', () => {
  it('View and Download have the exact hrefs, target and rel, and readable names', async () => {
    answerWith(detail({ documents: [panCard] }))
    renderAt('/vendors/5')
    await loaded()
    const view = screen.getByRole('link', { name: 'View PAN card' })
    expect(view).toHaveAttribute('href', 'http://localhost:8000/documents/11')
    expect(view).toHaveAttribute('target', '_blank')
    expect(view).toHaveAttribute('rel', 'noopener noreferrer')
    expect(view).toHaveTextContent('View')
    const download = screen.getByRole('link', { name: 'Download PAN card' })
    expect(download).toHaveAttribute('href', 'http://localhost:8000/documents/11?download=1')
    expect(download).not.toHaveAttribute('target')
    expect(download).toHaveTextContent('Download')
  })

  it('the largest safe document id is printed exactly in the link', async () => {
    const id = Number.MAX_SAFE_INTEGER
    answerWith(detail({ documents: [{ ...panCard, id }] }))
    renderAt('/vendors/5')
    await loaded()
    expect(screen.getByRole('link', { name: 'View PAN card' })).toHaveAttribute('href', `http://localhost:8000/documents/${id}`)
  })

  it('"Not uploaded" rows have no link at all, and only the uploaded type has two', async () => {
    answerWith(detail({ documents: [{ ...panCard, id: 13, doc_type: 'CANCELLED_CHEQUE' }] }))
    renderAt('/vendors/5')
    await loaded()
    for (const label of ['PAN card', 'GST certificate']) {
      expect(row(label)).toHaveTextContent('Not uploaded')
      expect(within(row(label)).queryAllByRole('link')).toHaveLength(0)
    }
    expect(within(row('Cancelled cheque')).getAllByRole('link')).toHaveLength(2)
  })

  it('a lower-case doc_type ("pan_card") is not matched to the PAN card row', async () => {
    answerWith(detail({ documents: [{ ...panCard, doc_type: 'pan_card' }] }))
    renderAt('/vendors/5')
    await loaded()
    expect(row('PAN card')).toHaveTextContent('Not uploaded')
    expect(screen.queryByRole('link', { name: /PAN card/ })).toBeNull()
  })
})

describe('QA detail: error answers', () => {
  it('a 500 shows the server-problem message, and Try again recovers', async () => {
    const fetchMock = answerWith({ detail: 'boom' }, 500)
    const user = userEvent.setup()
    renderAt('/vendors/5')
    expect(await screen.findByRole('alert')).toHaveTextContent('The server had a problem (error 500). Please try again.')
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(detail())))
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await loaded()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('network down shows the network message with Try again', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    renderAt('/vendors/5')
    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('a 200 that is not JSON shows the bad-answer message', async () => {
    mockFetch(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('<html>')) }))
    renderAt('/vendors/5')
    await badAnswerShown()
  })

  it('a 404 with a non-JSON body still shows "Vendor not found", with no Try again', async () => {
    mockFetch(() => Promise.resolve({ ok: false, status: 404, json: () => Promise.reject(new SyntaxError('<html>')) }))
    renderAt('/vendors/5')
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('a 422 (not a 404) shows the general error view with Try again', async () => {
    answerWith({ errors: { id: 'Bad id.' } }, 422)
    renderAt('/vendors/5')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Vendor not found' })).toBeNull()
  })

  it('Try again clicked twice before React redraws sends one new request', async () => {
    let calls = 0
    const fetchMock = mockFetch(() => {
      calls += 1
      // The first answer fails; the retry waits forever, holding "Loading…".
      return calls === 1 ? Promise.resolve(jsonResponse({}, 500)) : new Promise(() => {})
    })
    renderAt('/vendors/5')
    const button = await screen.findByRole('button', { name: 'Try again' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
