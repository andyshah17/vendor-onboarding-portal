// Tests for validation.js, ported from backend/tests/test_validation.py so
// both copies of the rules are checked against the same cases and the
// same messages. Each test starts from a valid vendor and changes ONE field.
import { describe, expect, it } from 'vitest'
import {
  MAX_FILE_SIZE,
  cleanText,
  normalizePhone,
  stripHtml,
  validateEditFiles,
  validateFiles,
  validateVendor,
} from './validation'

function validVendor(overrides = {}) {
  return {
    name: 'Acme Traders',
    email: 'contact@acme.co.in',
    phone: '9876543210',
    pan_number: 'ABCDE1234F',
    gst_number: '27ABCDE1234F1Z5',
    category: 'IT',
    address: '12 MG Road',
    city: 'Pune',
    pincode: '411001',
    status: 'Active',
    ...overrides,
  }
}

const check = (overrides) => validateVendor(validVendor(overrides))

describe('validateVendor: happy path', () => {
  it('a valid vendor has no errors and comes back unchanged', () => {
    const { clean, errors } = check()
    expect(errors).toEqual({})
    expect(clean).toEqual(validVendor())
  })

  it('drops unknown fields', () => {
    const { clean, errors } = check({ id: 99, is_deleted: true, created_at: '2020-01-01' })
    expect(errors).toEqual({})
    expect(clean).not.toHaveProperty('id')
    expect(clean).not.toHaveProperty('is_deleted')
    expect(clean).not.toHaveProperty('created_at')
  })

  it('empty input reports every required field, optional ones get defaults', () => {
    const { clean, errors } = validateVendor({})
    expect(Object.keys(errors).sort()).toEqual(
      ['address', 'category', 'city', 'email', 'name', 'pan_number', 'phone', 'pincode'],
    )
    expect(clean).toEqual({ gst_number: null, status: 'Active' })
  })

  it('reports several errors at once', () => {
    const { errors } = check({ name: 'A', email: 'bad', pincode: '011001' })
    expect(Object.keys(errors).sort()).toEqual(['email', 'name', 'pincode'])
  })
})

describe('sanitizing', () => {
  it.each([
    ['<b>Acme</b> Traders', 'Acme Traders'],
    ['<script>alert(1)</script>Acme', 'Acme'],
    ['<SCRIPT type="x">alert(1)</SCRIPT >Acme', 'Acme'],
    ['<style>p{}</style>Acme', 'Acme'],
    ['A < B', 'A < B'],
    ['<img src=x onerror=alert(1)>Acme', 'Acme'],
  ])('stripHtml(%j) -> %j', (raw, expected) => {
    expect(stripHtml(raw)).toBe(expected)
  })

  it('loops, so a tag hidden inside a tag is still removed', () => {
    expect(stripHtml('<scr<b>ipt>alert(1)</script>')).not.toContain('<')
  })

  it.each([
    ['<script>x</script>y<style>z</style>ab', 'yab'],
    ['<script>no end<b>ab</b>', 'no endab'],
    ['<script>a<script>b</script>c</script>d', 'cd'], // the FIRST closing tag ends the block
  ])('script/style like Python: %j -> %j', (raw, expected) => {
    expect(stripHtml(raw)).toBe(expected)
  })

  it('a script block spanning lines is removed with its contents', () => {
    expect(stripHtml('<script>\nalert(1)\n</script>Acme')).toBe('Acme')
  })

  it('cleanText strips HTML, then trims', () => {
    expect(cleanText('  <b> Acme </b>  ')).toBe('Acme')
  })

  it.each([
    ['+91 98765 43210', '9876543210'],
    ['+919876543210', '9876543210'],
    ['98765 43210', '9876543210'],
    ['  9876543210\t', '9876543210'],
    ['+ 91 9876543210', '9876543210'],
  ])('normalizePhone(%j) -> %j', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected)
  })
})

