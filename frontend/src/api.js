// All calls to the backend go through this file, so the pages never build
// URLs or read error bodies themselves.
//
// Error shapes come from backend/app/main.py:
//   422 -> {"errors": {field: message}}   (bad input; show next to the field)
//   404 -> {"error": message}
//   401 -> {"error": message}             (not signed in, or the session ended)
// Anything else (500, server down, no network) becomes one friendly message:
// the admin cannot fix those from the page, so field details would not help.

// Where the backend runs. Vite puts variables starting with VITE_ from a
// frontend/.env file on import.meta.env; without one we use the backend's
// default address. The trailing "/" is dropped so paths join cleanly.
export const API_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:8000').replace(/\/+$/, '')

export const NETWORK_ERROR = 'Could not reach the server. Is the backend running?'

// A 200 whose body is not what the page expects (not JSON at all, e.g. a
// proxy's HTML page, or JSON of the wrong shape). Checked here, once, so
// the pages can trust what they get and never crash on it.
export const BAD_ANSWER_ERROR = 'The server sent an answer the page could not read. Please try again.'

// The message of a 422: with field messages, and with none usable.
export const FIELD_ERRORS_MESSAGE = 'Please check the highlighted values.'
export const REJECTED_ERROR = 'The server rejected the request. Please try again.'

/**
 * Error thrown by every API call.
 *   status      - HTTP status, or 0 when the server could not be reached
 *   fieldErrors - {field: message} from a 422, otherwise {}
 */
export class ApiError extends Error {
  constructor(message, { status = 0, fieldErrors = {} } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

/**
 * Build the GET /vendors URL. Empty values are left out, so "no filter"
 * never reaches the backend as "category=" (cleaner URLs in the network tab).
 * page is passed through as text on purpose: the backend decides whether
 * "abc" or "0" is valid and answers with its own message.
 */
export function buildListUrl({ page, search, category, status } = {}) {
  return urlWithQuery('/vendors', { page, search: search?.trim(), category, status })
}

/**
 * The address of GET /vendors/export: every vendor matching the search
 * and filters, as a CSV file. The list page puts it straight in a link
 * (no fetch here): the server's Content-Disposition "attachment" header
 * makes the browser save the file itself.
 * Same filters as buildListUrl, but no page: the export is never paged.
 */
export function exportUrl({ search, category, status } = {}) {
  return urlWithQuery('/vendors/export', { search: search?.trim(), category, status })
}

// API_BASE + path + "?name=value&..." for the values that are not empty
// (undefined, null or ''). Shared by the list and the export, so both
// send the filters the same way. URLSearchParams encodes "&", spaces and
// the like.
function urlWithQuery(path, values) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && String(value) !== '') {
      params.set(key, String(value))
    }
  }
  const query = params.toString()
  return `${API_BASE}${path}${query ? `?${query}` : ''}`
}

/**
 * One page of vendors.
 * Resolves to {items, page, page_size, total, total_pages}.
 * Throws ApiError (see above) on any failure, including a body of the
 * wrong shape.
 */
export async function listVendors(params = {}) {
  const body = await getJson(buildListUrl(params))
  if (!isListBody(body)) throw new ApiError(BAD_ANSWER_ERROR, { status: 200 })
  return body
}

// The list page reads items.length, reads fields of every item, and does
// arithmetic with page and total_pages, so those must have the right type.
// items must be there, and every item must be an object (a null row would
// crash the table on vendor.id).
// A number field that is missing is allowed (the page then leaves out
// the count or the pagination); one that is there must be a whole number
// of 0 or more: "3" as text, 1.5 or -1 is refused, since a page or a
// count can never be one of those.
function isListBody(body) {
  if (body === null || typeof body !== 'object' || !Array.isArray(body.items)) return false
  if (!body.items.every((item) => item !== null && typeof item === 'object' && !Array.isArray(item))) return false
  return ['page', 'total', 'total_pages'].every((key) => body[key] === undefined || isCount(body[key]))
}

// A whole number, 0 or more (Number.isInteger is false for text and NaN).
function isCount(value) {
  return Number.isInteger(value) && value >= 0
}

/**
 * One page of the audit log: GET /audit-log?page=.
 * Resolves to {items, page, page_size, total, total_pages}, the same shape
 * as listVendors, with 20 entries per page, newest first. Each item:
 *   {id, vendor_id, vendor_name, action, changed_by, changed_at, changes}
 * page is passed through as text, like the vendor list: the backend
 * answers "abc" or "0" with its own 422 message.
 * Throws ApiError (see above) on any failure, including a body of the
 * wrong shape.
 */
export async function listAuditLog(page) {
  const body = await getJson(urlWithQuery('/audit-log', { page }))
  if (!isListBody(body) || !body.items.every(isAuditItem)) throw new ApiError(BAD_ANSWER_ERROR, { status: 200 })
  return body
}

