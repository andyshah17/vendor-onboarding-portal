// QA tests for format.js and choices.js.
import { describe, expect, it } from 'vitest'
import { CATEGORIES, STATUSES, pickChoice } from './choices'
import { countVendors, formatDate } from './format'

describe('QA formatDate', () => {
  it('handles undefined, empty string and a number without throwing', () => {
    expect(formatDate(undefined)).toBe('')
    expect(formatDate('')).toBe('')
    expect(() => formatDate(20261222)).not.toThrow()
  })

  it('accepts a date-only string and one with a time-zone suffix', () => {
    expect(formatDate('2026-12-22')).toBe('22 Dec 2026')
    expect(formatDate('2026-12-31T23:59:59Z')).toBe('31 Dec 2026')
    expect(formatDate('2026-01-01T00:00:00+05:30')).toBe('1 Jan 2026')
  })

  it('handles a leap day', () => {
    expect(formatDate('2028-02-29T12:00:00')).toBe('29 Feb 2028')
  })

  it('an impossible date is shown as it came, not rolled into another month', () => {
    // format.js promises: "Anything unexpected is shown as it came."
    expect(formatDate('2026-02-30T10:00:00')).toBe('2026-02-30T10:00:00')
    expect(formatDate('2026-13-01T10:00:00')).toBe('2026-13-01T10:00:00')
  })
})

describe('QA countVendors', () => {
  it('large totals', () => {
    expect(countVendors(10)).toBe('10 vendors')
    expect(countVendors(100000)).toBe('100000 vendors')
  })
})

describe('QA pickChoice', () => {
  it('matches every official value in any case', () => {
    for (const c of CATEGORIES) {
      expect(pickChoice(c.toUpperCase(), CATEGORIES)).toBe(c)
      expect(pickChoice(c.toLowerCase(), CATEGORIES)).toBe(c)
    }
    expect(pickChoice('aCtIvE', STATUSES)).toBe('Active')
    expect(pickChoice('INACTIVE', STATUSES)).toBe('Inactive')
  })

  it('does not match partial or padded-inside values', () => {
    expect(pickChoice('Act', STATUSES)).toBe('')
    expect(pickChoice('In active', STATUSES)).toBe('')
    expect(pickChoice('I T', CATEGORIES)).toBe('')
  })

  it('null and undefined give ""', () => {
    expect(pickChoice(null, CATEGORIES)).toBe('')
    expect(pickChoice(undefined, STATUSES)).toBe('')
  })
})
