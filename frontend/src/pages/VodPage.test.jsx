// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AppContext } from '@/lib/appContext'
import HomeView from '@/components/vodHome/HomeView'
import VodPage from './VodPage'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, host
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

it.each([false, true])('opens completed-only My List when the row fails: %s', async (fails) => {
  let rowAttempts = 0
  const fetch = vi.fn(async (url) => {
    if (url === '/api/vod/watch') return Response.json({
      progress: [], history: [], watched: [],
      list: [{ id: '1', item: { id: '1', name: 'Completed movie', genres: [] }, completedAt: 1 }],
    })
    if (url === '/api/vod/home') return Response.json({ rows: [{ id: 'mylist', title: 'My List' }, { id: 'recentlyWatched', title: 'Recently Watched' }] })
    if (url === '/api/vod/home/rows/mylist') {
      if (fails && ++rowAttempts <= 2) return Response.json({ error: 'Unavailable' }, { status: 500 })
      return Response.json({ items: [] })
    }
    if (url.startsWith('/api/vod/categories')) return Response.json({ categories: [] })
    throw new Error('Unexpected request ' + url)
  })
  vi.stubGlobal('fetch', fetch)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root.render(
      <AppContext.Provider value={{ viewer: { id: 'v' }, disabledLanguages: new Set(), showAdult: false }}>
        <MemoryRouter><VodPage /></MemoryRouter>
      </AppContext.Provider>,
    )
  })
  const button = (text) => [...host.querySelectorAll('button')].find(el => el.textContent.trim() === text)
  expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual(['/api/vod/home', '/api/vod/home/rows/mylist', '/api/vod/watch'])
  expect(button('My List')).toBeUndefined()
  if (fails) expect(host.textContent).toContain("Couldn't load My List.")
  await act(async () => { button('See all').click() })
  expect(host.textContent).toContain('Completed movie')
  if (fails) {
    await act(async () => { host.querySelector('h1').parentElement.querySelector('button').click() })
    await act(async () => { button('Retry').click() })
    expect(rowAttempts).toBe(3)
    expect(host.textContent).not.toContain("Couldn't load My List.")
  }
  await act(async () => { button('Movies').click() })
  expect(fetch.mock.calls.some(([url]) => url.startsWith('/api/vod/categories'))).toBe(true)
})

it('shows a Home search error and retries the same query', async () => {
  vi.useFakeTimers()
  const search = vi.fn()
    .mockResolvedValueOnce(Response.json({ error: 'Unavailable' }, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ items: [] }))
  vi.stubGlobal('fetch', (url) => url === '/api/vod/home' ? Promise.resolve(Response.json({ rows: [] })) : search(url))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root.render(<HomeView search="Heat" />) })
  await act(async () => { await vi.advanceTimersByTimeAsync(300) })
  expect(host.textContent).toContain("Couldn't search Home.")
  expect(host.textContent).not.toContain('No titles match.')
  await act(async () => { host.querySelector('button').click() })
  await act(async () => { await vi.advanceTimersByTimeAsync(300) })
  expect(search.mock.calls).toEqual([['/api/vod/home/search?q=Heat'], ['/api/vod/home/search?q=Heat']])
  expect(host.textContent).toContain('No titles match.')
})
