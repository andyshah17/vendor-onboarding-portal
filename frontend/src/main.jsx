import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.jsx'

// BrowserRouter keeps the app in sync with the address bar, so Back,
// Forward and refresh work like on a normal website.
// StrictMode runs extra checks in development only (for example it runs
// each effect twice, to catch effects that forget to clean up).
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
