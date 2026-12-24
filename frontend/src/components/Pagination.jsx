/**
 * "Prev  Page 2 of 5  Next" under a table. Used by the vendor list and
 * the audit log, so both page the same way.
 *   page, totalPages - whole numbers from the server's list answer
 *   onPageChange     - called with the page to go to
 * Shows nothing when either number is missing or there are no pages:
 * api.js lets a missing number through (only a wrong type is refused).
 */
export default function Pagination({ page, totalPages, onPageChange }) {
  if (typeof page !== 'number' || typeof totalPages !== 'number' || totalPages <= 0) return null
  return (
    <nav className="pagination" aria-label="Pagination">
      <button type="button" className="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
        Prev
      </button>
      <span>
        Page {page} of {totalPages}
      </span>
      <button type="button" className="button" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>
        Next
      </button>
    </nav>
  )
}
