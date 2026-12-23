import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { VENDOR_TEXT_FIELDS, getVendor, updateVendor } from '../api'
import VendorForm from '../components/VendorForm'

/**
 * "Edit vendor" at /vendors/:id/edit.
 *
 * Loads the vendor like the detail page, then shows the same VendorForm
 * as "Add vendor", filled in and told what is on file (`existing`).
 */
export default function VendorEditPage() {
  const { id } = useParams()
  // `key`: a different id starts a fresh page, as on the detail page.
  return <VendorEdit key={id} id={id} />
}

function VendorEdit({ id }) {
  const navigate = useNavigate()

  // ---- Loading the vendor (same states as the detail page) ----
  const [vendor, setVendor] = useState(null)
  const [loadError, setLoadError] = useState(null)
  // True after a 404, on load or on save (deleted while being edited).
  const [notFound, setNotFound] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let ignore = false
    getVendor(id)
      .then((data) => {
        if (!ignore) setVendor(data)
      })
      .catch((err) => {
        if (ignore) return
        if (err.status === 404) setNotFound(true)
        else setLoadError(err)
      })
    return () => {
      ignore = true
    }
  }, [id, attempt])

  function tryAgain() {
    setLoadError(null)
    setAttempt((count) => count + 1)
  }

  // ---- Saving (a copy of the create page's flow) ----
  const [submitting, setSubmitting] = useState(false)
  // A new object for every 422, so the form notices each answer.
  const [serverErrors, setServerErrors] = useState(null)
  // Problems the admin cannot fix in a field (server down, a 500).
  const [pageError, setPageError] = useState('')

  // The real "one request at a time" lock (see VendorCreatePage).
  const inFlight = useRef(false)

  // False once the page is gone, so a late answer does not move the admin.
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const pageErrorRef = useRef(null)
  useEffect(() => {
    if (pageError) pageErrorRef.current?.focus()
  }, [pageError])

  async function handleSubmit(values, files) {
    if (inFlight.current) return
    inFlight.current = true
    setSubmitting(true)
    setPageError('')
    try {
      const saved = await updateVendor(id, values, files)
      if (mounted.current) navigate(`/vendors/${saved.id}`, { state: { updated: true } })
    } catch (error) {
      if (!mounted.current) return
      if (error.status === 404) {
        setNotFound(true)
      } else if (error.status === 422 && Object.keys(error.fieldErrors ?? {}).length > 0) {
        setServerErrors(error.fieldErrors)
      } else {
        // The form is not touched, so every value and chosen file stays.
        setPageError(error.message || 'Something went wrong. Please try again.')
      }
    } finally {
      inFlight.current = false
      if (mounted.current) setSubmitting(false)
    }
  }

  if (notFound) {
    return (
      <section className="placeholder">
        <h1>Vendor not found</h1>
        <p>This vendor does not exist or was deleted.</p>
      </section>
    )
  }

  if (loadError) {
    return (
      <section className="form-page">
        <div className="error-box" role="alert">
          <p>{loadError.message}</p>
          <button type="button" className="button" onClick={tryAgain}>
            Try again
          </button>
        </div>
      </section>
    )
  }

  if (!vendor) {
    return <p className="status-message">Loading…</p>
  }

  return (
    <section className="form-page">
      <div className="page-heading">
        <h1>Edit vendor</h1>
      </div>
      {pageError && (
        <div className="error-box" role="alert" tabIndex={-1} ref={pageErrorRef}>
          <p>{pageError}</p>
        </div>
      )}
      {/* The form is drawn only once the vendor is here: it reads
          initialValues on its first render only. */}
      <VendorForm
        initialValues={formValues(vendor)}
        existing={{ pan_number: vendor.pan_number, gst_number: vendor.gst_number, documents: vendor.documents }}
        onSubmit={handleSubmit}
        submitting={submitting}
        serverErrors={serverErrors}
        submitLabel="Save changes"
        submittingLabel="Saving…"
        cancelTo={`/vendors/${id}`}
      />
    </section>
  )
}

// The stored vendor as form values: every field as text. A missing value
// (GST number null) becomes '', since an input cannot show null.
function formValues(vendor) {
  const values = {}
  for (const field of VENDOR_TEXT_FIELDS) {
    const value = vendor[field]
    values[field] = value === null || value === undefined ? '' : String(value)
  }
  return values
}