// The script/style matcher is a plain copy of the Python pattern, so a few
// rare letters come out differently (accepted 2026-12-23, see the comment
// above SCRIPT_STYLE_RE in validation.js). These rows record what the
// browser gives; Python's answer is in each comment. Only crafted input
// looks like this, and the server is the final check.
describe('stripHtml: known differences from Python (accepted 2026-12-23)', () => {
  it.each([
    ['<scrİpt>x</scrİpt>ab', 'xab'], // Python: 'ab' (it treats Turkish İ as i)
    ['<scrıpt>x</scrıpt>ab', 'xab'], // Python: 'ab' (it treats dotless ı as i)
    ['<ſtyle>x</ſtyle>ab', 'xab'], // Python: 'ab' (it treats the long ſ as s)
    ['<scriptж>x</script>ab', 'ab'], // Python: 'xab' (ж is a letter there, so "scriptж" is not a script tag)
  ])('stripHtml(%j) -> %j in the browser', (raw, expected) => {
    expect(stripHtml(raw)).toBe(expected)
  })
})

describe('name', () => {
  it('HTML is cleaned', () => {
    const { clean, errors } = check({ name: '<b>Acme</b> Traders' })
    expect(errors).toEqual({})
    expect(clean.name).toBe('Acme Traders')
  })

  it.each(['<b></b>', '    '])('%j is "required"', (name) => {
    expect(check({ name }).errors.name).toBe('Vendor name is required.')
  })

  it.each([
    ['AB', 'Vendor name must be at least 3 characters.'],
    ['  AB  ', 'Vendor name must be at least 3 characters.'],
    ['ABC', undefined],
    ['A'.repeat(100), undefined],
    ['A'.repeat(101), 'Vendor name must be at most 100 characters.'],
    ['कंपनी', undefined],
  ])('%j -> %j', (name, message) => {
    expect(check({ name }).errors.name).toBe(message)
  })

  it('counts characters like Python, not UTF-16 units (an emoji is 1)', () => {
    // "😀" is 2 units in JavaScript but 1 character in Python.
    expect(check({ name: 'A😀' }).errors.name).toBe('Vendor name must be at least 3 characters.')
    expect(check({ name: '😀'.repeat(100) }).errors.name).toBeUndefined()
  })
})

describe('email', () => {
  it.each(['a@b.co', 'first.last+tag@sub.example.com', '  contact@acme.in  '])('%j is valid', (email) => {
    const { clean, errors } = check({ email })
    expect(errors.email).toBeUndefined()
    expect(clean.email).toBe(email.trim())
  })

  it.each([
    'plainaddress',
    '@acme.in',
    'a@',
    'a@acme',
    'a@acme.c',
    'a b@acme.in',
    'a..b@acme.in',
    '.a@acme.in',
    'a.@acme.in',
    'a@-acme.in',
    'a@acme..in',
    'a@@acme.in',
    'x'.repeat(65) + '@acme.in',
    'a@' + 'b'.repeat(250) + '.in',
    'a@acme.in\nx',
  ])('%j is invalid', (email) => {
    expect(check({ email }).errors.email).toBe('Enter a valid email address.')
  })

  it('a 64-character local part is allowed', () => {
    expect(check({ email: 'x'.repeat(64) + '@acme.in' }).errors.email).toBeUndefined()
  })

  it('254 characters in total is allowed, 255 is not', () => {
    const at254 = 'a@' + 'b'.repeat(249) + '.in'
    expect(at254).toHaveLength(254)
    expect(check({ email: at254 }).errors.email).toBeUndefined()
    expect(check({ email: 'a' + at254 }).errors.email).toBe('Enter a valid email address.')
  })

  it('whitespace only is "required"', () => {
    expect(check({ email: '   ' }).errors.email).toBe('Email is required.')
  })
})

