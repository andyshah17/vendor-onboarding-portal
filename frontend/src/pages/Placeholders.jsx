import { Link, useParams } from 'react-router-dom'

// A component is a function that returns what to show on screen (JSX,
// the HTML-like syntax). React calls it and puts the result on the page.
// These stand in for pages built in later tasks, so links already work.

export function NewVendorPlaceholder() {
  return (
    <section className="placeholder">
      <h1>Add vendor</h1>
      <p>Coming in T6b.</p>
      <Link to="/vendors">Back to vendors</Link>
    </section>
  )
}

export function VendorDetailPlaceholder() {
  // useParams reads the ":id" part of the route "/vendors/:id" from the URL.
  const { id } = useParams()
  return (
    <section className="placeholder">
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
