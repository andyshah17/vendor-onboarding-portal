// QA (T8c round 2): the sign-in page's username character rule gives the
// same verdict as the server's (backend/app/auth.py username_characters_ok:
// USERNAME_RE.fullmatch(username.strip())).
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { jsonResponse, mockFetch } from '../test/fetchMock'
import LoginPage, { USERNAME_CHARACTERS } from './LoginPage'

// Each name with the server's verdict, worked out by hand from the
// Python rule above (and checked against it with python -c).
// Edge left out on purpose: \x1c-\x1f at the ends, which Python's strip()
// removes and JavaScript's trim() keeps (accepted; the server decides).
const NAMES = [
  ['admin1', true],
  ['a.b_c-1', true],
  ['A', true],
  ['  angad  ', true],
  ['angad\n', true],
  ['\tangad', true],
  ['\u00e1dmin1', false], // accent
  ['admin\u0967', false], // Devanagari digit one
  ['admin\u0661', false], // Arabic-Indic digit one
  ['\u212Aelvin', false], // Kelvin sign, looks like K
  ['\u0130stanbul', false], // dotted capital I
  ['an gad', false],
  ['angad@site', false],
  ['<b>a</b>', false],
  ['angad\u{1F600}', false], // emoji
  ['angad\u200b', false], // zero-width space (not trimmed by either)
  ['angad/..', false],
  ["angad'--", false],
]

const sendsTo = (fetchMock, end) => fetchMock.mock.calls.filter(([url]) => url.endsWith(end)).length

describe('QA LoginPage username characters', () => {
  it.each(NAMES)('%j allowed: %s, as on the server', async (name, allowed) => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ error: 'Wrong username or password.' }, 401)))
    render(<LoginPage onSignedIn={vi.fn()} />)
    // Pasted, not typed: userEvent.type reads "{" and "[" as key names and
    // cannot type a tab or newline into the field as text.
    const username = screen.getByLabelText('Username')
    username.focus()
    await userEvent.paste(name)
    await userEvent.type(screen.getByLabelText('Password'), 'secret12')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    if (allowed) {
      expect(await screen.findByRole('alert')).toHaveTextContent('Wrong username or password.')
      expect(screen.queryByText(USERNAME_CHARACTERS)).toBeNull()
      expect(sendsTo(fetchMock, '/login')).toBe(1)
    } else {
      expect(screen.getByText(USERNAME_CHARACTERS)).toBeInTheDocument()
      expect(username).toHaveAttribute('aria-invalid', 'true')
      expect(sendsTo(fetchMock, '/login')).toBe(0)
    }
  })

  it('uses the exact server message', () => {
    expect(USERNAME_CHARACTERS).toBe('Username can only contain letters, digits, dot, underscore or dash.')
  })
})