describe('phone', () => {
  it.each(['+91 98765 43210', '+919876543210', '6000000000', '7123456789', '8123456789'])(
    '%j is valid',
    (phone) => {
      expect(check({ phone }).errors.phone).toBeUndefined()
    },
  )

  it('is stored as 10 digits', () => {
    expect(check({ phone: '+91 98765 43210' }).clean.phone).toBe('9876543210')
  })

  it.each([
    '5876543210',
    '987654321',
    '98765432100',
    '09876543210',
    '919876543210',
    '98765-43210',
    '+1 9876543210',
    '+91+919876543210',
    '98765४३२१०',
    'abcdefghij',
    '9876543210\n1',
  ])('%j is invalid', (phone) => {
    expect(check({ phone }).errors.phone).toBe(
      'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.',
    )
  })

  it('a trailing newline is whitespace and is removed, like in Python', () => {
    expect(check({ phone: '9876543210\n' }).errors.phone).toBeUndefined()
  })

  it('whitespace only is "required"', () => {
    expect(check({ phone: '   ' }).errors.phone).toBe('Phone number is required.')
  })

  it('a number (not text) is rejected, not guessed', () => {
    expect(check({ phone: 9876543210 }).errors.phone).toBe('Must be text.')
  })
})

describe('PAN', () => {
  it('lowercase is uppercased and trimmed', () => {
    const { clean, errors } = check({ pan_number: '  abcde1234f ' })
    expect(errors.pan_number).toBeUndefined()
    expect(clean.pan_number).toBe('ABCDE1234F')
  })

  it.each(['ABCD1234F', 'ABCDE12345', 'ABCDE1234FG', 'ABCDE 1234F', '12345ABCDF', 'ABCDE1234F\nX'])(
    '%j is invalid',
    (pan) => {
      expect(check({ pan_number: pan }).errors.pan_number).toBe(
        'PAN must look like ABCDE1234F (5 letters, 4 digits, 1 letter).',
      )
    },
  )

  it('whitespace only is "required"', () => {
    expect(check({ pan_number: '  ' }).errors.pan_number).toBe('PAN number is required.')
  })
})

describe('GST', () => {
  it.each([null, undefined, '', '   ', '<b></b>'])('%j becomes null', (gst) => {
    const { clean, errors } = check({ gst_number: gst })
    expect(errors.gst_number).toBeUndefined()
    expect(clean.gst_number).toBeNull()
  })

  it('lowercase is uppercased', () => {
    expect(check({ gst_number: '27abcde1234f1z5' }).clean.gst_number).toBe('27ABCDE1234F1Z5')
  })

  it('does not have to match the PAN', () => {
    expect(check({ pan_number: 'ABCDE1234F', gst_number: '27PQRST6789K1Z2' }).errors).toEqual({})
  })

  it.each(['27ABCDE1234F1Z', '27ABCDE1234F1Z55', '27ABCDE1234F0Z5', '27ABCDE1234F1Y5', 'AAABCDE1234F1Z5'])(
    '%j is invalid',
    (gst) => {
      expect(check({ gst_number: gst }).errors.gst_number).toBe(
        'Enter a valid 15-character GSTIN, e.g. 27ABCDE1234F1Z5.',
      )
    },
  )
})

describe('category and status', () => {
  it.each([
    ['IT', 'IT'],
    ['it', 'IT'],
    [' logistics ', 'Logistics'],
    ['MANUFACTURING', 'Manufacturing'],
    ['Services', 'Services'],
  ])('category %j -> %j', (raw, expected) => {
    const { clean, errors } = check({ category: raw })
    expect(errors.category).toBeUndefined()
    expect(clean.category).toBe(expected)
  })

  it.each([
    ['', 'Category is required.'],
    ['  ', 'Category is required.'],
    ['Retail', 'Category must be one of: IT, Logistics, Manufacturing, Services.'],
  ])('category %j -> %j', (raw, message) => {
    expect(check({ category: raw }).errors.category).toBe(message)
  })

  it.each([
    [null, 'Active'],
    ['', 'Active'],
    ['  ', 'Active'],
    ['inactive', 'Inactive'],
    ['Active', 'Active'],
  ])('status %j -> %j', (raw, expected) => {
    const { clean, errors } = check({ status: raw })
    expect(errors.status).toBeUndefined()
    expect(clean.status).toBe(expected)
  })

  it('matches ignoring case exactly like Python casefold()', () => {
    // casefold turns the long s into "s", but leaves the Turkish dotless i alone.
    expect(check({ category: 'ſervices' }).clean.category).toBe('Services')
    expect(check({ category: 'ıt' }).errors.category).toBe(
      'Category must be one of: IT, Logistics, Manufacturing, Services.',
    )
  })

  it('an unknown status is rejected', () => {
    expect(check({ status: 'Pending' }).errors.status).toBe('Status must be Active or Inactive.')
  })
})

