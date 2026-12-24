import { describe, expect, it } from 'vitest'
import { pickChoice, CATEGORIES } from './choices'
import { countVendors, formatDate, formatDateTime } from './format'

describe('formatDate', () => {
  it('shows the date only, readable', () => {
    expect(formatDate('2026-12-22T10:30:15')).toBe('22 Dec 2026')
  })

  it('keeps the day for a late-night time (no time-zone shift)', () => {
    expect(formatDate('2026-01-01T23:59:59')).toBe('1 Jan 2026')
  })

  it('shows unexpected text as it came', () => {
    expect(formatDate('yesterday')).toBe('yesterday')
    expect(formatDate(null)).toBe('')
  })

  it('shows a date that does not exist as it came, instead of rolling it into the next month', () => {
    expect(formatDate('2026-02-29T10:00:00')).toBe('2026-02-29T10:00:00') // 2026 is not a leap year
    expect(formatDate('2026-04-31T10:00:00')).toBe('2026-04-31T10:00:00')
    expect(formatDate('2026-00-10T10:00:00')).toBe('2026-00-10T10:00:00')
    expect(formatDate('2026-13-01T10:00:00')).toBe('2026-13-01T10:00:00')
    expect(formatDate('2026-05-00T10:00:00')).toBe('2026-05-00T10:00:00')
  })

  it('accepts 29 February in a leap year, including the 400-year rule', () => {
    expect(formatDate('2028-02-29T10:00:00')).toBe('29 Feb 2028')
    expect(formatDate('2000-02-29T10:00:00')).toBe('29 Feb 2000')
    expect(formatDate('2100-02-29T10:00:00')).toBe('2100-02-29T10:00:00') // divisible by 100, not 400
  })

  it('shows a year below 1000 as it came (MySQL DATETIME starts at year 1000)', () => {
    expect(formatDate('0050-06-15T10:00:00')).toBe('0050-06-15T10:00:00')
    expect(formatDate('0999-12-31')).toBe('0999-12-31')
    expect(formatDate('1000-01-01')).toBe('1 Jan 1000')
  })
})

describe('countVendors', () => {
  it('uses the singular for one', () => {
    expect(countVendors(1)).toBe('1 vendor')
    expect(countVendors(0)).toBe('0 vendors')
    expect(countVendors(37)).toBe('37 vendors')
  })
})

describe('pickChoice', () => {
  it('matches ignoring case and returns the official spelling', () => {
    expect(pickChoice('it', CATEGORIES)).toBe('IT')
    expect(pickChoice(' services ', CATEGORIES)).toBe('Services')
  })

  it('returns "" for an unknown or empty value', () => {
    expect(pickChoice('Food', CATEGORIES)).toBe('')
    expect(pickChoice('', CATEGORIES)).toBe('')
  })
})

describe('formatDateTime', () => {
  it('shows the date and the hours and minutes, without seconds', () => {
    expect(formatDateTime('2026-12-24T10:15:30')).toBe('24 Dec 2026, 10:15')
  })

  it('keeps the day and the hour for a late-night time (no time-zone shift)', () => {
    expect(formatDateTime('2026-01-01T23:59:59')).toBe('1 Jan 2026, 23:59')
  })

  it('shows a date with no time as the date only', () => {
    expect(formatDateTime('2026-12-24')).toBe('24 Dec 2026')
  })

  it('shows unexpected text, a bad date or a bad time as it came', () => {
    expect(formatDateTime('yesterday')).toBe('yesterday')
    expect(formatDateTime(null)).toBe('')
    expect(formatDateTime('2026-02-30T10:00:00')).toBe('2026-02-30T10:00:00')
    expect(formatDateTime('2026-12-24T25:00:00')).toBe('2026-12-24T25:00:00')
    expect(formatDateTime('2026-12-24T10:60:00')).toBe('2026-12-24T10:60:00')
  })
})
