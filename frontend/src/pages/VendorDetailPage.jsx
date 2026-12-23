import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { deleteVendor, documentUrl, getVendor } from '../api'
import StatusBadge from '../components/StatusBadge'
import { formatDate } from '../format'

// The three document types, in the order the table always shows them.
// Same types as the doc_type values in backend/schema.sql.
const DOCUMENT_TYPES = [
  { type: 'PAN_CARD', label: 'PAN card' },
  { type: 'GST_CERTIFICATE', label: 'GST certificate' },
  { type: 'CANCELLED_CHEQUE', label: 'Cancelled cheque' },
]

/**
 * One vendor's page at /vendors/:id: its details and its documents.
 */
export default function VendorDetailPage() {
  // useParams reads the parts of the address named in the route: for the
  // route "/vendors/:id" and the address /vendors/12, id is "12" (text).
  // We pass it on as it is; the backend decides whether it is a valid id.
  const { id } = useParams()

  // `key` makes React start a fresh VendorDetail whenever the id changes
  // (for example Back from /vendors/2 to /vendors/1): nothing from the old
  // vendor, not its data, error or "Vendor created." message, carries over.
  return <VendorDetail key={id} id={id} />
}

function VendorDetail({ id }) {
  const location = useLocation()
  const navigate = useNavigate()

  // "Vendor created." and "Vendor updated." come from the create and edit
  // pages as router state: a value stored with this history entry, not in
  // the URL. We copy the message into component state once, on the first
  // render (a function given to useState runs only then), so it stays on
  // screen until the admin leaves the page...
  const [message] = useState(() => successMessage(location.state))

  // ...and then remove the state from the history entry. navigate with
  // replace: true swaps the current entry for one without the state,
  // instead of adding a new one, so a refresh or coming back with
  // Back/Forward does not announce the message a second time.
  useEffect(() => {
    if (successMessage(location.state)) {
      navigate(location.pathname + location.search, { replace: true, state: null })
    }
  }, [location, navigate])

  // The vendor once loaded, or the error that stopped it.
  const [vendor, setVendor] = useState(null)
  const [error, setError] = useState(null)
  // Bumped by "Try again": a new value makes the effect below run again.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    // Same idea as the list page: if the admin leaves before the answer
    // comes, the cleanup sets `ignore`, and the late answer is dropped.
    let ignore = false
    getVendor(id)
      .then((data) => {
        if (!ignore) setVendor(data)
      })
      .catch((err) => {
        if (!ignore) setError(err)
      })
    return () => {
      ignore = true
    }
  }, [id, attempt])

  function tryAgain() {
    setError(null)
    setAttempt((count) => count + 1)
  }

  return (
    <section className="detail-page">
      <Link to="/vendors" className="back-link">
        Back to vendors
      </Link>

      {message && (
        <p className="success-message" role="status">
          {message}
        </p>
      )}

      <DetailBody vendor={vendor} error={error} onTryAgain={tryAgain} />
    </section>
  )
}

// The message to show for the router state, or '' for none.
function successMessage(state) {
  if (state?.created) return 'Vendor created.'
  if (state?.updated) return 'Vendor updated.'
  return ''
}

// Loading, not found, another error, or the vendor itself.
function DetailBody({ vendor, error, onTryAgain }) {
  if (error && error.status === 404) {
    return (
      <div className="placeholder">
        <h1>Vendor not found</h1>
        <p>This vendor does not exist or was deleted.</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="error-box" role="alert">
        <p>{error.message}</p>
        <button type="button" className="button" onClick={onTryAgain}>
          Try again
        </button>
      </div>
    )
  }

  // No role="status" here, unlike the list page: the page keeps one
  // status message, "Vendor created.", so a screen reader announces it
  // and tests can find it as the only one.
  if (!vendor) {
    return <p className="status-message">Loading…</p>
  }

  return <VendorDetails vendor={vendor} />
}

