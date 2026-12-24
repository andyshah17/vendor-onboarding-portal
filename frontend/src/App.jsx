import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import ErrorBoundary from './ErrorBoundary'
import AuditLogPage from './pages/AuditLogPage'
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

export default function App() {
  return (
    <>
      <header className="site-header">
        {/* Link changes the URL without reloading the whole page. */}
        <Link to="/vendors" className="site-title">
          Vendor Onboarding Portal
        </Link>
        <SiteNav />
      </header>
      <main className="site-main">
        <AppRoutes />
      </main>
    </>
  )
}
