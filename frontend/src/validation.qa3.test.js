// QA (T6d): validateEditFiles must give the same file errors as
// check_edit_files in backend/app/vendors.py, word for word.
import { describe, expect, it } from 'vitest'
import { EDIT_FILE_MESSAGES, FILE_MESSAGES, validateEditFiles, validateVendor } from './validation'

// The messages as backend/app/files.py and backend/app/vendors.py write
// them. Typed out here on purpose (not imported from validation.js), so
// a change of wording on either side fails this file.
const EMPTY = 'The file is empty.'
const TOO_LARGE = 'The file is too large. The maximum size is 2 MB.'
const WRONG_TYPE = 'Only PDF, JPG or PNG files are allowed.'
const PAN_REQUIRED = 'PAN card copy is required.'
const PAN_CARD_NEW_NUMBER = 'Upload the PAN card copy for the new PAN number.'
const GST_CERT_REQUIRED = 'GST certificate is required when a GST number is entered.'
const GST_CERT_NEW_NUMBER = 'Upload the GST certificate for the new GST number.'
const GST_CERT_WITHOUT_NUMBER =
  'A GST certificate was uploaded but no GST number was entered. Enter the GST number or remove the certificate.'

// One test file of each kind. "big" is one byte over 2 MB.
const FILES = {
  none: null,
  ok: new File([new Uint8Array(10)], 'scan.pdf', { type: 'application/pdf' }),
  empty: new File([], 'empty.pdf', { type: 'application/pdf' }),
  big: new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.pdf', { type: 'application/pdf' }),
  wrong: new File([new Uint8Array(10)], 'setup.exe', { type: 'application/x-msdownload' }),
}

// The other fields of every row: all valid, so only PAN and GST matter.
const OTHER_FIELDS = {
  name: 'Acme Traders', email: 'a@acme.co.in', phone: '9876543210', category: 'IT',
  address: '1 Road', city: 'Pune', pincode: '411001', status: 'Active',
}
const STORED_PAN = 'ABCDE1234F'

