// Helpers to fake the backend in tests: no server needed.
import { vi } from 'vitest'

// A fake Response with a JSON body, like fetch would give back.
export function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  }
}

// Replace the global fetch with a mock; vite.config.js puts the real one
// back after each test (unstubGlobals).
export function mockFetch(impl) {
  const fetchMock = vi.fn(impl)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

// The list response shape from GET /vendors.
export function listPage(items, { page = 1, total = items.length, pageSize = 10 } = {}) {
  return {
    items,
    page,
    page_size: pageSize,
    total,
    total_pages: Math.ceil(total / pageSize),
  }
}

let nextId = 1
// One vendor as the list returns it; override any field.
export function vendor(overrides = {}) {
  const id = overrides.id ?? nextId++
  return {
    id,
    name: `Vendor ${id}`,
    email: `vendor${id}@example.com`,
    phone: '9876543210',
    pan_number: 'ABCDE1234F',
    gst_number: null,
    category: 'IT',
    address: '1 Main Road',
    city: 'Pune',
    pincode: '411001',
    status: 'Active',
    created_at: '2026-12-22T10:30:15',
    updated_at: '2026-12-22T10:30:15',
    ...overrides,
  }
}

let nextAuditId = 1
// One audit log entry as GET /audit-log returns it; override any field.
// The default is a "Created" entry, which has no changes.
export function auditEntry(overrides = {}) {
  const id = overrides.id ?? nextAuditId++
  return {
    id,
    vendor_id: 1,
    vendor_name: 'Acme Traders',
    action: 'CREATE',
    changed_by: 'admin',
    changed_at: '2026-12-24T10:15:30',
    changes: null,
    ...overrides,
  }
}
