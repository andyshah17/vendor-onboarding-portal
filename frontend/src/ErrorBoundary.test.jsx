import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import ErrorBoundary from './ErrorBoundary'

// Throws while rendering, but only on /broken, so the test can check that
// moving to another page clears the error.
function Page() {
  const location = useLocation()
  if (location.pathname === '/broken') throw new Error('render failed')
  return <p>Page is fine</p>
}

function renderAt(url) {
  // Wraps the boundary like AppRoutes does: the reset key is the location.
  function Shell() {
    const location = useLocation()
    return (
      <ErrorBoundary resetKey={location.key}>
        <Routes>
          <Route path="*" element={<Page />} />
        </Routes>
      </ErrorBoundary>
    )
  }
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Shell />
    </MemoryRouter>,
  )
}

describe('ErrorBoundary', () => {
  it('shows its children when nothing throws', () => {
    renderAt('/vendors')
    expect(screen.getByText('Page is fine')).toBeInTheDocument()
  })

  it('shows a message and a link to the list instead of a blank screen', () => {
    // React logs the caught error to the console; keep the test output clean.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderAt('/broken')
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong on this page.')
    expect(screen.getByRole('link', { name: 'Go to the vendor list' })).toHaveAttribute('href', '/vendors')
  })

  it('clears the error after following the link', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    renderAt('/broken')
    await user.click(screen.getByRole('link', { name: 'Go to the vendor list' }))
    expect(screen.getByText('Page is fine')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
