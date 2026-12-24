// QA round 2 (T8b): the Changes cell lists fields in form order and
// documents in the detail page's order, whatever order the server sends.
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { auditEntry, jsonResponse, listPage, mockFetch } from '../test/fetchMock'

function showEntries(entries) {
  mockFetch(() => Promise.resolve(jsonResponse(listPage(entries, { pageSize: 20 }))))
  render(
    <MemoryRouter initialEntries={['/audit-log']}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

// The text of each line in the Changes cell of body row `rowNumber` (1 = first).
async function changeLines(rowNumber = 1) {
  const rows = await screen.findAllByRole('row')
  const cells = within(rows[rowNumber]).getAllByRole('cell')
  return within(cells[4])
    .getAllByRole('listitem')
    .map((item) => item.textContent)
}

const update = (changes) => auditEntry({ action: 'UPDATE', changes })
const change = (old, value) => ({ old, new: value })

// Every form field, in form order, with the line each one shows.
const ALL_FIELDS = [
  ['name', 'Vendor name: a → b'],
  ['email', 'Email: a → b'],
  ['phone', 'Phone: a → b'],
  ['pan_number', 'PAN number: a → b'],
  ['gst_number', 'GST number: a → b'],
  ['category', 'Category: a → b'],
  ['address', 'Address: a → b'],
  ['city', 'City: a → b'],
  ['pincode', 'Pincode: a → b'],
  ['status', 'Status: a → b'],
]

describe('QA2 AuditLogPage: changes in form order', () => {
  it('every field sent in reverse order shows in form order', async () => {
    const fields = Object.fromEntries([...ALL_FIELDS].reverse().map(([key]) => [key, change('a', 'b')]))
    showEntries([update({ fields })])
    expect(await changeLines()).toEqual(ALL_FIELDS.map(([, line]) => line))
  })

  it('a jumbled order of fields and documents shows in form order', async () => {
    showEntries([
      update({
        documents: { GST_CERTIFICATE: 'added', CANCELLED_CHEQUE: 'removed', PAN_CARD: 'replaced' },
        fields: { status: change('Active', 'Inactive'), email: change('a@x.in', 'b@x.in'), pincode: change('411001', '400001') },
      }),
    ])
    expect(await changeLines()).toEqual([
      'Email: a@x.in → b@x.in',
      'Pincode: 411001 → 400001',
      'Status: Active → Inactive',
      'PAN card replaced',
      'GST certificate added',
      'Cancelled cheque removed',
    ])
  })

  it('only unknown keys keep the order they came in', async () => {
    showEntries([
      update({
        fields: { zeta: change('1', '2'), alpha: change('3', '4'), mid: change('5', '6') },
        documents: { Z_DOC: 'added', A_DOC: 'removed' },
      }),
    ])
    expect(await changeLines()).toEqual(['zeta: 1 → 2', 'alpha: 3 → 4', 'mid: 5 → 6', 'Z_DOC added', 'A_DOC removed'])
  })

  it('known keys come first and unknown ones after, each group in its own order', async () => {
    showEntries([
      update({
        fields: {
          website: change('a', 'b'),
          city: change('Pune', 'Mumbai'),
          fax: change('1', '2'),
          name: change('Old', 'New'),
        },
        documents: { LICENCE: 'added', CANCELLED_CHEQUE: 'added', PAN_CARD: 'replaced' },
      }),
    ])
    expect(await changeLines()).toEqual([
      'Vendor name: Old → New',
      'City: Pune → Mumbai',
      'website: a → b',
      'fax: 1 → 2',
      'PAN card replaced',
      'Cancelled cheque added',
      'LICENCE added',
    ])
  })

  it('keys named like built-in object properties are treated as unknown', async () => {
    showEntries([
      update({
        fields: { constructor: change('a', 'b'), toString: change('c', 'd'), city: change('Pune', 'Delhi') },
      }),
    ])
    expect(await changeLines()).toEqual(['City: Pune → Delhi', 'constructor: a → b', 'toString: c → d'])
  })

  it('sorts each row on its own', async () => {
    showEntries([
      update({ fields: { city: change('A', 'B'), name: change('C', 'D') } }),
      update({ fields: { status: change('Active', 'Inactive'), phone: change('1', '2') } }),
    ])
    expect(await changeLines(1)).toEqual(['Vendor name: C → D', 'City: A → B'])
    expect(await changeLines(2)).toEqual(['Phone: 1 → 2', 'Status: Active → Inactive'])
  })
})