// The three actions the audit_log table can hold (its ENUM in schema.sql).
const AUDIT_ACTIONS = ['CREATE', 'UPDATE', 'DELETE']

// Everything the audit log page reads from an item, checked so a bad
// answer shows a message instead of crashing the page: ids build the
// vendor link and the row key, the action picks the word shown, and the
// texts are put on screen (React cannot show an object as text).
function isAuditItem(item) {
  return (
    Number.isSafeInteger(item.id) &&
    item.id >= 1 &&
    Number.isSafeInteger(item.vendor_id) &&
    item.vendor_id >= 1 &&
    typeof item.vendor_name === 'string' &&
    AUDIT_ACTIONS.includes(item.action) &&
    typeof item.changed_by === 'string' &&
    typeof item.changed_at === 'string' &&
    (item.changes === null || isAuditChanges(item.changes))
  )
}

// What an edit changed, as backend/app/audit.py writes it:
//   {"fields": {column: {"old": ..., "new": ...}},
//    "documents": {doc_type: "added" | "replaced" | "removed"}}
// Either key may be missing. Each old/new is text or null (an empty
// GST number); each document change is text.
function isAuditChanges(changes) {
  if (!isPlainObject(changes)) return false
  const { fields, documents } = changes
  if (fields !== undefined) {
    if (!isPlainObject(fields)) return false
    const fieldsOk = Object.values(fields).every(
      (change) => isPlainObject(change) && isTextOrNull(change.old) && isTextOrNull(change.new),
    )
    if (!fieldsOk) return false
  }
  if (documents !== undefined) {
    if (!isPlainObject(documents)) return false
    if (!Object.values(documents).every((what) => typeof what === 'string')) return false
  }
  return true
}

// An object like {a: 1}: not null, not a list.
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isTextOrNull(value) {
  return value === null || typeof value === 'string'
}

// The text fields and file fields of the vendor form, as the backend's
// vendor_form() in main.py names them.
export const VENDOR_TEXT_FIELDS = [
  'name', 'email', 'phone', 'pan_number', 'gst_number',
  'category', 'address', 'city', 'pincode', 'status',
]
export const VENDOR_FILE_FIELDS = ['pan_card', 'gst_certificate', 'cancelled_cheque']

/**
 * Create a vendor: POST /vendors as a multipart form.
 *   data  - {name, email, ...} as typed; every text field is sent ('' if
 *           missing), the server sanitizes and validates them again
 *   files - {pan_card, gst_certificate, cancelled_cheque}: a File or null.
 *           Only the chosen ones are sent; leaving one out means "none".
 * Resolves to the saved vendor (201). Throws ApiError: a 422 carries
 * {field: message} for text fields, file fields and duplicates alike.
 */
export async function createVendor(data, files = {}) {
  const body = await requestJson(`${API_BASE}/vendors`, { method: 'POST', body: buildVendorForm(data, files) })
  if (!isVendorBody(body)) throw new ApiError(BAD_ANSWER_ERROR, { status: 201 })
  return body
}

/**
 * Edit a vendor: PUT /vendors/{id}, the same form as createVendor.
 *   id    - the text from the address; not all digits -> 404, no request
 *   data  - every text field (a full update: the backend has no partial one)
 *   files - only the documents to add or replace; one left out keeps
 *           what is on file
 * Resolves to the vendor as saved (200), in the same shape as getVendor.
 * Throws ApiError: 422 with {field: message}, or 404 when the vendor was
 * deleted meanwhile.
 */
export async function updateVendor(id, data, files = {}) {
  checkVendorId(id)
  const body = await requestJson(`${API_BASE}/vendors/${id}`, { method: 'PUT', body: buildVendorForm(data, files) })
  if (!isVendorDetailBody(body)) throw new ApiError(BAD_ANSWER_ERROR, { status: 200 })
  return body
}

// The vendor form as the backend's vendor_form() in main.py reads it.
// Create and edit send the same form, so it is built in one place: a
// field added later cannot be sent by one and forgotten by the other.
//
// FormData is the browser's "form with files" envelope (multipart/form-
// data), the only way to send files in one request with the text. We do
// NOT set Content-Type ourselves: the browser adds it with the
// "boundary" marker that separates the parts, and a hand-written one
// would be missing it.
function buildVendorForm(data, files) {
  const form = new FormData()
  for (const field of VENDOR_TEXT_FIELDS) {
    const value = data[field]
    form.append(field, value === null || value === undefined ? '' : String(value))
  }
  for (const field of VENDOR_FILE_FIELDS) {
    if (files[field]) form.append(field, files[field])
  }
  return form
}

