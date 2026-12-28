import { useEffect, useState } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { getMe, logout, onSignedOut } from './api'
import ErrorBoundary from './ErrorBoundary'
import { loginPathFor, safeNextPath } from './nextPath'
import AuditLogPage from './pages/AuditLogPage'
import LoginPage from './pages/LoginPage'
import VendorCreatePage from './pages/VendorCreatePage'
import VendorDetailPage from './pages/VendorDetailPage'
import VendorEditPage from './pages/VendorEditPage'
import VendorListPage from './pages/VendorListPage'
import { NotFoundPage } from './pages/Placeholders'

// Routes picks which page to show from the URL; each Route pairs a path
// with a component. React Router ranks a fixed path like "/vendors/new"
// above "/vendors/:id", so "new" is never read as a vendor id.
// Kept apart from the router itself (see main.jsx) so tests can render
// these routes inside a MemoryRouter with any starting URL.
// The ErrorBoundary sits inside AppRoutes (not around it in App) so the
// tests, which render AppRoutes, are covered by it too. The header stays
// on screen when a page crashes.
export function AppRoutes() {
  const location = useLocation()
  return (
    <ErrorBoundary resetKey={location.key}>
      <Routes>
        {/* replace: "/" leaves no history entry, so Back does not bounce. */}
        <Route path="/" element={<Navigate to="/vendors" replace />} />
        <Route path="/vendors" element={<VendorListPage />} />
        <Route path="/vendors/new" element={<VendorCreatePage />} />
        <Route path="/vendors/:id" element={<VendorDetailPage />} />
        <Route path="/vendors/:id/edit" element={<VendorEditPage />} />
        <Route path="/audit-log" element={<AuditLogPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </ErrorBoundary>
  )
}

// The links to the app's two sections. NavLink is a Link that knows
// when it points at the current page: it then adds the "active" class
// and aria-current="page" (which screen readers announce), so the CSS
// can mark it. "/vendors" stays marked on /vendors/new, /vendors/12 and
// so on, since those are all part of the vendors section.
export function SiteNav() {
  return (
    <nav className="site-nav" aria-label="Main">
      <NavLink to="/vendors">Vendors</NavLink>
      <NavLink to="/audit-log">Audit log</NavLink>
    </nav>
  )
}

// What App knows about the session, one of:
//   {state: 'checking'}                   asking GET /me on start
//   {state: 'unknown', message}           /me failed (server down...)
//   {state: 'signedIn', username}
//   {state: 'signedOut', reason}          reason: 'start' (nobody was
//        signed in), 'logout' (the Log out button) or 'expired' (a
//        request answered 401 mid-use)
// One object instead of several flags, so impossible mixes such as
// "signed in, and also signed out because it expired" cannot happen.
const CHECKING = { state: 'checking' }

/**
 * The whole app: the header, and either the sign-in page or the routes.
 *
 * Signing in is handled here, not in AppRoutes, so the page tests (which
 * render AppRoutes alone) do not need a signed-in admin.
 *   - On start it asks the server who is signed in (the cookie is HttpOnly,
 *     so the page cannot look at it itself).
 *   - Signed out, every address shows the sign-in page at
 *     /login?next=<the address>, and comes back there after signing in.
 *   - Signed in, /login moves on to that "next" address (or the list).
 */
export default function App() {
  const location = useLocation()
  const [session, setSession] = useState(CHECKING)
  // Bumped by "Try again" when /me failed, to ask once more.
  const [checkCount, setCheckCount] = useState(0)

  useEffect(() => {
    // `ignore`: if this effect is cleaned up before the answer comes
    // (StrictMode runs effects twice in development), the late answer
    // is dropped.
    let ignore = false
    getMe()
      .then((username) => {
        if (ignore) return
        setSession(username ? { state: 'signedIn', username } : { state: 'signedOut', reason: 'start' })
      })
      .catch((error) => {
        if (!ignore) setSession({ state: 'unknown', message: error.message })
      })
    return () => {
      ignore = true
    }
  }, [checkCount])

  // api.js calls this when any request answers 401: the 8-hour session
  // ran out, or the admin signed out in another tab. Only a signed-in
  // session can "end"; a late 401 after Log out changes nothing.
  useEffect(() => {
    return onSignedOut(() => {
      setSession((current) => (current.state === 'signedIn' ? { state: 'signedOut', reason: 'expired' } : current))
    })
  }, [])

  function handleSignedIn(username) {
    // No navigate() here: with a username set, SessionGate leaves /login
    // for the "next" page by itself. Keeping every redirect in that one
    // place means two of them can never race each other.
    setSession({ state: 'signedIn', username })
  }

  function handleTryAgain() {
    setSession(CHECKING)
    setCheckCount((count) => count + 1)
  }

  async function handleLogout() {
    try {
      await logout()
    } catch {
      // Go to the sign-in page anyway: the admin asked to leave, and
      // staying put would look like the button did nothing. If the
      // server could not be reached, its session stays valid until it
      // runs out (8 hours); the next start may then find them signed in.
    }
    setSession({ state: 'signedOut', reason: 'logout' })
  }

  const signedIn = session.state === 'signedIn'
  const onLoginPage = location.pathname === '/login'

  return (
    <>
      <header className="site-header">
        {/* Link changes the URL without reloading the whole page. */}
        <Link to="/vendors" className="site-title">
          Vendor Onboarding Portal
        </Link>
        {/* The sections and the name only once someone is signed in. */}
        {signedIn && !onLoginPage && (
          <>
            <SiteNav />
            <SignedInAs username={session.username} onLogout={handleLogout} />
          </>
        )}
      </header>
      <main className="site-main">
        <SessionGate
          session={session}
          onSignedIn={handleSignedIn}
          onTryAgain={handleTryAgain}
        />
      </main>
    </>
  )
}

// What goes under the header, for this session and address.
// Every redirect uses `replace`, so Back never lands on an address that
// would only send the admin on again.
function SessionGate({ session, onSignedIn, onTryAgain }) {
  const location = useLocation()
  const onLoginPage = location.pathname === '/login'

  if (session.state === 'checking') {
    return <p className="status-message">Loading…</p>
  }

  if (session.state === 'unknown') {
    return (
      <div className="error-box" role="alert">
        <p>{session.message}</p>
        <button type="button" className="button" onClick={onTryAgain}>
          Try again
        </button>
      </div>
    )
  }

  if (session.state === 'signedIn') {
    if (onLoginPage) {
      const next = new URLSearchParams(location.search).get('next')
      return <Navigate to={safeNextPath(next)} replace />
    }
    return <AppRoutes />
  }

  // Signed out.
  if (onLoginPage) {
    return <LoginPage onSignedIn={onSignedIn} sessionEnded={session.reason === 'expired'} />
  }
  // After Log out, the plain sign-in page: being sent back to the page
  // just left would be odd. Otherwise remember where the admin was.
  return <Navigate to={session.reason === 'logout' ? '/login' : loginPathFor(location)} replace />
}

// "Signed in as Angad" and the Log out button, at the right of the header.
function SignedInAs({ username, onLogout }) {
  const [leaving, setLeaving] = useState(false)

  async function handleClick() {
    // Disabled while waiting, so a second click cannot send a second
    // request. No reset afterwards: App swaps this out for the sign-in page.
    setLeaving(true)
    await onLogout()
  }

  return (
    <div className="signed-in">
      <span>Signed in as {username}</span>
      <button type="button" className="button" onClick={handleClick} disabled={leaving}>
        {leaving ? 'Logging out…' : 'Log out'}
      </button>
    </div>
  )
}
