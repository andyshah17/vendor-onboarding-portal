// QA (T8b): formatDateTime with times at and past the edges.
import { describe, expect, it } from 'vitest'
import { formatDateTime } from './format'

describe('QA formatDateTime', () => {
  it.each([
    ['2026-12-24T00:00:00', '24 Dec 2026, 00:00'],
    ['2026-12-24T23:59:59', '24 Dec 2026, 23:59'],
    ['2026-12-24T09:05:00.123456', '24 Dec 2026, 09:05'],
    ['2024-02-29T12:30:00', '29 Feb 2024, 12:30'],
    // A time zone is not converted: the time is shown as the server wrote it.
    ['2026-12-24T23:30:00+05:30', '24 Dec 2026, 23:30'],
    ['2026-12-24T23:30:00Z', '24 Dec 2026, 23:30'],
  ])('%s -> %s', (value, shown) => {
    expect(formatDateTime(value)).toBe(shown)
  })

  it.each([
    '2026-12-24T24:00:00',
    '2026-12-24T23:60:00',
    '2026-02-30T10:00:00',
    '२०२६-१२-२४T10:00:00',
    'not a date',
  ])('shows %s as it came', (value) => {
    expect(formatDateTime(value)).toBe(value)
  })

  it.each([undefined, null, ''])('shows %s as empty text', (value) => {
    expect(formatDateTime(value)).toBe('')
  })

  it('a date without a time shows only the date', () => {
    expect(formatDateTime('2026-12-24')).toBe('24 Dec 2026')
  })
})
