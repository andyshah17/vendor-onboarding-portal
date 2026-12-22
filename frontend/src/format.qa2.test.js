// QA round 2: formatDate calendar boundaries.
import { describe, expect, it } from 'vitest'
import { formatDate } from './format'

describe('QA2 formatDate: real dates at the edges are formatted', () => {
  const real = [
    ['2000-02-29T00:00:00', '29 Feb 2000'],
    ['2024-02-29T23:59:59', '29 Feb 2024'],
    ['2400-02-29', '29 Feb 2400'],
    ['2026-02-28', '28 Feb 2026'],
    ['2026-04-30', '30 Apr 2026'],
    ['2026-06-30', '30 Jun 2026'],
    ['2026-09-30', '30 Sept 2026'],
    ['2026-11-30', '30 Nov 2026'],
    ['2026-01-31', '31 Jan 2026'],
    ['2026-12-31', '31 Dec 2026'],
    ['2026-01-01', '1 Jan 2026'],
    ['1000-01-01', '1 Jan 1000'],
    ['9999-12-31', '31 Dec 9999'],
  ]
  for (const [input, expected] of real) {
    it(`${input} -> ${expected}`, () => {
      // en-IN may write September as "Sep" or "Sept" depending on ICU.
      expect(formatDate(input).replace('Sep ', 'Sept ')).toBe(expected)
    })
  }
})

describe('QA2 formatDate: impossible dates are shown as they came', () => {
  const impossible = [
    '2026-02-29T10:00:00',
    '2100-02-29',
    '1900-02-29',
    '2026-02-30',
    '2024-02-30',
    '2026-04-31',
    '2026-06-31',
    '2026-09-31',
    '2026-11-31',
    '2026-01-32',
    '2026-12-32',
    '2026-00-10',
    '2026-13-01',
    '2026-12-00',
    '2026-99-99',
  ]
  for (const input of impossible) {
    it(`${input} unchanged`, () => {
      expect(formatDate(input)).toBe(input)
    })
  }
})

describe('QA2 formatDate: odd text', () => {
  it('Devanagari digits are not read as a date (shown as they came)', () => {
    expect(formatDate('२०२६-१२-२२')).toBe('२०२६-१२-२२')
  })

  it('one-digit month/day and a leading space are shown as they came', () => {
    expect(formatDate('2026-1-5')).toBe('2026-1-5')
    expect(formatDate(' 2026-12-22')).toBe(' 2026-12-22')
  })

  it('a year below 100 is not turned into 19xx', () => {
    // new Date(50, 5, 15) means 1950; the text says year 0050.
    expect(formatDate('0050-06-15')).not.toContain('1950')
    expect(formatDate('0000-02-29')).not.toContain('1900')
  })
})
