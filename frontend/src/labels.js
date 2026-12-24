// The names people see for the vendor's fields and document types.
// Kept in one place so the form, the detail page and the audit log
// always call a field by the same name.

// Every form field, in the order it appears on the form. VendorForm also
// uses this order to find "the first field with an error" and to order
// its error summary, so keep it in screen order.
export const FIELD_LABELS = {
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

// The three document types, in the order the detail page always shows
// them. Same types as the doc_type values in backend/schema.sql.
export const DOCUMENT_TYPES = [
  { type: 'PAN_CARD', label: 'PAN card' },
  { type: 'GST_CERTIFICATE', label: 'GST certificate' },
  { type: 'CANCELLED_CHEQUE', label: 'Cancelled cheque' },
]
