import { describe, expect, it } from 'vitest'
import { DEFAULT_PAGE, loginPathFor, safeNextPath } from './nextPath'

describe('safeNextPath', () => {
  it('keeps a path inside the app, with its search', () => {
    expect(safeNextPath('/vendors/5')).toBe('/vendors/5')
    expect(safeNextPath('/vendors?page=2&search=acme')).toBe('/vendors?page=2&search=acme')
    expect(safeNextPath('/audit-log')).toBe('/audit-log')
  })

  it('goes to the vendor list when there is no next', () => {
    expect(DEFAULT_PAGE).toBe('/vendors')
    expect(safeNextPath(null)).toBe('/vendors')
    expect(safeNextPath(undefined)).toBe('/vendors')
    expect(safeNextPath('')).toBe('/vendors')
  })

  it('refuses "//", which browsers read as another site', () => {
    expect(safeNextPath('//evil.example')).toBe('/vendors')
    expect(safeNextPath('//evil.example/vendors')).toBe('/vendors')
  })

  it('refuses "/\\", which browsers also read as another site', () => {
    expect(safeNextPath('/\\evil')).toBe('/vendors')
    expect(safeNextPath('/\\/evil.example')).toBe('/vendors')
  })

  it('refuses a full address to another site', () => {
    expect(safeNextPath('https://evil.example')).toBe('/vendors')
    expect(safeNextPath('http://evil.example/vendors')).toBe('/vendors')
  })

  it('refuses javascript: and other non-path values', () => {
    expect(safeNextPath('javascript:alert(1)')).toBe('/vendors')
    expect(safeNextPath('vendors/5')).toBe('/vendors')
    expect(safeNextPath(' /vendors')).toBe('/vendors')
  })

  it('refuses a backslash or a tab or newline anywhere, which browsers may drop or turn into "/"', () => {
    expect(safeNextPath('/\t/evil.example')).toBe('/vendors')
    expect(safeNextPath('/\n/evil.example')).toBe('/vendors')
    expect(safeNextPath('/vendors\\..\\x')).toBe('/vendors')
  })
})

describe('loginPathFor', () => {
  it('puts the path and search in next, encoded', () => {
    expect(loginPathFor({ pathname: '/vendors', search: '?page=2&search=a b' })).toBe(
      '/login?next=%2Fvendors%3Fpage%3D2%26search%3Da+b',
    )
  })

  it('works for a path with no search', () => {
    expect(loginPathFor({ pathname: '/audit-log', search: '' })).toBe('/login?next=%2Faudit-log')
  })
})