// The loaded vendor: heading with Edit and Delete, the delete panel when
// open, the details and the documents.
function VendorDetails({ vendor }) {
  const navigate = useNavigate()

  // Whether the "Delete ...?" panel is open, whether the request is on its
  // way, and the message of a failed attempt ('' for none).
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  // The real "one request at a time" lock (same as VendorCreatePage): a
  // ref changes at once, while `deleting` only disables the button after
  // React redraws, so two quick clicks could both get through without it.
  const inFlight = useRef(false)

  // False once the page is gone, so a late answer does not move the admin
  // (same as VendorEditPage).
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // Moving focus with refs: a ref given to an element (ref={...}) holds
  // that DOM element, so we can call .focus() on it. Keyboard and screen
  // reader users then land where the action is, instead of being left on
  // a button that just disappeared or was disabled.
  const deleteButtonRef = useRef(null)
  const cancelRef = useRef(null)

  // When the panel opens, and again after a failed attempt (the clicked
  // button was disabled meanwhile, which drops its focus), focus goes to
  // Cancel: the safe choice, so a stray Enter never deletes.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus()
  }, [confirming, deleteError])

  function closePanel() {
    setConfirming(false)
    setDeleteError('')
    // Back to the button that opened the panel, so the admin is not lost.
    deleteButtonRef.current?.focus()
  }

  async function confirmDelete() {
    if (inFlight.current) return
    inFlight.current = true
    setDeleting(true)
    setDeleteError('')
    // Both ways to the list use replace: true, so the list takes the place
    // of this vendor's history entry. Back then skips the deleted vendor
    // (it would only show "Vendor not found") and goes where the admin
    // was before opening it.
    try {
      // The id from the server, like the Edit link.
      await deleteVendor(String(vendor.id))
      if (mounted.current) navigate('/vendors', { replace: true, state: { deleted: true } })
    } catch (error) {
      if (!mounted.current) return
      if (error.status === 404) {
        // Someone else deleted it first: the result is the same, so go to
        // the list and say so, instead of an error the admin cannot fix.
        navigate('/vendors', { replace: true, state: { alreadyDeleted: true } })
      } else {
        // Network or server problem: the panel stays open with the message,
        // so the admin can try again or cancel. Nothing was deleted.
        setDeleteError(error.message || 'Something went wrong. Please try again.')
      }
    } finally {
      inFlight.current = false
      if (mounted.current) setDeleting(false)
    }
  }

  return (
    <>
      <div className="page-heading detail-heading">
        <h1 className="detail-title">
          {vendor.name} <StatusBadge status={vendor.status} />
        </h1>
        <div className="heading-actions">
          {/* The id from the server, not the address, so /vendors/007 edits vendor 7. */}
          <Link to={`/vendors/${vendor.id}/edit`} className="button">
            Edit
          </Link>
          <button
            type="button"
            className="button button-danger"
            ref={deleteButtonRef}
            onClick={() => setConfirming(true)}
          >
            Delete
          </button>
        </div>
      </div>

      {confirming && (
        <DeletePanel
          vendorName={vendor.name}
          deleting={deleting}
          error={deleteError}
          cancelRef={cancelRef}
          onConfirm={confirmDelete}
          onCancel={closePanel}
        />
      )}

      {/* A description list: each <dt> (the label) is followed by its <dd> (the value). */}
      <dl className="detail-list">
        <dt>Email</dt>
        <dd>{vendor.email}</dd>
        <dt>Phone</dt>
        <dd>{vendor.phone}</dd>
        <dt>PAN number</dt>
        <dd>{vendor.pan_number}</dd>
        <dt>GST number</dt>
        <dd>{vendor.gst_number || '—'}</dd>
        <dt>Category</dt>
        <dd>{vendor.category}</dd>
        <dt>Address</dt>
        <dd>{vendor.address}</dd>
        <dt>City</dt>
        <dd>{vendor.city}</dd>
        <dt>Pincode</dt>
        <dd>{vendor.pincode}</dd>
        <dt>Created</dt>
        <dd>{formatDate(vendor.created_at)}</dd>
        <dt>Last updated</dt>
        <dd>{formatDate(vendor.updated_at)}</dd>
      </dl>

      <h2>Documents</h2>
      <DocumentsTable documents={vendor.documents} />
    </>
  )
}

// The "Delete {name}?" confirmation, shown under the heading.
//
// Why a panel and not window.confirm(): confirm() is a browser box we
// cannot style or put the vendor's name and the "documents are kept" note
// in nicely, it freezes the whole page while open, and it cannot show a
// failed delete's message or a "Deleting…" state. A plain <div> is used,
// not <dialog>, to keep it simple: it sits in the page, nothing to open
// or close with special browser calls.
//
// role="alertdialog" tells screen readers this is a question that needs
// an answer. aria-labelledby and aria-describedby point at the ids of the
// question and the note, so both are read out when focus moves in.
function DeletePanel({ vendorName, deleting, error, cancelRef, onConfirm, onCancel }) {
  // Escape is the usual "never mind" key for a dialog. Ignored while the
  // request is on its way, like the disabled Cancel button.
  function handleKeyDown(event) {
    if (event.key === 'Escape' && !deleting) onCancel()
  }

  return (
    <div
      className="confirm-panel"
      role="alertdialog"
      aria-labelledby="delete-panel-title"
      aria-describedby="delete-panel-note"
      onKeyDown={handleKeyDown}
    >
      <p id="delete-panel-title" className="confirm-panel-title">
        Delete {vendorName}?
      </p>
      <p id="delete-panel-note">It will disappear from the list. Its documents are kept.</p>

      {error && (
        <p className="confirm-panel-error" role="alert">
          {error}
        </p>
      )}

      <div className="confirm-panel-actions">
        <button type="button" className="button button-danger" disabled={deleting} onClick={onConfirm}>
          {deleting ? 'Deleting…' : 'Delete'}
        </button>
        <button type="button" className="button" disabled={deleting} ref={cancelRef} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

// One row per document type, in a fixed order. A type the server sends
// that is not in DOCUMENT_TYPES is never looked up, so it is not shown.
function DocumentsTable({ documents }) {
  return (
    <div className="table-scroll">
      <table className="vendor-table">
        <thead>
          <tr>
            <th scope="col">Document</th>
            <th scope="col">Uploaded</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {DOCUMENT_TYPES.map(({ type, label }) => {
            const doc = documents.find((item) => item.doc_type === type)
            return (
              <tr key={type}>
                <td>{label}</td>
                <td>{doc ? formatDate(doc.uploaded_at) : 'Not uploaded'}</td>
                <td>{doc && <DocumentLinks docId={doc.id} label={label} />}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// Plain <a> links straight to the backend, not React Router's <Link>
// (which only moves between pages of this app) and not a fetch: the
// browser itself opens or saves the file. The server decides which with
// its Content-Disposition header ("inline" to view, "attachment" with
// ?download=1 to save).
// The aria-labels name the document, so a screen reader hears
// "View PAN card" rather than three identical "View" links.
function DocumentLinks({ docId, label }) {
  return (
    <span className="document-actions">
      {/* target="_blank" opens a new tab, so the admin keeps this page.
          rel="noopener noreferrer" stops the new tab from reaching back
          into this one (window.opener) and from being told which page
          sent it there. */}
      <a href={documentUrl(docId)} target="_blank" rel="noopener noreferrer" aria-label={`View ${label}`}>
        View
      </a>
      <a href={documentUrl(docId, { download: true })} aria-label={`Download ${label}`}>
        Download
      </a>
    </span>
  )
}
