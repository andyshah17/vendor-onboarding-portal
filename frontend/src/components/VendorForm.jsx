import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { documentUrl } from '../api'
import { CATEGORIES, STATUSES } from '../choices'
import { formatDate } from '../format'
import { cleanText, gstEntered, validateEditFiles, validateFiles, validateVendor } from '../validation'

// Every field, in the order it appears on screen. Used to find "the first
// field with an error" and to order the error summary.
const FIELD_LABELS = {
  name: 'Vendor name',
  email: 'Email',
  phone: 'Phone',
  pan_number: 'PAN number',
  gst_number: 'GST number',
  category: 'Category',
  address: 'Address',
  city: 'City',
  pincode: 'Pincode',
  status: 'Status',
  pan_card: 'PAN card copy',
  gst_certificate: 'GST certificate',
  cancelled_cheque: 'Cancelled cheque',
}
const FIELD_ORDER = Object.keys(FIELD_LABELS)

// The starting values of a new vendor; initialValues are laid over them.
const EMPTY_VENDOR = {
  name: '',
  email: '',
  phone: '',
  pan_number: '',
  gst_number: '',
  category: '',
  address: '',
  city: '',
  pincode: '',
  status: 'Active',
}

const NO_FILES = { pan_card: null, gst_certificate: null, cancelled_cheque: null }

// Which file input belongs to which stored document type (schema.sql doc_type).
const DOC_TYPES = { pan_card: 'PAN_CARD', gst_certificate: 'GST_CERTIFICATE', cancelled_cheque: 'CANCELLED_CHEQUE' }

const KEEP_FILE_HINT = 'Leave empty to keep the current file.'
const GST_DELETE_NOTE = 'Saving will delete the GST certificate on file.'

// The id of a field's input, and of its hint and error text. The hint and
// the error are tied to the input with aria-describedby, so a screen
// reader reads them out when the input gets focus.
const inputId = (field) => `vendor-${field.replaceAll('_', '-')}`

/**
 * The vendor form, shared by "Add vendor" (T6b) and "Edit vendor" (T6d).
 *
 * "Lifting state up": the form keeps what is being TYPED (values, chosen
 * files, field errors), while the page that uses it keeps what the
 * REQUEST is doing (is it saving, what did the server say). The page
 * talks to the form only through props, so each page decides what Save
 * means (create or update) and the form does not need to know.
 *
 * Props:
 *   initialValues  - starting text values (edit fills them in); merged over EMPTY_VENDOR
 *   onSubmit       - called as onSubmit(values, files) only when the browser checks pass
 *   submitting     - true while the request runs: Save is disabled
 *   serverErrors   - {field: message} from a 422; pass a NEW object for each answer
 *   submitLabel    - text on the Save button ("Save")
 *   submittingLabel - text while submitting ("Saving…")
 *   cancelTo       - where Cancel goes
 *   existing       - edit only: {pan_number, gst_number, documents} as
 *                    stored. Leave it out for a new vendor.
 *
 * One form, two pages: the create page leaves `existing` out, the edit
 * page passes the stored vendor in. Only the file rules and the notes
 * about files on file change with it; every field, check and message is
 * written once, so "Add" and "Edit" cannot drift apart.
 */