// After a create, the page goes to /vendors/{id}, so the id must be a
// real one: a whole number of 1 or more ("12" as text, 0 or 1.5 refused).
// "Safe" integer: small enough for JavaScript to hold exactly (up to
// 2^53 - 1); 1e300 counts as whole but would not print as the real id.
function isVendorBody(body) {
  return (
    body !== null && typeof body === 'object' && !Array.isArray(body) && Number.isSafeInteger(body.id) && body.id >= 1
  )
}

/**
 * One vendor: GET /vendors/{id}.
 * Resolves to the vendor's fields plus id, created_at, updated_at and
 * documents: [{id, doc_type, uploaded_at}].
 * `id` is the text from the address. A missing or deleted vendor, or an
 * id that is not all digits, throws ApiError with status 404.
 */
export async function getVendor(id) {
  // Only an id made of the digits 0-9 is sent. Anything else could not be
  // a vendor anyway (the server answers 404 for it), and some of it is
  // dangerous: React Router decodes /vendors/%2e%2e to the id "..", and
  // fetch would then ask for /vendors/.. which is the server's root URL.
  // So we answer "not found" here, without a request. Which digit ids
  // exist ("0", "007", a huge one) is still for the server to decide.
  checkVendorId(id)
  const body = await getJson(`${API_BASE}/vendors/${id}`)
  if (!isVendorDetailBody(body)) throw new ApiError(BAD_ANSWER_ERROR, { status: 200 })
  return body
}

/**
 * Delete a vendor: DELETE /vendors/{id}.
 * A soft delete on the server: the vendor leaves the list, its documents
 * are kept. Resolves with nothing.
 * Throws ApiError: 404 when the vendor is missing or already deleted
 * (also for an id that is not all digits, with no request), otherwise
 * the usual network or "server had a problem" message.
 */
export async function deleteVendor(id) {
  checkVendorId(id)
  // The server answers 204 "No Content": no body on purpose, so none is
  // read (reading it as JSON would fail). sendRequest, not requestJson.
  await sendRequest(`${API_BASE}/vendors/${id}`, { method: 'DELETE' })
}

// Used by every call with a vendor id in the URL (see getVendor for why).
function checkVendorId(id) {
  if (!/^[0-9]+$/.test(id)) throw new ApiError('Vendor not found.', { status: 404 })
}

// The detail page builds document links from each document's id and picks
// the row by doc_type, so those two must be usable. Other fields are only
// shown as text, where a missing one shows as blank instead of crashing.
function isVendorDetailBody(body) {
  return isVendorBody(body) && Array.isArray(body.documents) && body.documents.every(isDocument)
}

function isDocument(doc) {
  return (
    doc !== null &&
    typeof doc === 'object' &&
    !Array.isArray(doc) &&
    Number.isSafeInteger(doc.id) &&
    doc.id >= 1 &&
    typeof doc.doc_type === 'string'
  )
}

/**
 * The address of one stored document: GET /documents/{docId}.
 * The page puts it straight in a link (no fetch here): the browser opens
 * or saves the file itself. The server's Content-Disposition header says
 * which: "inline" (show it in the tab) by default, "attachment" (save it)
 * with ?download=1.
 */
export function documentUrl(docId, { download = false } = {}) {
  const url = `${API_BASE}/documents/${encodeURIComponent(docId)}`
  return download ? `${url}?download=1` : url
}

// Shared by every GET.
function getJson(url) {
  return requestJson(url)
}

// ---------- Signing in ----------

// The message of a 401 whose body has none.
export const SIGN_IN_ERROR = 'Please sign in.'

/**
 * Sign in: POST /login with {"username", "password"} as JSON.
 * On success the server sets the session cookie (scripts cannot read it,
 * the browser keeps it) and this resolves to the username.
 * Throws ApiError: 401 "Wrong username or password.", 422 with
 * {username, password} messages for empty fields, or the usual network
 * and "server had a problem" messages.
 */
