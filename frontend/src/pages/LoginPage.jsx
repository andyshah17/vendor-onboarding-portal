import { useEffect, useRef, useState } from 'react'
import { login } from '../api'

// The same check and messages as login_route in backend/app/main.py: a
// blank field is refused before sending. The server checks again.
export const USERNAME_REQUIRED = 'Enter your username.'
export const PASSWORD_REQUIRED = 'Enter your password.'
export const SESSION_ENDED_MESSAGE = 'Your session ended. Please sign in again.'

// Which characters a username may have, so the page can say so before
// sending. Copies USERNAME_RE and LOGIN_USERNAME_CHARACTERS in
// backend/app/auth.py: keep them in sync. Only plain English letters
// (A-Z, a-z), digits 0-9, dot, underscore and dash; an accent, another
// script's digit, a space inside the name, "@" or an emoji is refused.
// The length is not checked here, as on the server at sign-in: a wrong
// length simply finds no admin (the usual "Wrong username or password.").
const USERNAME_RE = /^[A-Za-z0-9._-]+$/
export const USERNAME_CHARACTERS = 'Username can only contain letters, digits, dot, underscore or dash.'

function checkLogin(username, password) {
  const errors = {}
  if (username.trim() === '') errors.username = USERNAME_REQUIRED
  else if (!USERNAME_RE.test(username.trim())) errors.username = USERNAME_CHARACTERS
  if (password.trim() === '') errors.password = PASSWORD_REQUIRED
  return errors
}

/**
 * "Sign in" at /login.
 *
 * This page only signs in. Where to go afterwards is App's job (App.jsx):
 * once it knows who is signed in, it leaves /login for the page in
 * ?next= (or the vendor list).
 *   onSignedIn(username) - called after the server accepted the password
 *   sessionEnded         - true when App sent us here because a request
 *                          answered "please sign in" mid-use
 */
export default function LoginPage({ onSignedIn, sessionEnded = false }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  // Wrong password, server down...: shown in the box above the form.
  const [pageError, setPageError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // The "session ended" note is shown until the first try to sign in.
  const [showSessionEnded, setShowSessionEnded] = useState(sessionEnded)

  // The real "one request at a time" lock: a ref changes at once, while
  // the disabled button only appears on the next render (same as the
  // vendor form pages).
  const inFlight = useRef(false)

  // False once the page is gone, so a late answer changes nothing.
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function handleSubmit(event) {
    // The browser's own submit would reload the page.
    event.preventDefault()
    if (inFlight.current) return

    setShowSessionEnded(false)
    setPageError('')
    const errors = checkLogin(username, password)
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return

    inFlight.current = true
    setSubmitting(true)
    try {
      const name = await login(username, password)
      if (mounted.current) onSignedIn(name)
    } catch (error) {
      if (!mounted.current) return
      if (error.status === 422 && Object.keys(error.fieldErrors).length > 0) {
        setFieldErrors(error.fieldErrors)
      } else {
        // 401 "Wrong username or password.", the network message, or a
        // server problem. After a wrong password the username stays (it
        // is often right) and the password is cleared for a fresh try.
        if (error.status === 401) setPassword('')
        setPageError(error.message || 'Something went wrong. Please try again.')
      }
    } finally {
      inFlight.current = false
      if (mounted.current) setSubmitting(false)
    }
  }

  return (
    <section className="login-page">
      <h1>Sign in</h1>
      {showSessionEnded && (
        <p className="login-note" role="status">
          {SESSION_ENDED_MESSAGE}
        </p>
      )}
      {pageError && (
        <div className="error-box" role="alert">
          <p>{pageError}</p>
        </div>
      )}
      {/* noValidate: our own messages, not the browser's bubbles. */}
      <form className="login-form" onSubmit={handleSubmit} noValidate>
        <LoginField
          id="login-username"
          label="Username"
          type="text"
          autoComplete="username"
          value={username}
          onChange={setUsername}
          error={fieldErrors.username}
        />
        <LoginField
          id="login-password"
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          error={fieldErrors.password}
        />
        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </div>
      </form>
    </section>
  )
}

// One labelled input with its error message under it, tied together with
// aria-describedby so a screen reader reads the message with the field.
function LoginField({ id, label, type, autoComplete, value, onChange, error }) {
  const errorId = `${id}-error`
  return (
    <div className={`form-field${error ? ' has-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type={type}
        autoComplete={autoComplete}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error && (
        <p className="field-error" id={errorId}>
          {error}
        </p>
      )}
    </div>
  )
}
