// QA (T8b): labels.js replaced constants that lived in VendorForm.jsx and
// VendorDetailPage.jsx on main. The values below are copied from those
// two files on main, so the move cannot have changed a label or the order.
import { describe, expect, it } from 'vitest'
import { DOCUMENT_TYPES, FIELD_LABELS } from './labels'

describe('QA labels.js keeps the old labels and order', () => {
  it('FIELD_LABELS is the same as VendorForm had, in screen order', () => {
    expect(Object.entries(FIELD_LABELS)).toEqual([
      ['name', 'Vendor name'],
      ['email', 'Email'],
      ['phone', 'Phone'],
      ['pan_number', 'PAN number'],
      ['gst_number', 'GST number'],
      ['category', 'Category'],
      ['address', 'Address'],
      ['city', 'City'],
      ['pincode', 'Pincode'],
      ['status', 'Status'],
      ['pan_card', 'PAN card copy'],
      ['gst_certificate', 'GST certificate'],
      ['cancelled_cheque', 'Cancelled cheque'],
    ])
  })

  it('DOCUMENT_TYPES is the same as VendorDetailPage had', () => {
    expect(DOCUMENT_TYPES).toEqual([
      { type: 'PAN_CARD', label: 'PAN card' },
      { type: 'GST_CERTIFICATE', label: 'GST certificate' },
      { type: 'CANCELLED_CHEQUE', label: 'Cancelled cheque' },
    ])
  })
})
