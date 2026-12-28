// QA (T8c): safeNextPath against addresses that try to leave the app,
// and loginPathFor round trips.
import { resolvePath } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PAGE, loginPathFor, safeNextPath } from './nextPath'

const APP_ORIGIN = 'http://localhost:5173'

// Tricks collected by hand from common open-redirect checklists: protocol-
// relative "//", backslashes, encoded slashes, white space and control
// characters browsers drop, look-alike Unicode slashes, and dot segments.
const TRICKS = [
  '//evil.example',
  '///evil.example',
  '/\\evil.example',
  '\\\\evil.example',
  '\\/evil.example',
  '/\t/evil.example',
  '/\r\n/evil.example',
  '/\u0000/evil.example',
  '/\u007f/evil.example',
  '%2F%2Fevil.example',
  '/%2F/evil.example',
  '/%5Cevil.example',
  '/%5C%5Cevil.example',
  '\u2215\u2215evil.example', // division slash
  '/\uFF0Fevil.example', // fullwidth solidus
  '\u3000//evil.example',
  '/..//evil.example',
  '/.//evil.example',
  '/vendors/../..//evil.example',
  'https:evil.example',
  'https://evil.example',
  'HTTPS://evil.example',
  'javascript:alert(1)',
  ' javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  '@evil.example',
  '.evil.example',
]

describe('QA safeNextPath', () => {
  it.each(TRICKS)('%j stays on this site', (next) => {
    const result = safeNextPath(next)
    // As the browser would read it...
    expect(new URL(result, APP_ORIGIN).origin).toBe(APP_ORIGIN)
    // ...and as React Router reads it before it changes the address.
    expect(resolvePath(result).pathname.startsWith('//')).toBe(false)
  })

  it.each(['%2F%2Fevil.example', '\u2215\u2215evil.example', '\\\\evil.example', '/\u0000/x', '/x\u007f'])(
    '%j is refused outright',
    (next) => {
      expect(safeNextPath(next)).toBe(DEFAULT_PAGE)
    },
  )

  it.each([123, true, {}, ['/vendors'], () => '/vendors'])('a non-text next (%s) goes to the list', (next) => {
    expect(safeNextPath(next)).toBe(DEFAULT_PAGE)
  })

  it('keeps a path with a hash, encoded characters and Unicode text', () => {
    for (const path of ['/vendors#top', '/vendors?search=caf%C3%A9', '/vendors?search=café', '/vendors/5/edit']) {
      expect(safeNextPath(path)).toBe(path)
    }
  })

  it('keeps /login itself (App then goes on to the list, see the App QA tests)', () => {
    expect(safeNextPath('/login')).toBe('/login')
  })
})

describe('QA loginPathFor round trip', () => {
  // Search values with characters that are special in a URL.
  it.each([
    { pathname: '/vendors', search: '?search=a%26b&status=Active' },
    { pathname: '/vendors', search: '?search=%23hash%3F' },
    { pathname: '/vendors', search: '?next=//evil.example' },
    { pathname: '/vendors/5/edit', search: '' },
    { pathname: '/audit-log', search: '?page=2' },
  ])('$pathname$search comes back unchanged through next', (location) => {
    const loginUrl = new URL(loginPathFor(location), APP_ORIGIN)
    expect(loginUrl.pathname).toBe('/login')
    expect([...loginUrl.searchParams.keys()]).toEqual(['next'])
    const next = loginUrl.searchParams.get('next')
    expect(safeNextPath(next)).toBe(location.pathname + location.search)
  })
})
