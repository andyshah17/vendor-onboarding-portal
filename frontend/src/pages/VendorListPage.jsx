import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { exportUrl, listVendors } from '../api'
import { CATEGORIES, STATUSES, pickChoice } from '../choices'
import StatusBadge from '../components/StatusBadge'
import { countVendors, formatDate } from '../format'

// How long to wait after the last keystroke before searching. Short enough
// to feel live, long enough not to send a request per letter.
export const SEARCH_DELAY_MS = 300

// Same limit as SEARCH_MAX_LENGTH in backend/app/vendors.py; the backend
// answers a longer search with a 422.
const SEARCH_MAX_LENGTH = 100

/**
 * The vendor list: search, filters, table and pagination.
 *
 * The search, filters and page live in the URL (?search=&category=&status=&page=)
 * rather than only in component memory, so Back, refresh and a copied
 * link all show the same list.
 */
export default function VendorListPage() {
  // useSearchParams is useState for the URL's query string: reading gives
  // the current values, setSearchParams changes the URL (adding a history
  // entry) and makes React show the page again with the new values.
  const [searchParams, setSearchParams] = useSearchParams()
  const urlSearch = searchParams.get('search') || ''
  const urlCategory = searchParams.get('category') || ''
  const urlStatus = searchParams.get('status') || ''
  // Kept as text: a hand-typed "?page=abc" goes to the backend as is, and
  // its 422 message is shown (see the error state below).
  const urlPage = searchParams.get('page') || ''

  // useLocation gives the current address. Its `key` is new for every
  // navigation, including Back/Forward, even when the address text is
  // the same as before. We use it below to notice "the user went somewhere".
  const location = useLocation()

  // useState gives a component memory between renders: a value plus a
  // function to change it. Changing it makes React redraw the component.
  // searchText is what the search box shows. It is separate from the URL
  // because the URL only catches up after the user stops typing.
  const [searchText, setSearchText] = useState(urlSearch)

  // "Vendor deleted." or "This vendor was already deleted." after a delete
  // ('' for none). See "Vendor deleted." below for where it comes from.
  const [deleteMessage, setDeleteMessage] = useState(() => deleteMessageFor(location.state))

  // The answer to the last finished request, tagged with which request it
  // was for. "Loading" is not stored: it simply means the newest answer is
  // for a different request than the one the URL asks for now.
  const requestKey = [urlPage, urlSearch, urlCategory, urlStatus].join('|')
  const [result, setResult] = useState({ key: null, data: null, error: null })
  const loading = result.key !== requestKey

  // useEffect runs code after React has drawn the page: the place for work
  // that talks to the outside world, like fetching. The list in [] says
  // "run again when one of these changes".
  useEffect(() => {
    // Stale responses: if the user changes the search while a request is
    // still on its way, the cleanup below sets `ignore` for the old one,
    // so only the newest request's answer is shown, whichever arrives last.
    let ignore = false
    const key = [urlPage, urlSearch, urlCategory, urlStatus].join('|')

    listVendors({ page: urlPage, search: urlSearch, category: urlCategory, status: urlStatus })
      .then((data) => {
        if (!ignore) setResult({ key, data, error: null })
      })
      .catch((error) => {
        if (!ignore) setResult({ key, data: null, error })
      })

    // The cleanup function: React calls it before running this effect
    // again, and when the page goes away.
    return () => {
      ignore = true
    }
  }, [urlPage, urlSearch, urlCategory, urlStatus])

  // ---- How the search box and the URL stay in step ----
  //
  // 1. Typing only changes searchText. An effect waits for a 300 ms pause
  //    in searchText, then calls applySearch. Enter calls it at once.
  // 2. applySearch puts the text in the URL, unless the URL already has
  //    it. It remembers that THIS page made that navigation.
  // 3. When the address changes and this page did not cause it (Back,
  //    Forward, a link), the box is set to the URL's search. That also
  //    cancels any typed search still waiting: the pause effect restarts
  //    with the URL's own text, and applying that changes nothing.
  // The page never overwrites the box because of its own navigation, so a
  // letter typed while the URL is catching up is never lost.

  // useRef is memory that does NOT redraw when it changes.
  //
  // "Stale closure": a timer started during one render keeps that render's
  // values. If the user picks a category during the pause, the timer would
  // still see the old URL and its update would wipe the category. So the
  // timer and the handlers read the URL and the URL setter from this ref,
  // which is refreshed after every render (no dependency list = every
  // time). useLayoutEffect runs right after the page is drawn, before any
  // timer can fire, so the ref is never a render behind.
  const latest = useRef({ searchParams, setSearchParams })
  useLayoutEffect(() => {
    latest.current = { searchParams, setSearchParams }
  })

  // The address (query part) this page itself last navigated to, so the
  // location effect below can tell its own navigations from the user's.
  const ownNavigation = useRef(null)

  // Every URL change this page makes goes through here.
  const navigateTo = useCallback((next) => {
    const text = next.toString()
    // location.search has a leading "?", or is '' when there is no query.
    ownNavigation.current = text ? `?${text}` : ''
    latest.current.setSearchParams(next)
  }, [])

  // Put the (trimmed) text in the URL, back on page 1, other filters kept.
  // Reads only refs, so a call from an old timer still sees the newest URL.
  const applySearch = useCallback(
    (text) => {
      const trimmed = text.trim()
      const current = latest.current.searchParams
      // Nothing new to search for: do not reset the page or add history.
      if (trimmed === (current.get('search') || '')) return
      const next = new URLSearchParams(current)
      if (trimmed) next.set('search', trimmed)
      else next.delete('search')
      next.delete('page')
      navigateTo(next)
    },
    [navigateTo],
  )

  // Debounce: every change to searchText starts a new 300 ms timer and the
  // cleanup cancels the previous one, so only a pause in typing searches.
  // The cleanup also runs when the page goes away, so no timer can change
  // the URL after the user has moved to another page.
  useEffect(() => {
    const timer = setTimeout(() => applySearch(searchText), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [searchText, applySearch])

  // Step 3 above. lastLocationKey skips the first run (the box already
  // starts with the URL's search).
  const lastLocationKey = useRef(location.key)
  useEffect(() => {
    if (location.key === lastLocationKey.current) return
    lastLocationKey.current = location.key
    const madeByThisPage = location.search === ownNavigation.current
    // Used once: a later Back/Forward to the same address is the user's.
    ownNavigation.current = null
    if (!madeByThisPage) {
      setSearchText(urlSearch)
      // The delete message belongs to the entry it arrived with. Back or
      // Forward to another list entry keeps this same page on screen
      // (same route), so without this the message would follow along.
      setDeleteMessage('')
    }
  }, [location.key, location.search, urlSearch])

  // ---- "Vendor deleted." after a delete ----
  //
  // The detail page sends { deleted: true } or { alreadyDeleted: true } as
  // router state. Same pattern as "Vendor created." on the detail page:
  // copy the message into component state on the first render (above), so
  // it stays on screen, then replace the history entry with one without
  // the state, so Back/Forward or a refresh does not show it again.
  const navigate = useNavigate()
  useEffect(() => {
    if (!deleteMessageFor(location.state)) return
    // The replace keeps the address exactly (location.search as it is, so
    // page, search and filters stay; the fetch does not run again since
    // none of them changed), adds no history entry, and only drops the
    // state. It does give the entry a new location.key, which step 3's
    // effect above would read as "the user went somewhere": it would reset
    // the search box and hide the message we just copied. So we record it
    // as this page's own navigation, like navigateTo does, and both stay.
    ownNavigation.current = location.search
    navigate(location.pathname + location.search, { replace: true, state: null })
  }, [location, navigate])

  /**
   * Change some query params. `changes` maps a name to its new value;
   * '' or null removes it. Any change other than the page itself goes back
   * to page 1, since page 4 of the old results means nothing for new ones.
   */
  function updateParams(changes) {
    const next = new URLSearchParams(latest.current.searchParams)
    for (const [key, value] of Object.entries(changes)) {
      if (value === '' || value === null || value === undefined) next.delete(key)
      else next.set(key, String(value))
    }
    if (!('page' in changes)) next.delete('page')
    navigateTo(next)
  }

  function handleSearchSubmit(event) {
    // A form would normally reload the page on Enter; we search instead.
    event.preventDefault()
    applySearch(searchText)
  }

  function clearFilters() {
    // Emptying the box also cancels a typed search still waiting (the
    // pause effect restarts with '', which matches the cleared URL).
    setSearchText('')
    navigateTo(new URLSearchParams())
  }

  const hasFilters = Boolean(urlSearch || urlCategory || urlStatus)

  // Export only when the list on screen is loaded, without an error, and
  // has vendors: while loading, on an error or with no results there is
  // nothing to export (and a link made for the old filters could save a
  // file that does not match the new list).
  const canExport = !loading && !result.error && result.data?.items.length > 0

  return (
    <section>
      {deleteMessage && (
        <p className="success-message" role="status">
          {deleteMessage}
        </p>
      )}

      <div className="page-heading">
        <h1>Vendors</h1>
        <div className="heading-actions">
          {canExport && (
            // A plain link, not a fetch: the server answers with a file
            // ("attachment"), so the browser saves it by itself. `download`
            // says the same from our side. The filters come from the URL,
            // not the search box, so the file matches the list on screen.
            <a
              href={exportUrl({ search: urlSearch, category: urlCategory, status: urlStatus })}
              download
              className="button"
              aria-label="Export the vendors shown to CSV"
            >
              Export CSV
            </a>
          )}
          <Link to="/vendors/new" className="button button-primary">
            Add vendor
          </Link>
        </div>
      </div>

      <div className="filters">
        <form role="search" onSubmit={handleSearchSubmit} className="filter-field filter-search">
          <label htmlFor="vendor-search">Search</label>
          <input
            id="vendor-search"
            type="search"
            placeholder="Name or email"
            maxLength={SEARCH_MAX_LENGTH}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </form>

        <div className="filter-field">
          <label htmlFor="vendor-category">Category</label>
          <select
            id="vendor-category"
            value={pickChoice(urlCategory, CATEGORIES)}
            onChange={(event) => updateParams({ category: event.target.value })}
          >
            <option value="">All</option>
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-field">
          <label htmlFor="vendor-status">Status</label>
          <select
            id="vendor-status"
            value={pickChoice(urlStatus, STATUSES)}
            onChange={(event) => updateParams({ status: event.target.value })}
          >
            <option value="">All</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </div>
      </div>

      <ListBody
        result={result}
        loading={loading}
        hasFilters={hasFilters}
        onClearFilters={clearFilters}
        onPageChange={(page) => updateParams({ page: page === 1 ? '' : page })}
        firstPageSearch={firstPageQuery(searchParams)}
      />
    </section>
  )
}

// The message for the router state the detail page sends after a
// delete, or '' for none.
function deleteMessageFor(state) {
  if (state?.deleted) return 'Vendor deleted.'
  if (state?.alreadyDeleted) return 'This vendor was already deleted.'
  return ''
}

// The query string without "page", for the "back to page 1" link.
function firstPageQuery(searchParams) {
  const next = new URLSearchParams(searchParams)
  next.delete('page')
  const text = next.toString()
  return text ? `?${text}` : ''
}

/**
 * Everything under the filters: loading, error, empty, or the table.
 * Props are the inputs a parent passes to a component, like arguments to
 * a function; ListBody only shows what it is given and keeps no state.
 */
function ListBody({ result, loading, hasFilters, onClearFilters, onPageChange, firstPageSearch }) {
  const { data, error } = result

  // An error stays on screen only until the next request finishes.
  if (error && !loading) {
    return <ErrorMessage error={error} />
  }

  // First load: nothing to show yet. Later loads keep the old rows on
  // screen (dimmed) so the table does not jump while the user types.
  if (!data) {
    return (
      <p className="status-message" role="status">
        Loading vendors...
      </p>
    )
  }

  const { items, page, total, total_pages: totalPages } = data

  if (items.length === 0) {
    // total > 0 with no rows means the page is past the end, for example
    // after the last vendor on it was deleted, or an old bookmark.
    const pastTheEnd = total > 0
    return (
      <div className="empty-state" aria-busy={loading}>
        <p>No vendors found.</p>
        {pastTheEnd ? (
          <p>
            This page is past the end of the list. <Link to={`/vendors${firstPageSearch}`}>Go to page 1</Link>
          </p>
        ) : (
          hasFilters && (
            <p>
              Try a different search, or{' '}
              <button type="button" className="link-button" onClick={onClearFilters}>
                clear the filters
              </button>
              .
            </p>
          )
        )}
      </div>
    )
  }

  return (
    <div className={loading ? 'list-results is-loading' : 'list-results'} aria-busy={loading}>
      {/* api.js lets a missing total or total_pages through (only a wrong
          type is refused), so leave out what we cannot show. */}
      {typeof total === 'number' && <p className="result-count">{countVendors(total)}</p>}

      {/* The wrapper scrolls sideways on narrow screens instead of squeezing the columns. */}
      <div className="table-scroll">
        <table className="vendor-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Phone</th>
              <th scope="col">Category</th>
              <th scope="col">City</th>
              <th scope="col">Status</th>
              <th scope="col">Created</th>
            </tr>
          </thead>
          <tbody>
            {/* key tells React which row is which, so it can update rows
                in place instead of redrawing the whole table. */}
            {items.map((vendor) => (
              <tr key={vendor.id}>
                <td className="name-cell">
                  <Link to={`/vendors/${vendor.id}`}>{vendor.name}</Link>
                </td>
                <td>{vendor.email}</td>
                <td>{vendor.phone}</td>
                <td>{vendor.category}</td>
                <td>{vendor.city}</td>
                <td>
                  <StatusBadge status={vendor.status} />
                </td>
                <td>{formatDate(vendor.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {typeof page === 'number' && typeof totalPages === 'number' && totalPages > 0 && (
        <nav className="pagination" aria-label="Pagination">
          <button type="button" className="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            Prev
          </button>
          <span>
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            className="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </div>
  )
}

// Field messages from a 422 (e.g. "?page=abc"), or the single friendly
// message for anything else.
function ErrorMessage({ error }) {
  const fieldMessages = Object.entries(error.fieldErrors || {})
  return (
    <div className="error-box" role="alert">
      {fieldMessages.length > 0 ? (
        <>
          <p>Some of the list options in the address are not valid:</p>
          <ul>
            {fieldMessages.map(([field, message]) => (
              <li key={field}>{message}</li>
            ))}
          </ul>
          <Link to="/vendors">Show all vendors</Link>
        </>
      ) : (
        <p>{error.message}</p>
      )}
    </div>
  )
}
