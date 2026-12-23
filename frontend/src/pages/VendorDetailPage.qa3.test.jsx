// QA tests for T6f: the Delete button and its confirmation panel on the
// vendor detail page, the delete flows, and the history after a delete.
// The backend is faked with fetchMock; no server needed.
// Every test fails if React logs an error or warning (console.error).
import { readFileSync } from 'node:fs'
import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { NETWORK_ERROR } from '../api'
import { jsonResponse, listPage, mockFetch, vendor } from '../test/fetchMock'

// ---------- helpers ----------

// One vendor as GET /vendors/{id} returns it.
const detail = (overrides = {}) => ({ ...vendor({ id: 5, name: 'Acme Traders', ...overrides }), documents: [] })

// A 204 "No Content", as DELETE /vendors/{id} answers. json() would throw.
const noContent = () => ({ ok: true, status: 204, json: () => Promise.reject(new SyntaxError('no body')) })
const notFound = () => jsonResponse({ error: 'Vendor not found.' }, 404)
const serverError = () => jsonResponse({ detail: 'boom' }, 500)
const networkDown = () => Promise.reject(new TypeError('Failed to fetch'))

// A promise the test resolves by hand, to hold a request "in flight".
function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

// A fake backend. GET /vendors/{id} answers `vendorBody` (404 once deleted),
// GET /vendors answers a list with "Other Vendor", and DELETE answers
// whatever `remove()` gives (a response, or a promise of one).
function fakeBackend({ remove = noContent, vendorBody = detail() } = {}) {
  let deleted = false
  return mockFetch((url, options = {}) => {
    if (options.method === 'DELETE') {
      return Promise.resolve(remove()).then((response) => {
        if (response.status === 204) deleted = true
        return response
      })
    }
    const path = new URL(url).pathname
    if (path === '/vendors') {
      return Promise.resolve(jsonResponse(listPage([vendor({ id: 9, name: 'Other Vendor' })])))
    }
    if (deleted) return Promise.resolve(notFound())
    return Promise.resolve(jsonResponse(vendorBody))
  })
}

const deleteCalls = (fetchMock) => fetchMock.mock.calls.filter(([, options]) => options?.method === 'DELETE')
const listCalls = (fetchMock) => fetchMock.mock.calls.filter(([url]) => new URL(url).pathname === '/vendors')

// Shows the current address (with its query) and its router state.
// `onLocation` lets a test keep the latest location object.
function LocationDisplay({ onLocation }) {
  const location = useLocation()
  onLocation?.(location)
  return (
    <div data-testid="location">
      {location.pathname + location.search} {JSON.stringify(location.state)}
    </div>
  )
}

// Buttons that act like the browser's Back and Forward.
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

// `entries` is the history; the last one is the current page, unless
// `index` says otherwise.
function renderApp({ entries = ['/vendors/5'], index, strict = false, onLocation } = {}) {
  const tree = (
    <MemoryRouter initialEntries={entries} initialIndex={index ?? entries.length - 1}>
      <AppRoutes />
      <LocationDisplay onLocation={onLocation} />
      <HistoryButtons />
    </MemoryRouter>
  )
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree)
}

const currentLocation = () => screen.getByTestId('location').textContent

// The heading's Delete button (the panel has its own Delete button too).
const headingDelete = () => screen.getAllByRole('button', { name: 'Delete' })[0]
const panelButton = (name) => within(screen.getByRole('alertdialog')).getByRole('button', { name })

async function openPanel(user, name = /Acme Traders/) {
  await screen.findByRole('heading', { name })
  await user.click(headingDelete())
  return screen.getByRole('alertdialog')
}

// Fail any test that makes React print an error or a warning.
let consoleError
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error')
})
afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled()
})

// ---------- the panel's content ----------

