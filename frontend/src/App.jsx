import { Link, Navigate, Route, Routes } from 'react-router-dom'
import VendorListPage from './pages/VendorListPage'
import { NewVendorPlaceholder, NotFoundPage, VendorDetailPlaceholder } from './pages/Placeholders'

// Routes picks which page to show from the URL; each Route pairs a path
// with a component. React Router ranks a fixed path like "/vendors/new"
// above "/vendors/:id", so "new" is never read as a vendor id.
// Kept apart from the router itself (see main.jsx) so tests can render
// these routes inside a MemoryRouter with any starting URL.
export function AppRoutes() {
  return (
    <Routes>
      {/* replace: "/" leaves no history entry, so Back does not bounce. */}
      <Route path="/" element={<Navigate to="/vendors" replace />} />
      <Route path="/vendors" element={<VendorListPage />} />
      <Route path="/vendors/new" element={<NewVendorPlaceholder />} />
      <Route path="/vendors/:id" element={<VendorDetailPlaceholder />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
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
      </header>
      <main className="site-main">
        <AppRoutes />
      </main>
    </>
  )
}
