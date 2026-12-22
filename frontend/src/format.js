/**
 * "2026-12-22T10:30:15" -> "22 Dec 2026".
 *
 * The backend sends created_at without a time zone. We only show the date,
 * so we read the year/month/day straight from the text instead of letting
 * Date guess a time zone (which could move a late-night vendor to the
 * next or previous day). Anything unexpected is shown as it came.
 */
export function formatDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '')
  if (!match) return value || ''
  const [, year, month, day] = match
  const date = new Date(Number(year), Number(month) - 1, Number(day))
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

// "1 vendor", "37 vendors".
export function countVendors(total) {
  return `${total} ${total === 1 ? 'vendor' : 'vendors'}`
}