describe('address and city', () => {
  it.each([
    ['address', 'Address is required.'],
    ['city', 'City is required.'],
  ])('%s whitespace only -> %j', (field, message) => {
    expect(check({ [field]: '   ' }).errors[field]).toBe(message)
  })

  it('address: 255 OK, 256 too long', () => {
    expect(check({ address: 'A'.repeat(255) }).errors.address).toBeUndefined()
    expect(check({ address: 'A'.repeat(256) }).errors.address).toBe('Address must be at most 255 characters.')
  })

  it('city: 100 OK, 101 too long', () => {
    expect(check({ city: 'A'.repeat(100) }).errors.city).toBeUndefined()
    expect(check({ city: 'A'.repeat(101) }).errors.city).toBe('City must be at most 100 characters.')
  })
})

describe('pincode', () => {
  it.each([
    ['411001', true],
    [' 411001 ', true],
    ['011001', false],
    ['41100', false],
    ['4110011', false],
    ['411 001', false],
    ['41100A', false],
    ['४११००१', false],
    ['411001\n', true],
  ])('%j ok=%s', (pincode, ok) => {
    const { errors } = check({ pincode })
    if (ok) expect(errors.pincode).toBeUndefined()
    else expect(errors.pincode).toBe('Pincode must be 6 digits and cannot start with 0.')
  })

  it('whitespace only is "required"', () => {
    expect(check({ pincode: '   ' }).errors.pincode).toBe('Pincode is required.')
  })
})

describe('non-text values', () => {
  it.each([123, true, ['a'], { a: 1 }])('%j in any field gives "Must be text."', (value) => {
    const { clean, errors } = check({ name: value, gst_number: value, status: value })
    expect(errors).toEqual({ name: 'Must be text.', gst_number: 'Must be text.', status: 'Must be text.' })
    expect(clean).not.toHaveProperty('name')
  })
})

// ---------------------------------------------------------------- files

// A fake file of `size` bytes. Only name, type and size are read.
function file(name = 'pan.pdf', size = 100, type = 'application/pdf') {
  return new File([new Uint8Array(size)], name, { type })
}

