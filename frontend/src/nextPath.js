// Where to go after signing in.
//
// When a signed-out admin opens a page, the app sends them to
// /login?next=<that page>, and back there once they sign in. But anyone
// can write a link with any "next" in it, e.g.
//   /login?next=//evil.example
// and a careless app would send the admin to that other site right after
// they signed in, where a fake page could ask for the password again.
// So "next" is only followed when it is an address inside this app.

export const DEFAULT_PAGE = '/vendors'

/**
 * `next` when it is a path inside the app, otherwise DEFAULT_PAGE.
 * Inside the app means:
 *   - it starts with "/" (so not "https://...", "javascript:..." or "")
 *   - but not "//" or "/\", which browsers read as "another site"
 *     ("//evil.example" means "https://evil.example")
 *   - and has no backslash or control character (tab, newline...) at all:
 *     browsers drop tabs and newlines from addresses and may read "\" as
 *     "/", so "/<tab>/evil.example" could still turn into "//evil.example".
 */
export function safeNextPath(next) {
  if (typeof next !== 'string') return DEFAULT_PAGE
  if (!next.startsWith('/') || next.startsWith('//')) return DEFAULT_PAGE
  if (next.includes('\\') || hasControlCharacter(next)) return DEFAULT_PAGE
  return next
}

// Character codes below 32 (tab, newline...) and 127 (delete).
function hasControlCharacter(text) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

/**
 * The sign-in address that brings the admin back to `location` (React
 * Router's location: pathname plus search, e.g. "/vendors?page=2")
 * afterwards. URLSearchParams encodes it, so "?" and "&" inside it stay
 * part of "next".
 */
export function loginPathFor(location) {
  const params = new URLSearchParams({ next: location.pathname + location.search })
  return `/login?${params}`
}
