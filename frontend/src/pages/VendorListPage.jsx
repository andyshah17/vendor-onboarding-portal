import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { listVendors } from '../api'
import { CATEGORIES, STATUSES, pickChoice } from '../choices'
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

  // useState gives a component memory between renders: a value plus a
  // function to change it. Changing it makes React redraw the component.
  // The search box has its own state because the URL only catches up after
  // the user stops typing.
  const [searchText, setSearchText] = useState(urlSearch)

  // When the URL's search changes from outside the box (Back button,
  // "Clear filters"), show it in the box. React's advice is to do this
  // while rendering, by remembering the last URL value we saw, rather than
  // in an effect (which would draw the old text once first).
  // The trim check keeps what the user is typing when only spaces differ
  // (the URL holds the trimmed text).
  const [seenUrlSearch, setSeenUrlSearch] = useState(urlSearch)
  if (urlSearch !== seenUrlSearch) {
    setSeenUrlSearch(urlSearch)
    if (searchText.trim() !== urlSearch) setSearchText(urlSearch)
  }

  // The answer to the last finished request, tagged with which request it
  // was for. "Loading" is not stored: it simply means the newest answer is
  // for a different request than the one the URL asks for now.
  const requestKey = [urlPage, urlSearch, urlCategory, urlStatus].join('|')
  const [result, setResult] = useState({ key: null, data: null, error: null })
  const loading = result.key !== requestKey

  // useRef is memory that does NOT redraw when it changes. Here: the
  // pending search timer, so the next keystroke can cancel it.
  const searchTimer = useRef(null)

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

  // Cancel a pending search timer when the page goes away, so it cannot
  // change the URL after the user has moved to another page.
  useEffect(() => {
    return () => clearTimeout(searchTimer.current)
  }, [])

  // The search value this page itself last put in the URL (see applySearch).
  const appliedSearch = useRef(null)

  // When the URL's search changes from outside (Back/Forward, a link),
  // drop any search still waiting for the typing pause: the box now shows
  // the URL's value, so applying the old typed text a moment later would
  // undo the user's Back. A change this page made itself is left alone,
  // in case the user has already typed the next letter.
  useEffect(() => {
    if (urlSearch !== appliedSearch.current) clearTimeout(searchTimer.current)
    appliedSearch.current = null
  }, [urlSearch])

  /**
   * Change some query params. `changes` maps a name to its new value;
   * '' or null removes it. Any change other than the page itself goes back
   * to page 1, since page 4 of the old results means nothing for new ones.
   */
  function updateParams(changes) {
    // The function form: React Router hands us the params to start from,
    // instead of this render's `searchParams` being copied.
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      for (const [key, value] of Object.entries(changes)) {
        if (value === '' || value === null || value === undefined) next.delete(key)
        else next.set(key, String(value))
      }
      if (!('page' in changes)) next.delete('page')
      return next
    })
  }

  function applySearch(text) {
    clearTimeout(searchTimer.current)
    const trimmed = text.trim()
    // Nothing new to search for: do not reset the page or add history.
    if (trimmed === urlSearch) return
    appliedSearch.current = trimmed
    updateParams({ search: trimmed })
  }

  // "Stale closure": every render makes brand-new copies of the functions
  // above, and each copy remembers the values of the render it came from
  // (urlSearch, searchParams, setSearchParams). The search timer waits
  // 300 ms; if the user picks a category in that time, the page renders
  // again, but the timer still holds the OLD applySearch, which only knows
  // the old URL, and its update wiped the new category.
  // Fix: the timer looks up the newest applySearch in this ref when it
  // fires. The ref is refreshed after every render (the effect has no
  // dependency list, so it runs each time).
  // Note: the function form of setSearchParams alone is not enough here,
  // because React Router fills in `current` from the render that the old
  // setSearchParams came from.
  const latestApplySearch = useRef(applySearch)
  useEffect(() => {
    latestApplySearch.current = applySearch
  })

  function handleSearchChange(event) {
    const text = event.target.value
    setSearchText(text)
    // Debounce: restart the timer on every keystroke; only the last one
    // (after SEARCH_DELAY_MS of quiet) actually searches.
    clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => latestApplySearch.current(text), SEARCH_DELAY_MS)
  }

  function handleSearchSubmit(event) {
    // A form would normally reload the page on Enter; we search instead.
    event.preventDefault()
    applySearch(searchText)
  }

  function clearFilters() {
    clearTimeout(searchTimer.current)
    setSearchText('')
    setSearchParams(new URLSearchParams())
  }

  const hasFilters = Boolean(urlSearch || urlCategory || urlStatus)

  return (
    <section>
      <div className="page-heading">
        <h1>Vendors</h1>
        <Link to="/vendors/new" className="button button-primary">
          Add vendor
        </Link>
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
            onChange={handleSearchChange}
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
                <td>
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

// The coloured status label. A missing status (null from a bad row) shows
// as an empty grey badge rather than crashing the whole table.
function StatusBadge({ status }) {
  const text = typeof status === 'string' ? status : ''
  return <span className={text ? `badge badge-${text.toLowerCase()}` : 'badge'}>{text}</span>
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