export async function login(username, password) {
  const body = await requestJson(
    `${API_BASE}/login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    },
    // A 401 here means a wrong password, not an ended session.
    { reportSignedOut: false },
  )
  if (!isUserBody(body)) throw new ApiError(BAD_ANSWER_ERROR, { status: 200 })
  return body.username
}

/**
 * Sign out: POST /logout. The server ends the session and clears the
 * cookie. It answers 204 with no body, so none is read. Resolves with
 * nothing; throws ApiError like the other calls.
 */
export async function logout() {
  await sendRequest(`${API_BASE}/logout`, { method: 'POST' }, { reportSignedOut: false })
}

/**
 * Who is signed in: GET /me.
 * Resolves to the username, or null when nobody is (the server's 401).
 * Any other failure (server down, a 500, a bad answer) throws ApiError,
 * because then we do not know the answer.
 */
export async function getMe() {
  let body
  try {
    // A 401 is the normal "not signed in" answer here, so it does not
    // count as a session that ended.
    body = await requestJson(`${API_BASE}/me`, {}, { reportSignedOut: false })
  } catch (error) {
    if (error.status === 401) return null
    throw error
  }
  if (!isUserBody(body)) throw new ApiError(BAD_ANSWER_ERROR, { status: 200 })
  return body.username
}

// {"username": "Angad"}: the header shows the name, so it must be text.
function isUserBody(body) {
  return isPlainObject(body) && typeof body.username === 'string' && body.username.trim() !== ''
}

// Who wants to hear "the session ended". App.jsx adds one listener.
//
// Why a small list of callbacks here, not a browser event on `window`:
// it keeps the whole mechanism in this file, in plain function calls
// that are easy to follow and to test, and no event name has to be spelt
// the same in two places. The alternative, window.dispatchEvent with a
// CustomEvent, works too but sends the signal through the browser.
const signedOutListeners = new Set()

/**
 * Call `callback` whenever a request answers 401, which means the
 * session ended (it expired, or someone signed out in another tab).
 * Not called for /login, /me or /logout, where a 401 is expected.
 * Returns a function that removes the callback again (React effects
 * call it when they clean up).
 */
export function onSignedOut(callback) {
  signedOutListeners.add(callback)
  return () => {
    signedOutListeners.delete(callback)
  }
}

function reportSessionEnded() {
  for (const callback of signedOutListeners) callback()
}

// `value` when it is text with something in it, otherwise `fallback`.
function textOr(value, fallback) {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback
}

// For every call that expects a body: send, then read the JSON. A 2xx
// answer with no readable JSON (an empty body, a 204, an HTML page) is
// a bad answer, since the page needs that body.
async function requestJson(url, options = {}, sendOptions = {}) {
  const response = await sendRequest(url, options, sendOptions)
  try {
    return await response.json()
  } catch {
    throw new ApiError(BAD_ANSWER_ERROR, { status: response.status })
  }
}

// Shared by every call: fetch, then turn failures into ApiError.
// Returns the response of a 2xx answer without reading its body, so a
// call with no body to read (deleteVendor) can use it as is.
// `options` is passed to fetch (method, body, extra headers); Accept is
// always set.
// `reportSignedOut`: whether a 401 tells the app "your session ended"
// (see onSignedOut). True for every call except /login, /me and /logout,
// where a 401 is an expected answer, not a session that ran out.
async function sendRequest(url, options = {}, { reportSignedOut = true } = {}) {
  let response
  try {
    response = await fetch(url, {
      ...options,
      headers: { Accept: 'application/json', ...options.headers },
      // The sign-in cookie lives on the API's address (port 8000), not the
      // page's (5173). fetch only sends cookies to another address when
      // asked to, so every call asks: without it every call would be 401.
      credentials: 'include',
    })
  } catch {
    // fetch only rejects when no answer came back at all: server down,
    // no network, or a CORS refusal. The browser hides which one it was.
    throw new ApiError(NETWORK_ERROR)
  }

  if (response.ok) return response

  if (response.status === 422) {
    const body = await readJson(response)
    const fieldErrors = textErrors(body)
    // "Highlighted" only makes sense when there is a field to highlight. A
    // 422 with no usable message (empty map, a malformed or non-JSON body)
    // gets a plain message the admin can act on instead.
    const message = Object.keys(fieldErrors).length > 0 ? FIELD_ERRORS_MESSAGE : REJECTED_ERROR
    throw new ApiError(message, { status: 422, fieldErrors })
  }

  if (response.status === 404) {
    const body = await readJson(response)
    throw new ApiError(body?.error || 'Not found.', { status: 404 })
  }

  if (response.status === 401) {
    const body = await readJson(response)
    // Tell the app first (it moves to the sign-in page), then let the page
    // that made the call get its error as usual.
    if (reportSignedOut) reportSessionEnded()
    throw new ApiError(textOr(body?.error, SIGN_IN_ERROR), { status: 401 })
  }

  // 500 and friends: the server answered, so "is it running?" would mislead.
  throw new ApiError(`The server had a problem (error ${response.status}). Please try again.`, {
    status: response.status,
  })
}

// The {field: message} map from a 422 body. Only text messages are kept:
// the form shows each one next to its field, and a list or an object
// there would show up as "[object Object]", and an empty one as a bare
// "Email:" in the summary. Anything else counts as {}.
function textErrors(body) {
  const errors = body?.errors
  if (errors === null || typeof errors !== 'object' || Array.isArray(errors)) return {}
  return Object.fromEntries(
    Object.entries(errors).filter(([, message]) => typeof message === 'string' && message.trim() !== ''),
  )
}

// A body that is not JSON (e.g. a proxy's HTML error page) counts as empty.
async function readJson(response) {
  try {
    return await response.json()
  } catch {
    return null
  }
}
