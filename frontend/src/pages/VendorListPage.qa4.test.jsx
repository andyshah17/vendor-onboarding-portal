// QA round 2 (T6b): the list page after the 422 decisions (commits
// 334fef3, a7f72e7, 8789e93). A 422 with no usable message says the
// request was rejected; blank messages are not listed.
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppRoutes } from '../App'
import { jsonResponse, mockFetch } from '../test/fetchMock'

const REJECTED = 'The server rejected the request. Please try again.'

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

describe('QA list page: 422 with nothing usable', () => {
  it.each([
    ['empty errors map', () => jsonResponse({ errors: {} }, 422)],
    ['no errors key', () => jsonResponse({ detail: 'nope' }, 422)],
    ['errors is a list', () => jsonResponse({ errors: ['Bad page.'] }, 422)],
    ['only non-text messages', () => jsonResponse({ errors: { page: ['Bad page.'] } }, 422)],
    ['only empty / whitespace messages', () => jsonResponse({ errors: { page: '', category: ' \n\u00a0' } }, 422)],
    ['non-JSON body', () => ({ ok: false, status: 422, json: () => Promise.reject(new SyntaxError('<html>')) })],
  ])('%s -> "%s" shown, no list of messages', async (_name, answer) => {
    mockFetch(() => Promise.resolve(answer()))
    renderAt('/vendors?page=abc')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(REJECTED)
    expect(alert).not.toHaveTextContent('highlighted')
    expect(within(alert).queryByRole('listitem')).toBeNull()
  })

  it('blank messages are dropped and a real one is still listed', async () => {
    mockFetch(() => Promise.resolve(jsonResponse({ errors: { page: 'Bad page.', category: '   ', status: '' } }, 422)))
    renderAt('/vendors?page=abc')
    const alert = await screen.findByRole('alert')
    expect(within(alert).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Bad page.'])
    expect(alert).not.toHaveTextContent(REJECTED)
  })
})
