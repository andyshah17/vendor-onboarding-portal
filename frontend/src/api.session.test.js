// Tests for signing in and out in api.js (T8c): the cookie is sent on
// every call, login / logout / getMe, and the "session ended" signal.
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  BAD_ANSWER_ERROR,
  NETWORK_ERROR,
  SIGN_IN_ERROR,
  createVendor,
  deleteVendor,
  getMe,
  getVendor,
  listAuditLog,
  listVendors,
  login,
  logout,
  onSignedOut,
  updateVendor,
} from './api'
import { jsonResponse, listPage, mockFetch, vendor } from './test/fetchMock'

// A 204 with no body, as POST /logout and DELETE /vendors/{id} answer.
function noContentResponse() {
  return { ok: true, status: 204, json: vi.fn(() => Promise.reject(new SyntaxError('no body'))) }
}

const signedOutAnswer = () => Promise.resolve(jsonResponse({ error: 'Please sign in.' }, 401))

describe('credentials', () => {
  it('every call asks fetch to send the sign-in cookie', async () => {
    // One answer that passes every call's shape check: a list (items), a
    // vendor (id, documents) and a user (username) at once. Delete and
    // logout do not read the body.
    const fetchMock = mockFetch(() =>
      Promise.resolve(jsonResponse({ ...vendor({ id: 5, documents: [] }), items: [], username: 'Angad' })),
    )
    await listVendors()
    await listAuditLog(1)
    await createVendor({}, {})
    await getVendor('5')
    await updateVendor('5', {}, {})
    await login('Angad', 'secret')
    await getMe()
    await deleteVendor('5')
    await logout()

    expect(fetchMock).toHaveBeenCalledTimes(9)
    for (const [, options] of fetchMock.mock.calls) {
      expect(options.credentials).toBe('include')
    }
  })
})

describe('login', () => {
  it('posts the username and password as JSON to /login', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ username: 'Angad' })))
    await login('Angad', 'secret')
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('http://localhost:8000/login')
    expect(options.method).toBe('POST')
    expect(options.headers).toEqual({ Accept: 'application/json', 'Content-Type': 'application/json' })
    expect(JSON.parse(options.body)).toEqual({ username: 'Angad', password: 'secret' })
  })

  it('resolves to the username the server sends back', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ username: 'Angad' })))
    await expect(login('angad', 'secret')).resolves.toBe('Angad')
  })

  it('a 401 throws status 401 with the server message', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Wrong username or password.' }, 401)))
    const error = await login('Angad', 'wrong').catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(401)
    expect(error.message).toBe('Wrong username or password.')
  })

  it('a 422 throws with the field messages', async () => {
    const errors = { username: 'Enter your username.', password: 'Enter your password.' }
    mockFetch(() => Promise.resolve(jsonResponse({ errors }, 422)))
    const error = await login('', '').catch((e) => e)
    expect(error.status).toBe(422)
    expect(error.fieldErrors).toEqual(errors)
  })

  it('a network failure throws the network message', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const error = await login('Angad', 'secret').catch((e) => e)
    expect(error.status).toBe(0)
    expect(error.message).toBe(NETWORK_ERROR)
  })

  it('a 200 without a username is a bad answer', async () => {
    for (const body of [{}, { username: 5 }, { username: '  ' }, null, []]) {
      mockFetch(() => Promise.resolve(jsonResponse(body)))
      const error = await login('Angad', 'secret').catch((e) => e)
      expect(error.message).toBe(BAD_ANSWER_ERROR)
    }
  })
})

describe('logout', () => {
  it('posts to /logout and resolves with nothing, without reading a body', async () => {
    const response = noContentResponse()
    const fetchMock = mockFetch(() => Promise.resolve(response))
    await expect(logout()).resolves.toBeUndefined()
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/logout')
    expect(fetchMock.mock.calls[0][1].method).toBe('POST')
    expect(response.json).not.toHaveBeenCalled()
  })

  it('a network failure throws the network message', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const error = await logout().catch((e) => e)
    expect(error.message).toBe(NETWORK_ERROR)
  })
})

describe('getMe', () => {
  it('asks GET /me and resolves to the username', async () => {
    const fetchMock = mockFetch(() => Promise.resolve(jsonResponse({ username: 'Angad' })))
    await expect(getMe()).resolves.toBe('Angad')
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8000/me')
  })

  it('resolves to null on a 401 (nobody signed in)', async () => {
    mockFetch(signedOutAnswer)
    await expect(getMe()).resolves.toBeNull()
  })

  it('throws on a network failure, since then we do not know', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const error = await getMe().catch((e) => e)
    expect(error.message).toBe(NETWORK_ERROR)
  })

  it('throws on a 500', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({}, 500)))
    const error = await getMe().catch((e) => e)
    expect(error.status).toBe(500)
  })

  it('a 200 without a username is a bad answer', async () => {
    mockFetch(() => Promise.resolve(jsonResponse(listPage([]))))
    const error = await getMe().catch((e) => e)
    expect(error.message).toBe(BAD_ANSWER_ERROR)
  })
})

describe('onSignedOut', () => {
  // Each test adds its listener; remove it afterwards so tests stay apart.
  let stopListening = () => {}
  afterEach(() => stopListening())

  function listen() {
    const listener = vi.fn()
    stopListening = onSignedOut(listener)
    return listener
  }

  it('fires on a 401 from a normal call, which still throws its 401 error', async () => {
    const listener = listen()
    mockFetch(signedOutAnswer)
    const error = await listVendors().catch((e) => e)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(401)
    expect(error.message).toBe('Please sign in.')
  })

  it('fires on a 401 from create, edit, delete, detail and the audit log', async () => {
    const listener = listen()
    mockFetch(signedOutAnswer)
    await createVendor({}, {}).catch(() => {})
    await updateVendor('5', {}, {}).catch(() => {})
    await deleteVendor('5').catch(() => {})
    await getVendor('5').catch(() => {})
    await listAuditLog(1).catch(() => {})
    expect(listener).toHaveBeenCalledTimes(5)
  })

  it('does not fire on a 401 from /login (a wrong password)', async () => {
    const listener = listen()
    mockFetch(() => Promise.resolve(jsonResponse({ error: 'Wrong username or password.' }, 401)))
    await login('Angad', 'wrong').catch(() => {})
    expect(listener).not.toHaveBeenCalled()
  })

  it('does not fire on a 401 from /me (simply not signed in)', async () => {
    const listener = listen()
    mockFetch(signedOutAnswer)
    await getMe()
    expect(listener).not.toHaveBeenCalled()
  })

  it('does not fire on other errors', async () => {
    const listener = listen()
    for (const status of [404, 422, 500]) {
      mockFetch(() => Promise.resolve(jsonResponse({}, status)))
      await listVendors().catch(() => {})
    }
    expect(listener).not.toHaveBeenCalled()
  })

  it('stops calling a listener once it is removed', async () => {
    const listener = listen()
    stopListening()
    mockFetch(signedOutAnswer)
    await listVendors().catch(() => {})
    expect(listener).not.toHaveBeenCalled()
  })

  it('a 401 without a message in the body uses "Please sign in."', async () => {
    listen()
    mockFetch(() => Promise.resolve(jsonResponse(null, 401)))
    const error = await listVendors().catch((e) => e)
    expect(error.message).toBe(SIGN_IN_ERROR)
  })
})
