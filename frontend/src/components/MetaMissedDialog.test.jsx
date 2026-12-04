// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import MetaMissedDialog from './MetaMissedDialog'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

async function mount(resolved, onChanged = () => {}) {
  const titles = [{ key: 'movie|a|', name: 'Alpha', year: 2001, kind: 'movie', hint: null }, { key: 'series|b|', name: 'Beta', year: '', kind: 'series', hint: null }]
  const fetch = vi.fn(async (url, options) => {
    if (url === '/api/vod/meta/missed' && options?.method === 'POST') return Response.json(resolved)
    return Response.json({ titles })
  })
  vi.stubGlobal('fetch', fetch)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<MetaMissedDialog onClose={() => {}} onChanged={onChanged} />))
  return fetch
}

const type = async (el, value) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  await act(async () => { set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })) })
}

it('lists the titles with a TMDB search link, and a found one leaves the list and tells the page', async () => {
  const onChanged = vi.fn()
  const fetch = await mount({ found: true, title: 'Alpha' }, onChanged)
  expect(host.textContent).toContain('Alpha (2001)')
  expect(host.querySelector('a[href*="themoviedb.org/search/movie?query=Alpha"]')).not.toBeNull()
  await type(host.querySelector('input[aria-label="TMDB entry for Alpha"]'), 'https://www.themoviedb.org/movie/603')
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Save & look up').click())
  const [, post] = fetch.mock.calls.find(([, o]) => o?.method === 'POST')
  expect(JSON.parse(post.body)).toEqual({ key: 'movie|a|', input: 'https://www.themoviedb.org/movie/603' })
  expect(host.textContent).not.toContain('Alpha (2001)')
  expect(onChanged).toHaveBeenCalledTimes(1)
  expect(host.textContent).toContain('Beta')
})

it('says so when a title is saved but still not found', async () => {
  const onChanged = vi.fn()
  await mount({ found: false, title: '' }, onChanged)
  await type(host.querySelector('input[aria-label="TMDB entry for Beta"]'), 'Better name')
  await act(async () => [...host.querySelectorAll('button')].filter((b) => b.textContent === 'Save & look up')[1].click())
  expect(host.textContent).toContain('still not found')
  expect(onChanged).not.toHaveBeenCalled()
  expect(host.textContent).toContain('Beta')
})