describe('validateFiles', () => {
  it('a PAN card alone is enough when no GST number is entered', () => {
    expect(validateFiles({ pan_card: file() }, false)).toEqual({})
  })

  it('PAN card copy is required', () => {
    expect(validateFiles({}, false)).toEqual({ pan_card: 'PAN card copy is required.' })
  })

  it('exactly 2 MB is allowed, one byte more is not', () => {
    expect(MAX_FILE_SIZE).toBe(2 * 1024 * 1024)
    expect(validateFiles({ pan_card: file('a.pdf', MAX_FILE_SIZE) }, false)).toEqual({})
    expect(validateFiles({ pan_card: file('a.pdf', MAX_FILE_SIZE + 1) }, false)).toEqual({
      pan_card: 'The file is too large. The maximum size is 2 MB.',
    })
  })

  it('an empty file is rejected', () => {
    expect(validateFiles({ pan_card: file('a.pdf', 0) }, false)).toEqual({ pan_card: 'The file is empty.' })
  })

  it.each([
    ['a.pdf', 'application/pdf'],
    ['a.PDF', ''],
    ['a.jpg', 'image/jpeg'],
    ['a.jpeg', ''],
    ['a.png', 'image/png'],
    ['scan', 'image/png'],
  ])('%j (%j) passes the type hint', (name, type) => {
    expect(validateFiles({ pan_card: file(name, 10, type) }, false)).toEqual({})
  })

  it.each([
    ['a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['a.gif', 'image/gif'],
    ['a.exe', ''],
    ['pdf', ''],
  ])('%j (%j) is rejected by the type hint', (name, type) => {
    expect(validateFiles({ pan_card: file(name, 10, type) }, false)).toEqual({
      pan_card: 'Only PDF, JPG or PNG files are allowed.',
    })
  })

  it('a GST number needs a GST certificate', () => {
    expect(validateFiles({ pan_card: file() }, true)).toEqual({
      gst_certificate: 'GST certificate is required when a GST number is entered.',
    })
    expect(validateFiles({ pan_card: file(), gst_certificate: file('g.pdf') }, true)).toEqual({})
  })

  it('a GST certificate without a GST number is rejected', () => {
    expect(validateFiles({ pan_card: file(), gst_certificate: file('g.pdf') }, false)).toEqual({
      gst_certificate:
        'A GST certificate was uploaded but no GST number was entered. ' +
        'Enter the GST number or remove the certificate.',
    })
  })

  it("a certificate's own problem wins over the without-number rule", () => {
    expect(validateFiles({ pan_card: file(), gst_certificate: file('g.pdf', 0) }, false)).toEqual({
      gst_certificate: 'The file is empty.',
    })
  })

  it('the cancelled cheque is optional but checked when chosen', () => {
    expect(validateFiles({ pan_card: file(), cancelled_cheque: null }, false)).toEqual({})
    expect(validateFiles({ pan_card: file(), cancelled_cheque: file('c.gif', 10, 'image/gif') }, false)).toEqual({
      cancelled_cheque: 'Only PDF, JPG or PNG files are allowed.',
    })
  })
})

// ---------------------------------------------------------------- edit files

// The same branches as check_edit_files in backend/app/vendors.py.
// The stored vendor has PAN ABCDE1234F and GST 27ABCDE1234F1Z5.
describe('validateEditFiles', () => {
  const current = { pan_number: 'ABCDE1234F', gst_number: '27ABCDE1234F1Z5' }
  const ALL_ON_FILE = new Set(['PAN_CARD', 'GST_CERTIFICATE'])
  const PAN_ONLY = new Set(['PAN_CARD'])
  const NOTHING = new Set()

  const PAN_CARD_NEW_NUMBER = 'Upload the PAN card copy for the new PAN number.'
  const PAN_REQUIRED = 'PAN card copy is required.'
  const GST_CERT_NEW_NUMBER = 'Upload the GST certificate for the new GST number.'
  const GST_CERT_REQUIRED = 'GST certificate is required when a GST number is entered.'
  const GST_CERT_WITHOUT_NUMBER =
    'A GST certificate was uploaded but no GST number was entered. ' +
    'Enter the GST number or remove the certificate.'

  // Run the check the way the form does: validateVendor first, then the files.
  function edit(overrides, files = {}, onFile = ALL_ON_FILE) {
    return validateEditFiles(files, check(overrides), current, onFile)
  }

  // Each row: what the admin typed, which files they chose, what is on
  // file, and the errors expected. One row per branch of check_edit_files.
  it.each([
    ['nothing changed, nothing chosen', {}, {}, ALL_ON_FILE, {}],
    ['PAN changed, no PAN card chosen', { pan_number: 'ZZZZZ9999Z' }, {}, ALL_ON_FILE, { pan_card: PAN_CARD_NEW_NUMBER }],
    ['PAN changed, PAN card chosen', { pan_number: 'ZZZZZ9999Z' }, { pan_card: file() }, ALL_ON_FILE, {}],
    ['PAN unchanged in another case and with spaces', { pan_number: ' abcde1234f ' }, {}, ALL_ON_FILE, {}],
    ['invalid PAN, no file: not "new" yet', { pan_number: 'ABC' }, {}, ALL_ON_FILE, {}],
    ['no PAN card on file and none chosen', {}, {}, new Set(['GST_CERTIFICATE']), { pan_card: PAN_REQUIRED }],
    ['GST changed, no certificate chosen', { gst_number: '29ABCDE1234F1Z5' }, {}, ALL_ON_FILE, { gst_certificate: GST_CERT_NEW_NUMBER }],
    ['GST changed, certificate chosen', { gst_number: '29ABCDE1234F1Z5' }, { gst_certificate: file('g.pdf') }, ALL_ON_FILE, {}],
    ['GST added where there was none', { gst_number: '29ABCDE1234F1Z5' }, {}, PAN_ONLY, { gst_certificate: GST_CERT_NEW_NUMBER }],
    ['GST unchanged in lower case', { gst_number: '27abcde1234f1z5' }, {}, ALL_ON_FILE, {}],
    ['GST unchanged but no certificate on file', {}, {}, PAN_ONLY, { gst_certificate: GST_CERT_REQUIRED }],
    ['invalid GST, certificate on file', { gst_number: '27ABC' }, {}, ALL_ON_FILE, {}],
    ['invalid GST, certificate chosen', { gst_number: '27ABC' }, { gst_certificate: file('g.pdf') }, PAN_ONLY, {}],
    ['invalid GST, no certificate anywhere', { gst_number: '27ABC' }, {}, PAN_ONLY, { gst_certificate: GST_CERT_REQUIRED }],
    ['GST cleared, nothing chosen (the one on file will be deleted)', { gst_number: '' }, {}, ALL_ON_FILE, {}],
    ['GST cleared with a certificate chosen', { gst_number: '  ' }, { gst_certificate: file('g.pdf') }, ALL_ON_FILE, { gst_certificate: GST_CERT_WITHOUT_NUMBER }],
    ['cheque chosen: always fine', {}, { cancelled_cheque: file('c.pdf') }, ALL_ON_FILE, {}],
  ])('%s', (_name, overrides, files, onFile, expected) => {
    // gst_number in check() is the stored one unless the row overrides it.
    const errors = edit(overrides, files, onFile)
    // The PAN and invalid-GST rows still have their own field errors in
    // validateVendor; only the file errors are checked here.
    expect(errors).toEqual(expected)
  })

  it('nothing on file at all and no GST: only the PAN card is asked for', () => {
    expect(edit({ gst_number: '' }, {}, NOTHING)).toEqual({ pan_card: PAN_REQUIRED })
  })

  it('a chosen file is still checked on its own (empty, too big, wrong type)', () => {
    expect(edit({}, { pan_card: file('a.pdf', 0) })).toEqual({ pan_card: 'The file is empty.' })
    expect(edit({}, { cancelled_cheque: file('c.pdf', MAX_FILE_SIZE + 1) })).toEqual({
      cancelled_cheque: 'The file is too large. The maximum size is 2 MB.',
    })
    // A bad certificate keeps its own message, not "no GST number".
    expect(edit({ gst_number: '' }, { gst_certificate: file('g.gif', 10, 'image/gif') })).toEqual({
      gst_certificate: 'Only PDF, JPG or PNG files are allowed.',
    })
  })

  it('a bad PAN card file for a new PAN shows the file problem', () => {
    expect(edit({ pan_number: 'ZZZZZ9999Z' }, { pan_card: file('a.pdf', 0) })).toEqual({
      pan_card: 'The file is empty.',
    })
  })

  it('a stored GST of null counts as "no GST before"', () => {
    const result = check({ gst_number: '27ABCDE1234F1Z5' })
    expect(validateEditFiles({}, result, { pan_number: 'ABCDE1234F', gst_number: null }, PAN_ONLY)).toEqual({
      gst_certificate: GST_CERT_NEW_NUMBER,
    })
  })
})
