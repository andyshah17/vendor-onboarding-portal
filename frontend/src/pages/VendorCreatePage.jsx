import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createVendor } from '../api'
import VendorForm from '../components/VendorForm'

/**
 * "Add vendor" at /vendors/new.
 *
 * The form (VendorForm) keeps the typed values; this page keeps what the
 * request is doing and decides what happens after Save.
 */
export default function VendorCreatePage() {
  // useNavigate gives a function that changes the page from code (a Link
  // only works when clicked). Its second argument can carry `state`: data
  // handed to the next page without putting it in the URL. We use it to
  // say "you got here because a vendor was just created".
  const navigate = useNavigate()

  const [submitting, setSubmitting] = useState(false)
  // A new object for every 422, so the form notices each answer.
  const [serverErrors, setServerErrors] = useState(null)
  // Problems the admin cannot fix in a field: server down, a 500, an
  // answer the page cannot read. Shown at the top of the page.
  const [pageError, setPageError] = useState('')

  // A ref changes at once, a state change only on the next render. A
  // fast double click can fire twice before React redraws the disabled
  // button, so this ref is the real "one request at a time" lock.
  const inFlight = useRef(false)

  // False once the page is gone (e.g. Cancel while saving), so a late
  // answer does not move the admin away from where they went.
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // The page-level message is at the top, the Save button at the bottom:
  // move focus to the message so it is seen (and read out) at once.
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
      const vendor = await createVendor(values, files)
      if (mounted.current) navigate(`/vendors/${vendor.id}`, { state: { created: true } })
    } catch (error) {
      if (!mounted.current) return
      if (error.status === 422 && Object.keys(error.fieldErrors ?? {}).length > 0) {
        setServerErrors(error.fieldErrors)
      } else {
        // The form is not touched, so every typed value and chosen file
        // is still there for another try.
        setPageError(error.message || 'Something went wrong. Please try again.')
      }
    } finally {
      inFlight.current = false
      if (mounted.current) setSubmitting(false)
    }
  }

  return (
    <section className="form-page">
      <div className="page-heading">
        <h1>Add vendor</h1>
      </div>
      {pageError && (
        <div className="error-box" role="alert" tabIndex={-1} ref={pageErrorRef}>
          <p>{pageError}</p>
        </div>
      )}
      {/* No initialValues: a new vendor starts empty (Status: Active). */}
      <VendorForm
        onSubmit={handleSubmit}
        submitting={submitting}
        serverErrors={serverErrors}
        submitLabel="Save"
        submittingLabel="Saving…"
        cancelTo="/vendors"
      />
    </section>
  )
}
