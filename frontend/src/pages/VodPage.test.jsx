// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AppContext } from '@/lib/appContext'
import VodPage from './VodPage'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, host
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('opens completed-only My List from its row without loading library categories', async () => {
  const fetch = vi.fn(async (url) => {
    if (url === '/api/vod/watch') return Response.json({
      progress: [], history: [], watched: [],
      list: [{ id: '1', item: { id: '1', name: 'Completed movie', genres: [] }, completedAt: 1 }],
    })
    if (url === '/api/vod/home') return Response.json({ rows: [{ id: 'mylist', title: 'My List' }, { id: 'recentlyWatched', title: 'Recently Watched' }] })
    if (url === '/api/vod/home/rows/mylist') return Response.json({ items: [] })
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
  await act(async () => { button('See all').click() })
  expect(host.textContent).toContain('Completed movie')
  await act(async () => { button('Movies').click() })
  expect(fetch.mock.calls.some(([url]) => url.startsWith('/api/vod/categories'))).toBe(true)
})