// How PYTHON_EDIT_FILE_ROWS was made: generated on 2026-12-23 (T6d QA) by
// a one-off QA script, not kept in the repo. Python 3.14, run from
// backend/. For each row it called validate_vendor() on OTHER_FIELDS plus
// the typed PAN and GST, then check_edit_files(clean, errors, files,
// {"pan_number": "ABCDE1234F", "gst_number": stored GST}, on_file), and
// kept only the errors of the three file fields. The files were bytes:
// "ok" a small PDF (starts with %PDF), "empty" b"", "big" a PDF of
// 2 MB + 1 byte, "wrong" an .exe (starts with MZ).
// The rows are four groups, every combination within each:
//   1. PAN: 8 typed PANs (same, lower case, spaces, HTML, two new ones,
//      invalid, blank) x PAN card on file or not x 5 PAN card files.
//      GST unchanged with its certificate on file.
//   2. GST: 6 typed GSTs (blank, spaces only, same, same in lower case
//      with spaces, a new one, invalid) x stored GST or null x
//      certificate on file or not x 5 certificate files. PAN unchanged.
//   3. Cheque: on file or not x 5 cheque files.
//   4. New PAN and new GST together, with a mix of files.
// Each row: [typed PAN, typed GST, stored GST, doc types on file,
//            pan_card file, gst_certificate file, cancelled_cheque file,
//            expected {field: message}].
// Do not edit rows by hand; to check one, run check_edit_files in Python.
const PYTHON_EDIT_FILE_ROWS = [
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_REQUIRED }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['abcde1234f', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['abcde1234f', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['abcde1234f', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['abcde1234f', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['abcde1234f', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['abcde1234f', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_REQUIRED }],
  ['abcde1234f', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['abcde1234f', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['abcde1234f', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['abcde1234f', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['  abcde1234f ', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['  abcde1234f ', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['  abcde1234f ', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['  abcde1234f ', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['  abcde1234f ', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['  abcde1234f ', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_REQUIRED }],
  ['  abcde1234f ', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['  abcde1234f ', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['  abcde1234f ', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['  abcde1234f ', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['<b>ABCDE1234F</b>', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['<b>ABCDE1234F</b>', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['<b>ABCDE1234F</b>', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['<b>ABCDE1234F</b>', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['<b>ABCDE1234F</b>', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['<b>ABCDE1234F</b>', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_REQUIRED }],
  ['<b>ABCDE1234F</b>', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['<b>ABCDE1234F</b>', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['<b>ABCDE1234F</b>', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['<b>ABCDE1234F</b>', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['ZZZZZ9999Z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_CARD_NEW_NUMBER }],
  ['ZZZZZ9999Z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['ZZZZZ9999Z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['ZZZZZ9999Z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['ZZZZZ9999Z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['ZZZZZ9999Z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_CARD_NEW_NUMBER }],
  ['ZZZZZ9999Z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['ZZZZZ9999Z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['ZZZZZ9999Z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['ZZZZZ9999Z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['zzzzz9999z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_CARD_NEW_NUMBER }],
  ['zzzzz9999z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['zzzzz9999z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['zzzzz9999z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['zzzzz9999z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['zzzzz9999z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_CARD_NEW_NUMBER }],
  ['zzzzz9999z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['zzzzz9999z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['zzzzz9999z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['zzzzz9999z', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['ABC', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABC', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['ABC', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['ABC', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['ABC', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['ABC', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_REQUIRED }],
  ['ABC', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['ABC', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['ABC', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['ABC', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_REQUIRED }],
  ['', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'ok', 'none', 'none', {}],
  ['', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY }],
  ['', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'big', 'none', 'none', { pan_card: TOO_LARGE }],
  ['', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'GST_CERTIFICATE', 'wrong', 'none', 'none', { pan_card: WRONG_TYPE }],
  ['ABCDE1234F', '', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', { gst_certificate: GST_CERT_WITHOUT_NUMBER }],
  ['ABCDE1234F', '', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'ok', 'none', { gst_certificate: GST_CERT_WITHOUT_NUMBER }],
  ['ABCDE1234F', '', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', { gst_certificate: GST_CERT_WITHOUT_NUMBER }],
  ['ABCDE1234F', '', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '', null, 'PAN_CARD', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '', null, 'PAN_CARD', 'none', 'ok', 'none', { gst_certificate: GST_CERT_WITHOUT_NUMBER }],
  ['ABCDE1234F', '', null, 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '', null, 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '', null, 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '   ', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '   ', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', { gst_certificate: GST_CERT_WITHOUT_NUMBER }],
  ['ABCDE1234F', '   ', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '   ', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '   ', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '   ', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '   ', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'ok', 'none', { gst_certificate: GST_CERT_WITHOUT_NUMBER }],
  ['ABCDE1234F', '   ', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '   ', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '   ', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '   ', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '   ', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', { gst_certificate: GST_CERT_WITHOUT_NUMBER }],
  ['ABCDE1234F', '   ', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '   ', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '   ', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '   ', null, 'PAN_CARD', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '   ', null, 'PAN_CARD', 'none', 'ok', 'none', { gst_certificate: GST_CERT_WITHOUT_NUMBER }],
  ['ABCDE1234F', '   ', null, 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '   ', null, 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '   ', null, 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'none', 'none', { gst_certificate: GST_CERT_REQUIRED }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', { gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', null, 'PAN_CARD', 'none', 'none', 'none', { gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', null, 'PAN_CARD', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', null, 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', null, 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', null, 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'none', 'none', { gst_certificate: GST_CERT_REQUIRED }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', { gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', null, 'PAN_CARD', 'none', 'none', 'none', { gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', null, 'PAN_CARD', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', null, 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', null, 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', ' 27abcde1234f1z5 ', null, 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', { gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'none', 'none', { gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', { gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', '29ABCDE1234F1Z5', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', null, 'PAN_CARD', 'none', 'none', 'none', { gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', null, 'PAN_CARD', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', '29ABCDE1234F1Z5', null, 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', null, 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', '29ABCDE1234F1Z5', null, 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', 'BAD', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', 'BAD', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', 'BAD', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', 'BAD', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', 'BAD', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', 'BAD', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'none', 'none', { gst_certificate: GST_CERT_REQUIRED }],
  ['ABCDE1234F', 'BAD', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', 'BAD', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', 'BAD', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', 'BAD', '27ABCDE1234F1Z5', 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', 'BAD', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', 'BAD', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', 'BAD', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', 'BAD', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', 'BAD', null, 'PAN_CARD GST_CERTIFICATE', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', 'BAD', null, 'PAN_CARD', 'none', 'none', 'none', { gst_certificate: GST_CERT_REQUIRED }],
  ['ABCDE1234F', 'BAD', null, 'PAN_CARD', 'none', 'ok', 'none', {}],
  ['ABCDE1234F', 'BAD', null, 'PAN_CARD', 'none', 'empty', 'none', { gst_certificate: EMPTY }],
  ['ABCDE1234F', 'BAD', null, 'PAN_CARD', 'none', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ABCDE1234F', 'BAD', null, 'PAN_CARD', 'none', 'wrong', 'none', { gst_certificate: WRONG_TYPE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE CANCELLED_CHEQUE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE CANCELLED_CHEQUE', 'none', 'none', 'ok', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE CANCELLED_CHEQUE', 'none', 'none', 'empty', { cancelled_cheque: EMPTY }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE CANCELLED_CHEQUE', 'none', 'none', 'big', { cancelled_cheque: TOO_LARGE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE CANCELLED_CHEQUE', 'none', 'none', 'wrong', { cancelled_cheque: WRONG_TYPE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'ok', {}],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'empty', { cancelled_cheque: EMPTY }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'big', { cancelled_cheque: TOO_LARGE }],
  ['ABCDE1234F', '27ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'wrong', { cancelled_cheque: WRONG_TYPE }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'none', { pan_card: PAN_CARD_NEW_NUMBER, gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'none', 'wrong', { cancelled_cheque: WRONG_TYPE, pan_card: PAN_CARD_NEW_NUMBER, gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'none', { gst_certificate: TOO_LARGE, pan_card: PAN_CARD_NEW_NUMBER }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'big', 'wrong', { gst_certificate: TOO_LARGE, cancelled_cheque: WRONG_TYPE, pan_card: PAN_CARD_NEW_NUMBER }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'none', { pan_card: PAN_CARD_NEW_NUMBER }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'none', 'ok', 'wrong', { cancelled_cheque: WRONG_TYPE, pan_card: PAN_CARD_NEW_NUMBER }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'none', 'none', { pan_card: EMPTY, gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'none', 'wrong', { pan_card: EMPTY, cancelled_cheque: WRONG_TYPE, gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'big', 'none', { pan_card: EMPTY, gst_certificate: TOO_LARGE }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'big', 'wrong', { pan_card: EMPTY, gst_certificate: TOO_LARGE, cancelled_cheque: WRONG_TYPE }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'ok', 'none', { pan_card: EMPTY }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'empty', 'ok', 'wrong', { pan_card: EMPTY, cancelled_cheque: WRONG_TYPE }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'none', 'none', { gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'none', 'wrong', { cancelled_cheque: WRONG_TYPE, gst_certificate: GST_CERT_NEW_NUMBER }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'big', 'none', { gst_certificate: TOO_LARGE }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'big', 'wrong', { gst_certificate: TOO_LARGE, cancelled_cheque: WRONG_TYPE }],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'ok', 'none', {}],
  ['ZZZZZ9999Z', '29ABCDE1234F1Z5', '27ABCDE1234F1Z5', 'PAN_CARD GST_CERTIFICATE', 'ok', 'ok', 'wrong', { cancelled_cheque: WRONG_TYPE }],
]

describe('QA validateEditFiles matches Python check_edit_files', () => {
  it('the table has every row the script printed', () => {
    expect(PYTHON_EDIT_FILE_ROWS).toHaveLength(228)
  })

  it.each(PYTHON_EDIT_FILE_ROWS)(
    'PAN %j, GST %j, stored GST %j, on file "%s", files %s/%s/%s',
    (pan, gst, storedGst, onFile, panCard, gstCert, cheque, expected) => {
      const result = validateVendor({ ...OTHER_FIELDS, pan_number: pan, gst_number: gst })
      const files = { pan_card: FILES[panCard], gst_certificate: FILES[gstCert], cancelled_cheque: FILES[cheque] }
      const current = { pan_number: STORED_PAN, gst_number: storedGst }
      const onFileSet = new Set(onFile.split(' ').filter(Boolean))
      expect(validateEditFiles(files, result, current, onFileSet)).toEqual(expected)
    },
  )
})

describe('QA validateEditFiles details', () => {
  it('the exported messages are the backend text word for word', () => {
    expect(EDIT_FILE_MESSAGES).toEqual({
      panCardNewNumber: PAN_CARD_NEW_NUMBER,
      gstCertNewNumber: GST_CERT_NEW_NUMBER,
    })
    expect(FILE_MESSAGES.panRequired).toBe(PAN_REQUIRED)
    expect(FILE_MESSAGES.gstCertRequired).toBe(GST_CERT_REQUIRED)
    expect(FILE_MESSAGES.gstCertWithoutNumber).toBe(GST_CERT_WITHOUT_NUMBER)
  })

  it('missing file keys (undefined, not null) count as "no file chosen"', () => {
    const result = validateVendor({ ...OTHER_FIELDS, pan_number: STORED_PAN, gst_number: '' })
    const errors = validateEditFiles({}, result, { pan_number: STORED_PAN, gst_number: null }, new Set(['PAN_CARD']))
    expect(errors).toEqual({})
  })

  it('does not change the result or the files it is given', () => {
    const result = validateVendor({ ...OTHER_FIELDS, pan_number: 'ZZZZZ9999Z', gst_number: 'BAD' })
    const resultCopy = structuredClone(result)
    const files = { pan_card: null, gst_certificate: null, cancelled_cheque: null }
    validateEditFiles(files, result, { pan_number: STORED_PAN, gst_number: null }, new Set())
    expect(result).toEqual(resultCopy)
    expect(files).toEqual({ pan_card: null, gst_certificate: null, cancelled_cheque: null })
  })

  it('a PAN made of non-ASCII digits (Devanagari) is invalid, so no "new PAN" message yet', () => {
    const result = validateVendor({ ...OTHER_FIELDS, pan_number: 'ABCDE१२३४F', gst_number: '' })
    expect(result.errors.pan_number).toBeDefined()
    const errors = validateEditFiles({}, result, { pan_number: STORED_PAN, gst_number: null }, new Set(['PAN_CARD']))
    expect(errors).toEqual({})
  })
})
