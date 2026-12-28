import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { NETWORK_ERROR } from '../api'
import { jsonResponse, mockFetch } from '../test/fetchMock'
import LoginPage, {
  PASSWORD_REQUIRED,
  SESSION_ENDED_MESSAGE,
  USERNAME_CHARACTERS,
  USERNAME_REQUIRED,
} from './LoginPage'

// The page needs no router: where to go after signing in is App's job.
function renderPage(props = {}) {
  const onSignedIn = vi.fn()
  render(<LoginPage onSignedIn={onSignedIn} {...props} />)
  return { onSignedIn }
}

const usernameInput = () => screen.getByLabelText('Username')
const passwordInput = () => screen.getByLabelText('Password')
const signInButton = () => screen.getByRole('button', { name: /Sign(ing)? in/ })

async function signIn(username, password) {
  if (username) await userEvent.type(usernameInput(), username)
  if (password) await userEvent.type(passwordInput(), password)
  await userEvent.click(signInButton())
}

describe('LoginPage', () => {
  it('shows the heading, both fields with their autocomplete hints, and the button', () => {
    renderPage()
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(usernameInput()).toHaveAttribute('type', 'text')
    expect(usernameInput()).toHaveAttribute('autocomplete', 'username')
    expect(passwordInput()).toHaveAttribute('type', 'password')
    expect(passwordInput()).toHaveAttribute('autocomplete', 'current-password')
    expect(signInButton()).toHaveTextContent('Sign in')
    expect(signInButton()).toBeEnabled()
  })

  it('blank fields show both messages and send nothing', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ username: 'Angad' })))
    renderPage()
    await signIn('', '')
    expect(screen.getByText(USERNAME_REQUIRED)).toBeInTheDocument()
    expect(screen.getByText(PASSWORD_REQUIRED)).toBeInTheDocument()
    expect(usernameInput()).toHaveAttribute('aria-invalid', 'true')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a password of only spaces counts as blank, as on the server', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ username: 'Angad' })))
    renderPage()
    await signIn('Angad', '   ')
    expect(screen.getByText(PASSWORD_REQUIRED)).toBeInTheDocument()
    expect(screen.queryByText(USERNAME_REQUIRED)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the allowed-characters message is the one the server sends', () => {
    expect(USERNAME_CHARACTERS).toBe('Username can only contain letters, digits, dot, underscore or dash.')
  })

  // One of each kind of character the server refuses (backend/app/auth.py).
  it.each([
    ['an accent', 'andré'],
    ['a Devanagari digit', 'admin\u0967'],
    ['a space inside', 'first last'],
    ['an @', 'angad@example.com'],
    ['an emoji', 'angad\u{1F600}'],
  ])('a username with %s shows which characters are allowed and sends nothing', async (_kind, username) => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ username: 'Angad' })))
    renderPage()
    await signIn(username, 'secret')
    expect(usernameInput()).toHaveAccessibleDescription(USERNAME_CHARACTERS)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a username of letters, digits, dot, underscore and dash is sent as typed, spaces around it included', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ username: 'first.last_1-x' })))
    const { onSignedIn } = renderPage()
    await signIn('  first.last_1-x  ', 'secret')
    expect(screen.queryByText(USERNAME_CHARACTERS)).toBeNull()
    // The server trims it, the same as the check above does.
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).username).toBe('  first.last_1-x  ')
    expect(onSignedIn).toHaveBeenCalledWith('first.last_1-x')
  })

  it("the server's 422 about the characters shows under the Username field", async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { username: USERNAME_CHARACTERS } }, 422)))
    renderPage()
    await signIn('Angad', 'secret')
    expect(usernameInput()).toHaveAccessibleDescription(USERNAME_CHARACTERS)
    expect(passwordInput()).not.toHaveAccessibleDescription()
  })

  it('on success sends the typed values and reports the name the server sent', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ username: 'Angad' })))
    const { onSignedIn } = renderPage()
    await signIn('angad', 'secret')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ username: 'angad', password: 'secret' })
    expect(onSignedIn).toHaveBeenCalledWith('Angad')
  })

  it('a 422 shows each message next to its field', async () => {
    const errors = { username: 'Enter your username.', password: 'Enter your password.' }
    mockFetch(() => Promise.resolve(jsonResponse({ errors }, 422)))
    const { onSignedIn } = renderPage()
    await signIn('Angad', 'secret')
    expect(usernameInput()).toHaveAccessibleDescription('Enter your username.')
    expect(passwordInput()).toHaveAccessibleDescription('Enter your password.')
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('a 401 shows "Wrong username or password.", keeps the username and clears the password', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Wrong username or password.' }, 401)))
    const { onSignedIn } = renderPage()
    await signIn('Angad', 'wrong')
    expect(screen.getByRole('alert')).toHaveTextContent('Wrong username or password.')
    expect(usernameInput()).toHaveValue('Angad')
    expect(passwordInput()).toHaveValue('')
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('a network error shows the usual "could not reach the server" message and keeps both fields', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    renderPage()
    await signIn('Angad', 'secret')
    expect(screen.getByRole('alert')).toHaveTextContent(NETWORK_ERROR)
    expect(usernameInput()).toHaveValue('Angad')
    expect(passwordInput()).toHaveValue('secret')
  })

  it('shows "Signing in…" and sends one request however often the button is pressed', async () => {
    // An answer that never comes, so the page stays "signing in".
    const fetchMock = mockFetch(() => new Promise(() => {}))
    renderPage()
    await userEvent.type(usernameInput(), 'Angad')
    await userEvent.type(passwordInput(), 'secret')
    await userEvent.click(signInButton())
    expect(signInButton()).toHaveTextContent('Signing in…')
    expect(signInButton()).toBeDisabled()
    // Enter in a field submits the form even with the button disabled.
    await userEvent.type(passwordInput(), '{Enter}')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('the button works again after a failed try', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Wrong username or password.' }, 401)))
    renderPage()
    await signIn('Angad', 'wrong')
    expect(signInButton()).toHaveTextContent('Sign in')
    expect(signInButton()).toBeEnabled()
  })

  it('says the session ended when sent here for that, until the next try', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Wrong username or password.' }, 401)))
    renderPage({ sessionEnded: true })
    expect(screen.getByRole('status')).toHaveTextContent(SESSION_ENDED_MESSAGE)
    await signIn('Angad', 'wrong')
    expect(screen.queryByText(SESSION_ENDED_MESSAGE)).toBeNull()
  })

  it('says nothing about a session otherwise', () => {
    renderPage()
    expect(screen.queryByText(SESSION_ENDED_MESSAGE)).toBeNull()
  })
})