export default function VendorForm({
  initialValues,
  onSubmit,
  submitting = false,
  serverErrors = null,
  submitLabel = 'Save',
  submittingLabel = 'Saving…',
  cancelTo = '/vendors',
  existing = null,
}) {
  // "Controlled" inputs: React holds each text value in state and the
  // input always shows that state (value={values.name}); every keystroke
  // goes through onChange back into state. One object for all fields,
  // keyed by the same names the backend uses.
  const [values, setValues] = useState(() => ({ ...EMPTY_VENDOR, ...initialValues }))

  // File inputs CANNOT be controlled: for security a page may not set
  // which file an <input type="file"> holds (it could pick files from the
  // user's disk). So the input keeps its own file, and we only copy the
  // chosen File object into state when onChange tells us about it.
  const [files, setFiles] = useState(NO_FILES)

  const [errors, setErrors] = useState({})
  // The summary at the top appears after Save (or a server answer), not
  // while the admin is still filling the form in.
  const [showSummary, setShowSummary] = useState(false)

  // Fields changed since they were last checked. A field is only checked
  // when the admin leaves it AFTER changing it, so tabbing through an
  // empty form shows no errors, and a server message ("already
  // registered") stays until the value is actually changed. A ref, not
  // state: nothing on screen depends on it directly.
  const changed = useRef(new Set())

  // useRef can also hold a DOM element. Each input registers itself here
  // (see register() below), so we can call .focus() on it, e.g. to send
  // the admin straight to the first field with an error.
  const inputs = useRef({})
  const summaryRef = useRef(null)

  // Edit only: the stored documents by type ({PAN_CARD: {id, ...}}), and
  // the set of types on file that validateEditFiles asks for. On create
  // both are empty.
  const docsOnFile = documentsByType(existing?.documents)
  const onFile = new Set(Object.keys(docsOnFile))

  // Create and edit have different file rules (see validateEditFiles in
  // validation.js for why); everything else in the form is the same.
  function checkFiles(nextFiles, result) {
    if (existing) return validateEditFiles(nextFiles, result, existing, onFile)
    return validateFiles(nextFiles, gstEntered(result))
  }

  // A new serverErrors object from the page means "the server answered
  // with field errors": show them. This compares with the last one we saw
  // DURING render, the pattern React's docs recommend for "update state
  // when a prop changes" (an effect would first draw the old errors).
  const [seenServerErrors, setSeenServerErrors] = useState(serverErrors)
  if (serverErrors !== seenServerErrors) {
    setSeenServerErrors(serverErrors)
    if (serverErrors) {
      setErrors(serverErrors)
      setShowSummary(true)
    }
  }

  // Moving focus is talking to the browser, not drawing, so it belongs in
  // an effect: it runs after the errors above are on screen.
  useEffect(() => {
    if (serverErrors && Object.keys(serverErrors).length > 0) {
      changed.current.clear()
      focusFirstError(serverErrors)
    }
    // Only serverErrors is listed: focusFirstError reads refs, which are
    // always current, so the effect need not rerun when it changes.
  }, [serverErrors])

  function focusFirstError(errorMap) {
    const first = FIELD_ORDER.find((field) => errorMap[field])
    if (first && inputs.current[first]) inputs.current[first].focus()
    else summaryRef.current?.focus() // only unknown keys: the summary is all there is
  }

  // Set or clear one field's message, keep the others.
  function withFieldError(current, field, message) {
    const next = { ...current }
    if (message) next[field] = message
    else delete next[field]
    return next
  }

  function updateErrors(next) {
    setErrors(next)
    // Every problem fixed: the summary has nothing left to say.
    if (Object.keys(next).length === 0) setShowSummary(false)
  }

  function handleChange(event) {
    const { name, value } = event.target
    setValues((current) => ({ ...current, [name]: value }))
    changed.current.add(name)
  }

  // onBlur runs when focus LEAVES an input (Tab, or a click elsewhere):
  // the moment the admin says "done with this one". Checking here, not on
  // every keystroke, avoids shouting "invalid email" after the first letter.
  function handleBlur(event) {
    const { name } = event.target
    if (!changed.current.has(name)) return
    changed.current.delete(name)

    // The whole vendor is checked and only this field's result is used:
    // validateVendor is fast, and it keeps one source for every rule.
    const result = validateVendor(values)
    let next = withFieldError(errors, name, result.errors[name])
    // The GST number decides whether a certificate is needed. If the
    // certificate already shows a message or a file is chosen, recheck it
    // now (e.g. "no GST number entered" goes away once one is typed).
    if (name === 'gst_number' && (errors.gst_certificate || files.gst_certificate)) {
      const fileErrors = checkFiles(files, result)
      next = withFieldError(next, 'gst_certificate', fileErrors.gst_certificate)
    }
    // Edit only: the PAN number decides whether a new PAN card is needed,
    // so its message is rechecked the same way (e.g. "Upload the PAN card
    // copy for the new PAN number" goes away once the old PAN is back).
    if (existing && name === 'pan_number' && (errors.pan_card || files.pan_card)) {
      const fileErrors = checkFiles(files, result)
      next = withFieldError(next, 'pan_card', fileErrors.pan_card)
    }
    updateErrors(next)
  }

  // Choosing a file is a finished action (there is no "typing" phase), so
  // a file is checked as soon as it is chosen.
  function handleFileChange(event) {
    const { name } = event.target
    // .files is a list; we take the first file, or null if the admin
    // cancelled the picker (some browsers then clear the input).
    const file = event.target.files[0] ?? null
    const nextFiles = { ...files, [name]: file }
    setFiles(nextFiles)
    const fileErrors = checkFiles(nextFiles, validateVendor(values))
    updateErrors(withFieldError(errors, name, fileErrors[name]))
  }

  function handleSubmit(event) {
    // A <form> submit would reload the page by default; we send it ourselves.
    event.preventDefault()
    if (submitting) return

    const result = validateVendor(values)
    const allErrors = { ...result.errors, ...checkFiles(files, result) }
    changed.current.clear()
    setErrors(allErrors)
    if (Object.keys(allErrors).length > 0) {
      setShowSummary(true)
      focusFirstError(allErrors)
      return
    }
    setShowSummary(false)
    // The text goes as typed: the server sanitizes it again in the same way.
    onSubmit(values, files)
  }

  // The props every input needs, in one place: id, name, the event
  // handlers, the ref for focusing, and the accessibility attributes.
  function register(field, { hint = false, note = false, required = true, sharedHint = null } = {}) {
    const id = inputId(field)
    const describedBy = [sharedHint, hint && `${id}-hint`, note && `${id}-note`, errors[field] && `${id}-error`]
      .filter(Boolean)
      .join(' ')
    return {
      id,
      name: field,
      ref: (element) => {
        inputs.current[field] = element
      },
      onBlur: handleBlur,
      'aria-invalid': errors[field] ? true : undefined,
      'aria-describedby': describedBy || undefined,
      'aria-required': required ? true : undefined,
    }
  }

  // Text inputs, textarea and selects also get the controlled value.
  function registerText(field, options) {
    return { ...register(field, options), value: values[field], onChange: handleChange }
  }

  function registerFile(field, options) {
    return {
      // Every file input is also described by the one hint above them,
      // and on an edit by "Leave empty to keep..." when a file is on file.
      ...register(field, { ...options, hint: Boolean(docsOnFile[DOC_TYPES[field]]), sharedHint: 'documents-hint' }),
      type: 'file',
      accept: '.pdf,.jpg,.jpeg,.png',
      onChange: handleFileChange,
    }
  }

  // Same test as the backend: a GST number counts as typed once it has
  // something left after the HTML is stripped and the spaces trimmed.
  const gstTyped = cleanText(values.gst_number || '') !== ''

  // Which documents get the "*". On create: the PAN card always, the
  // certificate once a GST number is typed. On an edit: only when saving
  // without that file would be refused, the same test validateEditFiles
  // makes (cleaned values, so "abcde1234f" is the stored "ABCDE1234F").
  let panCardRequired = true
  let gstCertRequired = gstTyped
  if (existing) {
    const panChanged = cleanUpper(values.pan_number) !== existing.pan_number
    const gstChanged = cleanUpper(values.gst_number) !== existing.gst_number
    panCardRequired = panChanged || !onFile.has('PAN_CARD')
    gstCertRequired = gstTyped && (gstChanged || !onFile.has('GST_CERTIFICATE'))
  }

  // Edit only: an empty GST number box removes the certificate on file
  // when saved (CLAUDE.md, "Edit rules"), so say so before Save.
  const gstNote = onFile.has('GST_CERTIFICATE') && !gstTyped ? GST_DELETE_NOTE : null

  // The props a document field needs: its input, plus on an edit the
  // document on file and the "leave empty" hint.
  function documentField(field) {
    const current = docsOnFile[DOC_TYPES[field]] ?? null
    return { current, hint: current ? KEEP_FILE_HINT : undefined }
  }

  const fieldProps = { errors }
  const summaryEntries = Object.entries(errors).sort(
    ([a], [b]) => orderOf(a) - orderOf(b),
  )

  return (
    // noValidate turns off the browser's own pop-up checks, so the admin
    // sees our messages (the same as the server's) and nothing else.
    <form className="vendor-form" onSubmit={handleSubmit} noValidate>
      {showSummary && summaryEntries.length > 0 && (
        <div className="error-summary" role="alert" tabIndex={-1} ref={summaryRef}>
          <p>Please check the highlighted values.</p>
          <ul>
            {summaryEntries.map(([field, message]) => (
              <li key={field}>
                {FIELD_LABELS[field] ? (
                  <a
                    href={`#${inputId(field)}`}
                    onClick={(event) => {
                      event.preventDefault()
                      inputs.current[field]?.focus()
                    }}
                  >
                    {FIELD_LABELS[field]}: {message}
                  </a>
                ) : (
                  message
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="form-note">Fields marked * are required.</p>

      <div className="form-grid">
        <Field field="name" required {...fieldProps}>
          <input type="text" autoComplete="organization" {...registerText('name')} />
        </Field>
        <Field field="email" required {...fieldProps}>
          <input type="email" autoComplete="email" {...registerText('email')} />
        </Field>
        <Field field="phone" required hint="10 digits, +91 allowed" {...fieldProps}>
          <input type="tel" autoComplete="tel" {...registerText('phone', { hint: true })} />
        </Field>
        <Field field="pan_number" required hint="e.g. ABCDE1234F" {...fieldProps}>
          <input type="text" autoComplete="off" {...registerText('pan_number', { hint: true })} />
        </Field>
        <Field field="gst_number" label="GST number (optional)" note={gstNote} {...fieldProps}>
          <input type="text" autoComplete="off" {...registerText('gst_number', { required: false, note: Boolean(gstNote) })} />
        </Field>
        <Field field="category" required {...fieldProps}>
          <select {...registerText('category')}>
            <option value="">Select…</option>
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </Field>
        <Field field="address" required wide {...fieldProps}>
          <textarea rows={3} autoComplete="street-address" {...registerText('address')} />
        </Field>
        <Field field="city" required {...fieldProps}>
          <input type="text" autoComplete="address-level2" {...registerText('city')} />
        </Field>
        <Field field="pincode" required {...fieldProps}>
          <input type="text" inputMode="numeric" autoComplete="postal-code" {...registerText('pincode')} />
        </Field>
        <Field field="status" {...fieldProps}>
          <select {...registerText('status', { required: false })}>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <fieldset className="form-section">
        <legend>Documents</legend>
        <p className="field-hint" id="documents-hint">
          PDF, JPG or PNG, max 2 MB each
        </p>
        <div className="form-grid">
          <Field field="pan_card" required={panCardRequired} {...documentField('pan_card')} {...fieldProps}>
            <input {...registerFile('pan_card', { required: panCardRequired })} />
          </Field>
          <Field field="gst_certificate" required={gstCertRequired} {...documentField('gst_certificate')} {...fieldProps}>
            <input {...registerFile('gst_certificate', { required: gstCertRequired })} />
          </Field>
          <Field
            field="cancelled_cheque"
            label="Cancelled cheque (optional)"
            {...documentField('cancelled_cheque')}
            {...fieldProps}
          >
            <input {...registerFile('cancelled_cheque', { required: false })} />
          </Field>
        </div>
      </fieldset>

      <div className="form-actions">
        <button type="submit" className="button button-primary" disabled={submitting}>
          {submitting ? submittingLabel : submitLabel}
        </button>
        <Link to={cancelTo} className="button">
          Cancel
        </Link>
      </div>
    </form>
  )
}

// {PAN_CARD: doc, ...} from the documents list; {} when there is none
// (a new vendor). Types this form does not know are left out.
function documentsByType(documents) {
  const byType = {}
  for (const doc of documents ?? []) {
    if (Object.values(DOC_TYPES).includes(doc.doc_type)) byType[doc.doc_type] = doc
  }
  return byType
}

// A typed PAN or GST number cleaned the way validation.js cleans it, to
// compare with the stored one.
function cleanUpper(value) {
  return cleanText(value || '').toUpperCase()
}

// Where a key goes in the summary: known fields in screen order, unknown
// keys (e.g. "request" from a malformed upload) at the end.
function orderOf(field) {
  const index = FIELD_ORDER.indexOf(field)
  return index === -1 ? FIELD_ORDER.length : index
}

/**
 * One labelled field: the label, the input (passed in as `children`),
 * an optional hint and the error message under it.
 * Edit only: `current` is the document on file (a "View" link is shown)
 * and `note` a plain remark such as "Saving will delete...".
 * `children` is how React passes "what is between the tags", here the
 * <input> or <select>, so this wrapper works for every kind of input.
 */
function Field({ field, label, required = false, hint, note, current, wide = false, errors, children }) {
  const id = inputId(field)
  const error = errors[field]
  return (
    <div className={`form-field${wide ? ' form-field-wide' : ''}${error ? ' has-error' : ''}`}>
      <label htmlFor={id}>
        {label ?? FIELD_LABELS[field]}
        {/* The star is for the eye; screen readers get aria-required instead. */}
        {required && <span className="required-mark" aria-hidden="true"> *</span>}
      </label>
      {children}
      {current && (
        <p className="on-file">
          On file: uploaded {formatDate(current.uploaded_at)} ·{' '}
          {/* A new tab, so the half-filled form stays (see the detail page for rel). */}
          <a
            href={documentUrl(current.id)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`View the ${FIELD_LABELS[field]} on file`}
          >
            View
          </a>
        </p>
      )}
      {hint && (
        <p className="field-hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {note && (
        <p className="field-note" id={`${id}-note`}>
          {note}
        </p>
      )}
      {error && (
        <p className="field-error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  )
}
