// Copy of backend/app/validation.py — keep in sync; the server is the final check.
//
// Why a copy: the form can tell the admin about a mistake the moment they
// leave a field, without a round trip to the server. The server runs the
// same rules again on every save, so a mistake in this file can only make
// the form too strict or too lax for a moment; it can never let bad data
// into the database.
//
// The same two steps as the Python file, always in this order:
//   1. SANITIZE - strip HTML tags, trim, uppercase PAN/GST, normalise phone.
//   2. VALIDATE - check the cleaned value against the rules.
// The messages are copied word for word, so the admin sees the same text
// whether the browser or the server found the problem.
//
// The file checks at the bottom copy backend/app/files.py and the
// "which documents are needed" rules from backend/app/vendors.py.

import { CATEGORIES, STATUSES } from './choices'

export const DEFAULT_STATUS = 'Active'

export const NAME_MIN = 3
export const NAME_MAX = 100
export const EMAIL_MAX = 254
export const ADDRESS_MAX = 255
export const CITY_MAX = 100

// ---------------------------------------------------------------------------
// Regular expressions
//
// Three JavaScript traps these patterns avoid:
//   * \d would be fine in JavaScript (it only means 0-9 here), but we write
//     [0-9] like the Python file, so the two read the same.
//   * Every pattern has ^ and $ and NO "m" flag. Without "m", $ only matches
//     at the very end of the text (Python's .fullmatch() does the same), so
//     "ABCDE1234F\nX" cannot sneak through.
//   * Python's "whitespace" (str.strip(), \s) is a slightly different set of
//     characters from JavaScript's .trim() and \s. WS below lists Python's
//     set by hand, so both sides trim exactly the same characters.
// ---------------------------------------------------------------------------

// Python's whitespace: tab, newline, \v, \f, \r, \x1c-\x1f, space, \x85,
// no-break space and the Unicode spaces. (JavaScript adds \ufeff, Python
// does not; JavaScript leaves out \x1c-\x1f and \x85, Python does not.)
const WS = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000'
const TRIM_RE = new RegExp(`^[${WS}]+|[${WS}]+$`, 'g')
const WHITESPACE_RE = new RegExp(`[${WS}]+`, 'g')

