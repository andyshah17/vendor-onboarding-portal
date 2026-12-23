import { Link } from 'react-router-dom'

// A component is a function that returns what to show on screen (JSX,
// the HTML-like syntax). React calls it and puts the result on the page.

// Shown for any address that matches no route (see App.jsx).
export function NotFoundPage() {
  return (
    <section className="placeholder">
      <h1>Page not found</h1>
      <p>There is nothing at this address.</p>
      <Link to="/vendors">Go to the vendor list</Link>
    </section>
  )
}
