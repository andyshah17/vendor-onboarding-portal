import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { listAuditLog } from '../api'
import Pagination from '../components/Pagination'
import { formatDateTime } from '../format'
import { DOCUMENT_TYPES, FIELD_LABELS } from '../labels'

// The word shown in the "What" column for each action the server sends.
const ACTION_WORDS = { CREATE: 'Created', UPDATE: 'Updated', DELETE: 'Deleted' }

/**
 * The audit log at /audit-log: every vendor created, edited or deleted,
 * newest first, 20 per page.
 *
 * The page number lives in the URL (?page=2), like the vendor list, so
 * Back, refresh and a copied link show the same page.
 */
export default function AuditLogPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  // Kept as text: a hand-typed "?page=abc" goes to the backend as is, and
  // its 422 message is shown (see AuditLogBody).
  const urlPage = searchParams.get('page') || ''

  // The answer to the last finished request, tagged with the page it was
  // for. "Loading" means that answer is for another page than the URL's.
  // Same pattern as the vendor list.
  const [result, setResult] = useState({ key: null, data: null, error: null })
  const loading = result.key !== urlPage

  useEffect(() => {
    // Late answers: if the page changes while a request is on its way,
    // the cleanup sets `ignore` for the old one, so only the newest
    // request's answer is shown, whichever arrives last.
    let ignore = false
    listAuditLog(urlPage)
      .then((data) => {
        if (!ignore) setResult({ key: urlPage, data, error: null })
      })
      .catch((error) => {
        if (!ignore) setResult({ key: urlPage, data: null, error })
      })
    return () => {
      ignore = true
    }
  }, [urlPage])

  // Page 1 is the plain /audit-log address, so it has one URL only.
  function goToPage(page) {
    setSearchParams(page === 1 ? {} : { page: String(page) })
  }

  return (
    <section>
      <div className="page-heading">
        <h1>Audit log</h1>
      </div>
      <p className="page-intro">
        Every vendor created, edited or deleted, newest first. Vendors added before the log existed have no
        &quot;Created&quot; entry.
      </p>
      <AuditLogBody result={result} loading={loading} onPageChange={goToPage} />
    </section>
  )
}

/**
 * Everything under the heading: loading, error, empty, or the table.
 * Shows only what it is given and keeps no state.
 */
function AuditLogBody({ result, loading, onPageChange }) {
  const { data, error } = result

  // An error stays on screen only until the next request finishes.
  if (error && !loading) {
    return <ErrorMessage error={error} />
  }

  // First load: nothing to show yet. Later loads keep the old rows on
  // screen (faded) until the new page arrives.
  if (!data) {
    return (
      <p className="status-message" role="status">
        Loading the audit log...
      </p>
    )
  }

  const { items, page, total, total_pages: totalPages } = data

  if (items.length === 0) {
    // total > 0 with no rows means the page is past the end, e.g. an
    // old bookmark or a hand-typed ?page=99.
    return (
      <div className="empty-state" aria-busy={loading}>
        {total > 0 ? (
          <p>
            This page is past the end of the log. <Link to="/audit-log">Go to page 1</Link>
          </p>
        ) : (
          <p>No changes recorded yet.</p>
        )}
      </div>
    )
  }

  return (
    <div className={loading ? 'list-results is-loading' : 'list-results'} aria-busy={loading}>
      <div className="table-scroll">
        <table className="vendor-table audit-table">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Who</th>
              <th scope="col">What</th>
              <th scope="col">Vendor</th>
              <th scope="col">Changes</th>
            </tr>
          </thead>
          <tbody>
            {items.map((entry) => (
              <tr key={entry.id}>
                <td>{formatDateTime(entry.changed_at)}</td>
                <td>{entry.changed_by}</td>
                <td>{ACTION_WORDS[entry.action]}</td>
                <td className="name-cell">
                  {/* A deleted vendor's link leads to "Vendor not found":
                      the log keeps its history, the vendor page does not. */}
                  <Link to={`/vendors/${entry.vendor_id}`}>{entry.vendor_name}</Link>
                </td>
                <td className="changes-cell">
                  <ChangeList changes={entry.changes} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Pagination page={page} totalPages={totalPages} onPageChange={onPageChange} />
    </div>
  )
}

/**
 * What an edit changed, one line each: fields first, then documents,
 * each in form order (see inFormOrder).
 *   "Phone: 9876543210 → 9123456789"
 *   "PAN card replaced"
 * A "Created" or "Deleted" entry has no changes (null) and shows a dash.
 */
function ChangeList({ changes }) {
  const fieldLines = inFormOrder(changes?.fields, FIELD_ORDER).map(
    ([field, { old, new: newValue }]) => `${fieldLabel(field)}: ${shownValue(old)} → ${shownValue(newValue)}`,
  )
  const documentLines = inFormOrder(changes?.documents, DOCUMENT_ORDER).map(
    ([docType, what]) => `${documentLabel(docType)} ${what}`,
  )
  const lines = [...fieldLines, ...documentLines]

  if (lines.length === 0) return '—'
  return (
    <ul className="change-list">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  )
}

// The order the form shows the fields and the detail page the documents.
const FIELD_ORDER = Object.keys(FIELD_LABELS)
const DOCUMENT_ORDER = DOCUMENT_TYPES.map(({ type }) => type)

// The [key, value] pairs of `object`, sorted by where each key is in
// `order`. Needed because MySQL's JSON column re-sorts an object's keys
// (shorter keys first), so the server's order is not the form's.
// Keys not in `order` go last; sort keeps equal ones as they came, so
// unknown keys stay in the server's order.
function inFormOrder(object, order) {
  const position = (key) => (order.includes(key) ? order.indexOf(key) : order.length)
  return Object.entries(object || {}).sort(([a], [b]) => position(a) - position(b))
}

// "phone" -> "Phone". A field the app does not know yet (added on the
// server later) shows under its own name rather than not at all.
function fieldLabel(field) {
  // Only FIELD_LABELS' own keys: a plain lookup would also find built-in
  // object properties, so "constructor" would show as a function's text.
  return Object.hasOwn(FIELD_LABELS, field) ? FIELD_LABELS[field] : field
}

// "PAN_CARD" -> "PAN card"; an unknown type shows as it came.
function documentLabel(docType) {
  return DOCUMENT_TYPES.find(({ type }) => type === docType)?.label || docType
}

// A cleared GST number is null, and an empty text would show as nothing
// at all, so both read "(empty)".
function shownValue(value) {
  return value === null || value === '' ? '(empty)' : value
}

// Field messages from a 422 (e.g. "?page=abc"), or the single friendly
// message for anything else. Same as the vendor list's.
function ErrorMessage({ error }) {
  const fieldMessages = Object.entries(error.fieldErrors || {})
  return (
    <div className="error-box" role="alert">
      {fieldMessages.length > 0 ? (
        <>
          <p>The page number in the address is not valid:</p>
          <ul>
            {fieldMessages.map(([field, message]) => (
              <li key={field}>{message}</li>
            ))}
          </ul>
          <Link to="/audit-log">Go to page 1</Link>
        </>
      ) : (
        <p>{error.message}</p>
      )}
    </div>
  )
}