describe('QA T6f panel: content', () => {
  it('shows a name with HTML in it as plain text, with no element made from it', async () => {
    const user = userEvent.setup()
    const name = '<img src=x onerror="alert(1)"><b>Bold</b>'
    fakeBackend({ vendorBody: detail({ name }) })
    renderApp()
    const panel = await openPanel(user, /Bold/)
    expect(panel).toHaveAccessibleName(`Delete ${name}?`)
    expect(panel.querySelector('img')).toBeNull()
    expect(panel.querySelector('b')).toBeNull()
  })

  it('shows a very long unbroken name in full inside a <p> of the panel', async () => {
    const user = userEvent.setup()
    const name = 'A'.repeat(500)
    fakeBackend({ vendorBody: detail({ name }) })
    renderApp()
    const panel = await openPanel(user, /AAAA/)
    const title = within(panel).getByText(`Delete ${name}?`)
    expect(title.tagName).toBe('P')
    expect(title.closest('.confirm-panel')).toBe(panel)
  })

  it('the CSS lets text in the panel wrap anywhere, so a long name cannot overflow', () => {
    // The rule for ".confirm-panel p" in index.css, read as text (Vitest
    // does not apply the stylesheet in jsdom, so the rule itself is checked).
    // The path is from frontend/, where npm test runs.
    const css = readFileSync('src/index.css', 'utf8')
    const rule = /\.confirm-panel p\s*\{([^}]*)\}/.exec(css)
    expect(rule).not.toBeNull()
    expect(rule[1]).toMatch(/overflow-wrap:\s*anywhere/)
  })

  it('aria-labelledby and aria-describedby point at ids that exist once, inside the panel', async () => {
    const user = userEvent.setup()
    fakeBackend()
    renderApp()
    const panel = await openPanel(user)
    for (const attribute of ['aria-labelledby', 'aria-describedby']) {
      const id = panel.getAttribute(attribute)
      expect(id).toBeTruthy()
      expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1)
      expect(panel.contains(document.getElementById(id))).toBe(true)
    }
    expect(panel).toHaveAccessibleDescription('It will disappear from the list. Its documents are kept.')
  })

  it('sits under the heading and above the details list', async () => {
    const user = userEvent.setup()
    fakeBackend()
    renderApp()
    const panel = await openPanel(user)
    const heading = screen.getByRole('heading', { name: /Acme Traders/ })
    const details = document.querySelector('dl.detail-list')
    expect(heading.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(panel.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

// ---------- focus and keyboard ----------

describe('QA T6f panel: focus and keyboard', () => {
  it('Tab goes heading Delete -> panel Delete -> Cancel, and Shift+Tab goes back', async () => {
    const user = userEvent.setup()
    fakeBackend()
    renderApp()
    await openPanel(user)
    expect(panelButton('Cancel')).toHaveFocus()
    await user.tab({ shift: true })
    expect(panelButton('Delete')).toHaveFocus()
    await user.tab({ shift: true })
    expect(headingDelete()).toHaveFocus()
    await user.tab()
    await user.tab()
    expect(panelButton('Cancel')).toHaveFocus()
  })

  it('Enter on the focused Cancel closes the panel and deletes nothing', async () => {
    const user = userEvent.setup()
    const fetchMock = fakeBackend()
    renderApp()
    await openPanel(user)
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(headingDelete()).toHaveFocus()
    expect(deleteCalls(fetchMock)).toHaveLength(0)
  })

  it('Escape while deleting is ignored: the panel stays, then the 204 goes to the list', async () => {
    const user = userEvent.setup()
    const answer = deferred()
    fakeBackend({ remove: () => answer.promise })
    renderApp()
    await openPanel(user)
    await user.click(panelButton('Delete'))
    expect(panelButton('Deleting…')).toBeDisabled()

    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(panelButton('Deleting…')).toBeDisabled()
    expect(panelButton('Cancel')).toBeDisabled()

    await act(async () => answer.resolve(noContent()))
    expect(await screen.findByText('Vendor deleted.')).toBeInTheDocument()
  })

  it('Escape after a failed attempt closes the panel; reopening shows no old error', async () => {
    const user = userEvent.setup()
    fakeBackend({ remove: serverError })
    renderApp()
    await openPanel(user)
    await user.click(panelButton('Delete'))
    await within(screen.getByRole('alertdialog')).findByRole('alert')

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(headingDelete()).toHaveFocus()

    await user.click(headingDelete())
    const panel = screen.getByRole('alertdialog')
    expect(within(panel).queryByRole('alert')).toBeNull()
    expect(panelButton('Cancel')).toHaveFocus()
    expect(panelButton('Delete')).toBeEnabled()
  })

  it('clicking the heading Delete again while the panel is open keeps one panel and sends nothing', async () => {
    const user = userEvent.setup()
    const fetchMock = fakeBackend()
    renderApp()
    await openPanel(user)
    await user.click(headingDelete())
    await user.click(headingDelete())
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1)
    expect(deleteCalls(fetchMock)).toHaveLength(0)
  })

  it('Cancel then reopen: a fresh panel with focus on Cancel, nothing sent', async () => {
    const user = userEvent.setup()
    const fetchMock = fakeBackend()
    renderApp()
    await openPanel(user)
    await user.click(panelButton('Cancel'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await user.click(headingDelete())
    expect(screen.getByRole('alertdialog')).toHaveAccessibleName('Delete Acme Traders?')
    expect(panelButton('Cancel')).toHaveFocus()
    expect(deleteCalls(fetchMock)).toHaveLength(0)
  })

  it('focus goes back to Cancel after each of two failures in a row with the same message', async () => {
    const user = userEvent.setup()
    fakeBackend({ remove: serverError })
    renderApp()
    await openPanel(user)
    for (let attempt = 0; attempt < 2; attempt++) {
      await user.click(panelButton('Delete'))
      await waitFor(() => expect(panelButton('Delete')).toBeEnabled())
      expect(within(screen.getByRole('alertdialog')).getByRole('alert')).toHaveTextContent('error 500')
      expect(panelButton('Cancel')).toHaveFocus()
    }
  })
})

// ---------- one request at a time ----------

describe('QA T6f delete: one request at a time', () => {
  it('Enter twice on the focused panel Delete sends one DELETE', async () => {
    const user = userEvent.setup()
    const answer = deferred()
    const fetchMock = fakeBackend({ remove: () => answer.promise })
    renderApp()
    await openPanel(user)
    panelButton('Delete').focus()
    await user.keyboard('{Enter}{Enter}')
    expect(deleteCalls(fetchMock)).toHaveLength(1)
    await act(async () => answer.resolve(noContent()))
    await screen.findByText('Vendor deleted.')
    expect(deleteCalls(fetchMock)).toHaveLength(1)
  })

  it('two synchronous clicks (before any redraw) send one DELETE', async () => {
    const user = userEvent.setup()
    const fetchMock = fakeBackend()
    renderApp()
    await openPanel(user)
    const button = panelButton('Delete')
    fireEvent.click(button)
    fireEvent.click(button)
    await screen.findByText('Vendor deleted.')
    expect(deleteCalls(fetchMock)).toHaveLength(1)
  })

  it('clicking the heading Delete during the request changes nothing', async () => {
    const user = userEvent.setup()
    const answer = deferred()
    const fetchMock = fakeBackend({ remove: () => answer.promise })
    renderApp()
    await openPanel(user)
    await user.click(panelButton('Delete'))
    await user.click(headingDelete())
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1)
    expect(panelButton('Deleting…')).toBeDisabled()
    await act(async () => answer.resolve(noContent()))
    await screen.findByText('Vendor deleted.')
    expect(deleteCalls(fetchMock)).toHaveLength(1)
  })
})

// ---------- results of a delete ----------

describe('QA T6f delete: results', () => {
  it('a 204 shows "Vendor deleted." exactly once, and a refresh of that entry shows nothing', async () => {
    const user = userEvent.setup()
    fakeBackend()
    let latest
    const { unmount } = renderApp({ entries: ['/vendors', '/vendors/5'], onLocation: (l) => (latest = l) })
    await openPanel(user)
    await user.click(panelButton('Delete'))
    await screen.findByText('Other Vendor')
    expect(screen.getAllByText('Vendor deleted.')).toHaveLength(1)
    await waitFor(() => expect(currentLocation()).toBe('/vendors null'))

    // "Refresh": a new app started at the very entry the admin is on.
    unmount()
    render(
      <MemoryRouter initialEntries={[latest]}>
        <AppRoutes />
      </MemoryRouter>,
    )
    await screen.findByText('Other Vendor')
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
  })

  it('a 404 says "This vendor was already deleted." and not "Vendor deleted."', async () => {
    const user = userEvent.setup()
    fakeBackend({ remove: notFound })
    renderApp()
    await openPanel(user)
    await user.click(panelButton('Delete'))
    expect(await screen.findByText('This vendor was already deleted.')).toHaveAttribute('role', 'status')
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
  })

  it('500, then network failure, then 204: each error shows in the panel, the last try works', async () => {
    const user = userEvent.setup()
    const answers = [serverError, networkDown, noContent]
    const fetchMock = fakeBackend({ remove: () => answers.shift()() })
    renderApp()
    await openPanel(user)

    await user.click(panelButton('Delete'))
    expect(await within(screen.getByRole('alertdialog')).findByRole('alert')).toHaveTextContent('error 500')
    expect(currentLocation()).toBe('/vendors/5 null')

    await user.click(panelButton('Delete'))
    await waitFor(() =>
      expect(within(screen.getByRole('alertdialog')).getByRole('alert')).toHaveTextContent(NETWORK_ERROR),
    )
    expect(panelButton('Delete')).toBeEnabled()

    await user.click(panelButton('Delete'))
    await screen.findByText('Vendor deleted.')
    expect(deleteCalls(fetchMock)).toHaveLength(3)
  })

  it('a vendor opened as /vendors/007 is deleted as /vendors/5 (the id from the server)', async () => {
    const user = userEvent.setup()
    const fetchMock = fakeBackend()
    renderApp({ entries: ['/vendors', '/vendors/007'] })
    await openPanel(user)
    await user.click(panelButton('Delete'))
    await screen.findByText('Vendor deleted.')
    expect(deleteCalls(fetchMock)[0][0]).toBe('http://localhost:8000/vendors/5')
  })
})

// ---------- leaving while the request is on its way ----------

describe('QA T6f delete: leaving mid-delete', () => {
  for (const [label, late] of [
    ['204', noContent],
    ['404', notFound],
    ['500', serverError],
  ]) {
    it(`going to Edit mid-delete, then a late ${label}: the admin stays on the edit page`, async () => {
      const user = userEvent.setup()
      const answer = deferred()
      fakeBackend({ remove: () => answer.promise })
      renderApp()
      await openPanel(user)
      await user.click(panelButton('Delete'))
      await user.click(screen.getByRole('link', { name: 'Edit' }))
      await waitFor(() => expect(currentLocation()).toBe('/vendors/5/edit null'))

      await act(async () => answer.resolve(late()))
      expect(currentLocation()).toBe('/vendors/5/edit null')
      expect(screen.queryByText('Vendor deleted.')).toBeNull()
      expect(screen.queryByText('This vendor was already deleted.')).toBeNull()
    })
  }

  it('the whole app closing mid-delete, then a late network failure: no warning', async () => {
    const user = userEvent.setup()
    const answer = deferred()
    fakeBackend({ remove: () => answer.promise })
    const { unmount } = renderApp()
    await openPanel(user)
    await user.click(panelButton('Delete'))
    unmount()
    await act(async () => answer.resolve(Promise.reject(new TypeError('Failed to fetch'))))
  })
})

// ---------- StrictMode (as in main.jsx) ----------

describe('QA T6f delete: StrictMode', () => {
  it('open, cancel, reopen, delete: one DELETE, the message once, state cleared', async () => {
    const user = userEvent.setup()
    const fetchMock = fakeBackend()
    renderApp({ entries: ['/vendors', '/vendors/5'], strict: true })
    await openPanel(user)
    expect(panelButton('Cancel')).toHaveFocus()
    await user.click(panelButton('Cancel'))
    expect(headingDelete()).toHaveFocus()
    await user.click(headingDelete())
    await user.click(panelButton('Delete'))

    await screen.findByText('Other Vendor')
    expect(screen.getAllByText('Vendor deleted.')).toHaveLength(1)
    await waitFor(() => expect(currentLocation()).toBe('/vendors null'))
    // Still there after the search pause (no effect hides it later).
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)))
    expect(screen.getByText('Vendor deleted.')).toBeInTheDocument()
    expect(deleteCalls(fetchMock)).toHaveLength(1)
  })

  it('a 404 shows "This vendor was already deleted." once', async () => {
    const user = userEvent.setup()
    fakeBackend({ remove: notFound })
    renderApp({ strict: true })
    await openPanel(user)
    await user.click(panelButton('Delete'))
    await screen.findByText('Other Vendor')
    expect(screen.getAllByText('This vendor was already deleted.')).toHaveLength(1)
  })

  it('a 500 keeps the panel open with the error and focus on Cancel', async () => {
    const user = userEvent.setup()
    fakeBackend({ remove: serverError })
    renderApp({ strict: true })
    await openPanel(user)
    await user.click(panelButton('Delete'))
    expect(await within(screen.getByRole('alertdialog')).findByRole('alert')).toHaveTextContent('error 500')
    expect(panelButton('Cancel')).toHaveFocus()
  })
})

// ---------- history ----------

describe('QA T6f history after a delete', () => {
  it('from a filtered list: the delete goes to plain /vendors; Back restores the filters', async () => {
    const user = userEvent.setup()
    const fetchMock = fakeBackend()
    renderApp({ entries: ['/vendors?page=2&search=a%20b&category=IT', '/vendors/5'] })
    await openPanel(user)
    await user.click(panelButton('Delete'))
    await screen.findByText('Vendor deleted.')

    // Current behaviour, reported: the filters and page are NOT kept.
    await waitFor(() => expect(currentLocation()).toBe('/vendors null'))
    expect(screen.getByLabelText('Search')).toHaveValue('')
    expect(screen.getByLabelText('Category')).toHaveValue('')

    // Back skips the deleted vendor and brings the filtered list back.
    await user.click(screen.getByRole('button', { name: 'test-back' }))
    await waitFor(() => expect(currentLocation()).toBe('/vendors?page=2&search=a%20b&category=IT null'))
    expect(screen.getByLabelText('Search')).toHaveValue('a b')
    expect(screen.getByLabelText('Category')).toHaveValue('IT')
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
    await waitFor(() => expect(listCalls(fetchMock).length).toBeGreaterThanOrEqual(2))
    const lastList = new URL(listCalls(fetchMock).at(-1)[0])
    expect(Object.fromEntries(lastList.searchParams)).toEqual({ page: '2', search: 'a b', category: 'IT' })

    // Forward is the plain list, with no message, never the vendor.
    await user.click(screen.getByRole('button', { name: 'test-forward' }))
    await waitFor(() => expect(currentLocation()).toBe('/vendors null'))
    expect(screen.queryByText('Vendor deleted.')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Vendor not found' })).toBeNull()
  })

  it('Forward to an edit page opened before the delete shows "Vendor not found", no crash', async () => {
    const user = userEvent.setup()
    fakeBackend()
    // History: list, vendor 5 (current), its edit page ahead of it.
    renderApp({ entries: ['/vendors', '/vendors/5', '/vendors/5/edit'], index: 1 })
    await openPanel(user)
    await user.click(panelButton('Delete'))
    await screen.findByText('Vendor deleted.')
    await user.click(screen.getByRole('button', { name: 'test-forward' }))
    await waitFor(() => expect(currentLocation()).toBe('/vendors/5/edit null'))
    expect(await screen.findByRole('heading', { name: 'Vendor not found' })).toBeInTheDocument()
  })
})
