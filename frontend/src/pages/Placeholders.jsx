import { Link, useLocation, useParams } from 'react-router-dom'

// A component is a function that returns what to show on screen (JSX,
// the HTML-like syntax). React calls it and puts the result on the page.
// These stand in for pages built in later tasks, so links already work.

export function VendorDetailPlaceholder() {
  // useParams reads the ":id" part of the route "/vendors/:id" from the URL.
  const { id } = useParams()
  // The create page navigates here with state {created: true}; useLocation
  // reads it back. It is not in the URL, so a shared link never shows it.
  const location = useLocation()
  return (
    <section className="placeholder">
      {location.state?.created && (
        <p className="success-message" role="status">
          Vendor created.
        </p>
      )}
      <h1>Vendor {id}</h1>
      <p>Coming in T6c.</p>
      <Link to="/vendors">Back to vendors</Link>
    </section>
  )
}

export function NotFoundPage() {
  return (
    <section className="placeholder">
      <h1>Page not found</h1>
      <p>There is nothing at this address.</p>
      <Link to="/vendors">Go to the vendor list</Link>
    </section>
  )
}