const PHONE_RE = /^[6-9][0-9]{9}$/
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/
const GST_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const PINCODE_RE = /^[1-9][0-9]{5}$/
const EMAIL_RE =
  /^[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/

// HTML: <script>...</script> and <style>...</style> blocks go with their
// contents; any other tag goes, the text around it stays.
// Same pattern as _SCRIPT_STYLE_RE in backend/app/validation.py.
// [\s\S] means "any character, newlines too" (Python's DOTALL flag).
// JavaScript and Python treat a few rare Unicode characters differently here:
// the Turkish İ/ı, the long s ſ, non-English letters or digits right after
// the tag name, and rare spaces (\x1c-\x1f, \x85, \ufeff) before the
// closing ">". Accepted on 2026-12-23: only crafted input hits it, and the
// server is the final check, so its error then shows next to the field.
const SCRIPT_STYLE_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi

const TAG_RE = /<[^<>]*>/g

// ---------------------------------------------------------------------------
// Sanitizing helpers
// ---------------------------------------------------------------------------

/** Remove HTML tags. Loops because "<scr<b>ipt>" becomes "<script>" after one pass. */
export function stripHtml(text) {
  let previous = null
  while (previous !== text) {
    previous = text
    text = text.replace(SCRIPT_STYLE_RE, '').replace(TAG_RE, '')
  }
  return text
}

/** Strip HTML, then trim (in that order, so " <b> Acme </b> " gives "Acme"). */
export function cleanText(value) {
  return stripHtml(value).replace(TRIM_RE, '')
}

/** '+91 98765 43210' -> '9876543210'. Dashes and a leading 0 are left for the check to reject. */
export function normalizePhone(value) {
  value = value.replace(WHITESPACE_RE, '')
  return value.startsWith('+91') ? value.slice(3) : value
}

// Python's len() counts characters; JavaScript's .length counts UTF-16
// units, so an emoji is 2. Spreading the string splits it by character.
function charCount(text) {
  return [...text].length
}

// Python compares with casefold(); JavaScript has no casefold. The choices
// are plain ASCII, so only characters Python folds INTO ASCII letters
// matter. Besides A-Z there are exactly these (listed by running casefold
// over every Unicode character): ß and ẞ -> ss, the long ſ -> s, the
// Kelvin sign K -> k (toLowerCase already does that one), and the
// ligatures ﬀ ﬁ ﬂ ﬃ ﬄ ﬅ ﬆ. A looser trick like toUpperCase() would also
// turn the Turkish dotless "ı" into "I", which Python does not.
const FOLD_TO_ASCII = { ß: 'ss', ſ: 's', ﬀ: 'ff', ﬁ: 'fi', ﬂ: 'fl', ﬃ: 'ffi', ﬄ: 'ffl', ﬅ: 'st', ﬆ: 'st' }
function fold(text) {
  return text.toLowerCase().replace(/[ßſﬀ-ﬆ]/g, (ch) => FOLD_TO_ASCII[ch])
}

/** The official spelling of `value` from `choices`, ignoring case, or null. */
function pickChoice(value, choices) {
  return choices.find((choice) => fold(choice) === fold(value)) ?? null
}

function checkEmail(email) {
  if (!EMAIL_RE.test(email)) return false
  const local = email.split('@')[0]
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false
  return local.length <= 64
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/**
 * Sanitize and validate one vendor, like validate_vendor() in Python.
 * Returns {clean, errors}: clean has the sanitized value of every field
 * that passed; errors has {field: message} for every field that failed.
 * Unknown keys are ignored.
 */
export function validateVendor(data) {
  const clean = {}
  const errors = {}

  // '' for missing/null/undefined, null (plus an error) for non-text.
  function text(field) {
    const raw = data[field]
    if (raw === null || raw === undefined) return ''
    if (typeof raw !== 'string') {
      errors[field] = 'Must be text.'
      return null
    }
    return cleanText(raw)
  }

  const name = text('name')
  if (name !== null) {
    if (name === '') errors.name = 'Vendor name is required.'
    else if (charCount(name) < NAME_MIN) errors.name = `Vendor name must be at least ${NAME_MIN} characters.`
    else if (charCount(name) > NAME_MAX) errors.name = `Vendor name must be at most ${NAME_MAX} characters.`
    else clean.name = name
  }

  const email = text('email')
  if (email !== null) {
    if (email === '') errors.email = 'Email is required.'
    else if (charCount(email) > EMAIL_MAX || !checkEmail(email)) errors.email = 'Enter a valid email address.'
    else clean.email = email
  }

  let phone = text('phone')
  if (phone !== null) {
    phone = normalizePhone(phone)
    if (phone === '') errors.phone = 'Phone number is required.'
    else if (!PHONE_RE.test(phone)) {
      errors.phone = 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.'
    } else clean.phone = phone
  }

  let pan = text('pan_number')
  if (pan !== null) {
    pan = pan.toUpperCase()
    if (pan === '') errors.pan_number = 'PAN number is required.'
    else if (!PAN_RE.test(pan)) {
      errors.pan_number = 'PAN must look like ABCDE1234F (5 letters, 4 digits, 1 letter).'
    } else clean.pan_number = pan
  }

  let gst = text('gst_number')
  if (gst !== null) {
    gst = gst.toUpperCase()
    // Blank means "no GST number": null, like NULL in the database.
    if (gst === '') clean.gst_number = null
    else if (!GST_RE.test(gst)) errors.gst_number = 'Enter a valid 15-character GSTIN, e.g. 27ABCDE1234F1Z5.'
    else clean.gst_number = gst
  }

  const category = text('category')
  if (category !== null) {
    if (category === '') errors.category = 'Category is required.'
    else {
      const picked = pickChoice(category, CATEGORIES)
      if (picked === null) errors.category = `Category must be one of: ${CATEGORIES.join(', ')}.`
      else clean.category = picked
    }
  }

  for (const [field, label, max] of [
    ['address', 'Address', ADDRESS_MAX],
    ['city', 'City', CITY_MAX],
  ]) {
    const value = text(field)
    if (value === null) continue
    if (value === '') errors[field] = `${label} is required.`
    else if (charCount(value) > max) errors[field] = `${label} must be at most ${max} characters.`
    else clean[field] = value
  }

  const pincode = text('pincode')
  if (pincode !== null) {
    if (pincode === '') errors.pincode = 'Pincode is required.'
    else if (!PINCODE_RE.test(pincode)) errors.pincode = 'Pincode must be 6 digits and cannot start with 0.'
    else clean.pincode = pincode
  }

  const status = text('status')
  if (status !== null) {
    if (status === '') clean.status = DEFAULT_STATUS
    else {
      const picked = pickChoice(status, STATUSES)
      if (picked === null) errors.status = 'Status must be Active or Inactive.'
      else clean.status = picked
    }
  }

  return { clean, errors }
}

/**
 * "Did the admin type a GST number?", the way the backend asks it
 * (check_files in vendors.py): a valid number, or an invalid one that is
 * still there to fix. Either way the certificate is needed.
 */
export function gstEntered({ clean, errors }) {
  return (clean.gst_number !== null && clean.gst_number !== undefined) || 'gst_number' in errors
}

// ---------------------------------------------------------------------------
// Files (copy of backend/app/files.py check_file and vendors.py check_files)
// ---------------------------------------------------------------------------

export const MAX_FILE_SIZE = 2 * 1024 * 1024 // 2 MB in bytes; exactly 2 MB is allowed.
export const FILE_FIELDS = ['pan_card', 'gst_certificate', 'cancelled_cheque']

const ALLOWED_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png']
const ALLOWED_TYPES = ['application/pdf', 'image/jpeg', 'image/png']

export const FILE_MESSAGES = {
  empty: 'The file is empty.',
  tooLarge: 'The file is too large. The maximum size is 2 MB.',
  wrongType: 'Only PDF, JPG or PNG files are allowed.',
  panRequired: 'PAN card copy is required.',
  gstCertRequired: 'GST certificate is required when a GST number is entered.',
  gstCertWithoutNumber:
    'A GST certificate was uploaded but no GST number was entered. ' +
    'Enter the GST number or remove the certificate.',
}

/**
 * One file's own problem (empty, too big, wrong type), or null.
 *
 * The type check here is only a HINT: it looks at the file name and at
 * the type the browser guessed, both of which can lie. The server looks
 * at the file's first bytes, which is the real check. A file passes the
 * hint if EITHER its extension OR the browser's type says PDF/JPG/PNG, so
 * the hint never rejects a file the server would take just because it has
 * an odd name (e.g. a PNG saved as "scan" with no extension).
 */
export function checkFile(file) {
  if (file.size === 0) return FILE_MESSAGES.empty
  if (file.size > MAX_FILE_SIZE) return FILE_MESSAGES.tooLarge
  const dot = file.name.lastIndexOf('.')
  const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : ''
  if (!ALLOWED_EXTENSIONS.includes(ext) && !ALLOWED_TYPES.includes(file.type)) {
    return FILE_MESSAGES.wrongType
  }
  return null
}

// Each chosen file on its own (empty, too big, wrong type), as
// _check_uploads in vendors.py. Shared by create and edit, so both give
// the same messages. Returns {field: message}.
function checkChosenFiles(files) {
  const errors = {}
  for (const field of FILE_FIELDS) {
    const file = files[field]
    if (!file) continue
    const problem = checkFile(file)
    if (problem) errors[field] = problem
  }
  return errors
}

/**
 * Check the chosen files and the rules that tie them to the fields.
 *   files      - {pan_card, gst_certificate, cancelled_cheque}: a File, or
 *                null/undefined when none was chosen
 *   gstEntered - true if a GST number was typed (see gstEntered above)
 * Returns {field: message} for every problem; {} when all is fine.
 */
export function validateFiles(files, gstNumberEntered) {
  const errors = checkChosenFiles(files)

  if (!files.pan_card) errors.pan_card = FILE_MESSAGES.panRequired

  const hasCert = Boolean(files.gst_certificate)
  if (gstNumberEntered && !hasCert) errors.gst_certificate = FILE_MESSAGES.gstCertRequired
  else if (hasCert && !gstNumberEntered && !errors.gst_certificate) {
    // Same decision as the backend: no certificate without a number.
    errors.gst_certificate = FILE_MESSAGES.gstCertWithoutNumber
  }
  return errors
}

// ---------------------------------------------------------------------------
// Files on an edit (copy of check_edit_files in backend/app/vendors.py)
//
// Why edit differs from create: on create nothing is on file yet, so the
// PAN card (and the certificate, with a GST number) must be chosen. On an
// edit the vendor already has documents, and a document left empty keeps
// the one on file. A file is only needed when the one on file would no
// longer match: a NEW PAN number needs a new PAN card, a NEW GST number a
// new certificate, because the old copy shows the old number.
// ---------------------------------------------------------------------------

// Only an edit can say these (PAN_CARD_NEW_NUMBER and GST_CERT_NEW_NUMBER
// in vendors.py); the other messages are the ones in FILE_MESSAGES.
export const EDIT_FILE_MESSAGES = {
  panCardNewNumber: 'Upload the PAN card copy for the new PAN number.',
  gstCertNewNumber: 'Upload the GST certificate for the new GST number.',
}

/**
 * Check the chosen files of an edit, for the vendor as it will be after Save.
 *   files   - {pan_card, gst_certificate, cancelled_cheque}: a File or null
 *   result  - what validateVendor returned for the typed values ({clean, errors})
 *   current - {pan_number, gst_number} as stored (gst_number may be null)
 *   onFile  - a Set of the doc_types on file, e.g. new Set(['PAN_CARD'])
 * Returns {field: message} for every problem; {} when all is fine.
 *
 * "New" compares CLEANED values, like the backend: "abcde1234f" is the
 * same PAN as the stored "ABCDE1234F".
 */
export function validateEditFiles(files, result, current, onFile) {
  const { clean, errors: fieldErrors } = result
  const errors = checkChosenFiles(files)

  // PAN card. An invalid PAN is not in `clean` (undefined), so it does
  // not count as "new" yet: its own field error comes first.
  const pan = clean.pan_number
  if (!files.pan_card) {
    if (pan !== undefined && pan !== current.pan_number) errors.pan_card = EDIT_FILE_MESSAGES.panCardNewNumber
    else if (!onFile.has('PAN_CARD')) {
      // Should not happen (create requires one), but every vendor must
      // keep a PAN card.
      errors.pan_card = FILE_MESSAGES.panRequired
    }
  }

  // GST certificate. clean.gst_number is the valid number, null when the
  // box is blank, and undefined when an invalid number was typed.
  const gst = clean.gst_number
  const hasCert = Boolean(files.gst_certificate)
  if (gst !== null && gst !== undefined) {
    if (!hasCert) {
      if (gst !== current.gst_number) errors.gst_certificate = EDIT_FILE_MESSAGES.gstCertNewNumber
      else if (!onFile.has('GST_CERTIFICATE')) errors.gst_certificate = FILE_MESSAGES.gstCertRequired
    }
  } else if ('gst_number' in fieldErrors) {
    // An invalid GST number: we cannot tell yet if it is new. Ask for a
    // certificate only if there is none at all, as create would.
    if (!hasCert && !onFile.has('GST_CERTIFICATE')) errors.gst_certificate = FILE_MESSAGES.gstCertRequired
  } else if (hasCert && !errors.gst_certificate) {
    // No GST number: a certificate is rejected, as on create. The one on
    // file (if any) is deleted by the backend after the save.
    errors.gst_certificate = FILE_MESSAGES.gstCertWithoutNumber
  }

  // The cancelled cheque is always optional: chosen means add or replace.
  return errors
}
