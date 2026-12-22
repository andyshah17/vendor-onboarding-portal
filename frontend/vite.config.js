import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Vitest reads its settings from here too, so the tests build the code
  // exactly the way the app does.
  test: {
    // jsdom is a fake browser page inside Node, so components can render
    // without opening a real browser.
    environment: 'jsdom',
    // Runs before every test file: adds matchers like toBeInTheDocument().
    setupFiles: './src/test/setup.js',
    // Fresh mocks (and the real fetch back) after each test, so one test
    // cannot leak into another.
    restoreMocks: true,
    unstubGlobals: true,
  },
})
