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
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  // Date quietly rolls an impossible date forward ("2026-02-30" would show
  // as 2 Mar), which would hide bad data behind a believable date. Show
  // the text as it came instead, as promised above.
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return value
  // MySQL's DATETIME starts at year 1000, so an earlier year is bad data.
  // Date would also misread it: new Date(50, ...) means 1950, not year 50.
  if (year < 1000) return value
  const date = new Date(year, month - 1, day)
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

/**
 * "2026-12-24T10:15:30" -> "24 Dec 2026, 10:15".
 *
 * For the audit log, where the time of a change matters, not only its
 * day. Like formatDate, the hours and minutes are read straight from the
 * text (no time-zone guessing), in the 24-hour form the server sends.
 * Seconds are left out to keep the column short. Anything unexpected,
 * including a bad date or time, is shown as it came.
 */
export function formatDateTime(value) {
  const date = formatDate(value)
  const time = /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})/.exec(value || '')
  // formatDate gave the text back unchanged: the date part is bad.
  if (!time || date === value) return date
  const hours = Number(time[1])
  const minutes = Number(time[2])
  if (hours > 23 || minutes > 59) return value
  return `${date}, ${time[1]}:${time[2]}`
}

// Days in a month (month 1-12). February has 29 in a leap year: every 4th
// year, except whole centuries, except every 400th (2000 was, 2100 is not).
function daysInMonth(year, month) {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
    return leap ? 29 : 28
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

// "1 vendor", "37 vendors".
export function countVendors(total) {
  return `${total} ${total === 1 ? 'vendor' : 'vendors'}`
}
