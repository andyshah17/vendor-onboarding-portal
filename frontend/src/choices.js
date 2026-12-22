// The fixed choices for category and status, in their official spelling.
// Same lists as CATEGORIES and STATUSES in backend/app/validation.py; if
// those change, change these too (the backend stays the final check).
export const CATEGORIES = ['IT', 'Logistics', 'Manufacturing', 'Services']
export const STATUSES = ['Active', 'Inactive']

/**
 * The official spelling of `value` from `choices`, ignoring case, or ''.
 * The backend accepts "it" for "IT" (validation.py matches ignoring case),
 * so a hand-typed URL like ?category=it should still select "IT" in the
 * dropdown instead of showing "All" while the list is filtered.
 */
export function pickChoice(value, choices) {
  const wanted = (value || '').trim().toLowerCase()
  return choices.find((choice) => choice.toLowerCase() === wanted) || ''
}
