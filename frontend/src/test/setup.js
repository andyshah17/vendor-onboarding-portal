// Loaded by Vitest before every test file (see vite.config.js).
// Adds readable DOM checks such as expect(el).toBeInTheDocument().
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Remove whatever the last test rendered, so tests start from a blank page.
afterEach(() => {
  cleanup()
})
