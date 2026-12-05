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
  const entry = { id: '1', item: { id: '1', name: 'Saved movie', genres: [] }, completedAt: 1 }
  const watch = () => Response.json({ progress: [], history: [], watched: [], list: [entry] })
  const fetch = vi.fn(async (url, options) => {
    if (url === '/api/vod/watch') return watch()
    if (url === '/api/vod/watch/list/1/completed?kind=movie') {
      entry.completedAt = JSON.parse(options.body).completed ? 1 : null
      return watch()
    }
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
  await act(async () => { button('See All').click() })
  const toWatch = host.querySelector('section[aria-label="To watch"]')
  const completed = host.querySelector('section[aria-label="Completed"]')
  expect(completed.querySelector('h2').textContent).toBe('Completed 1')
  expect(completed.textContent).toContain('Saved movie')
  await act(async () => { button('Back to To watch').click() })
  expect(toWatch.querySelector('h2').textContent).toBe('To watch 1')
  expect(toWatch.textContent).toContain('Saved movie')
  expect(completed.querySelector('h2').textContent).toBe('Completed 0')
  expect(completed.textContent).toContain('No completed titles yet.')
  await act(async () => { button('Mark completed').click() })
  expect(toWatch.querySelector('h2').textContent).toBe('To watch 0')
  expect(completed.textContent).toContain('Saved movie')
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

it('opens a full Home category and keeps its grid while retrying the next page', async () => {
  const first = { id: '1', kind: 'movie', type: 'vod', name: 'Preview Movie' }
  const second = { id: '2', kind: 'movie', type: 'vod', name: 'Later Movie' }
  let attempts = 0
  vi.stubGlobal('fetch', async (url) => {
    if (url === '/api/vod/home') return Response.json({ rows: [{ id: 'trendingMovies', title: 'Trending Movies' }] })
    if (url === '/api/vod/home/rows/trendingMovies') return Response.json({ items: [first] })
    if (url.endsWith('/trendingMovies?page=1')) return Response.json({ items: [first], nextPage: 2, cursor: 'first' })
    if (url.endsWith('/trendingMovies?page=2&cursor=first')) {
      if (++attempts === 1) return Response.json({ error: 'Unavailable' }, { status: 500 })
      return Response.json({ items: [second], nextPage: 3, cursor: 'second' })
    }
    if (url.endsWith('/trendingMovies?page=3&cursor=second')) return Response.json({ items: [first], nextPage: null, restarted: true })
    throw new Error('Unexpected request ' + url)
  })
  const onOpenItem = vi.fn()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const click = async (label) => {
    const button = [...host.querySelectorAll('button')].find((el) =>
      el.getAttribute('aria-label') === label || el.textContent.trim() === label)
    await act(async () => { button.click() })
  }
  await act(async () => { root.render(<HomeView onOpenItem={onOpenItem} />) })
  await click('See All Trending Movies')
  expect(host.querySelector('h1').textContent).toBe('Trending Movies')
  await click('Load more')
  expect(host.textContent).toContain('Preview Movie')
  expect(host.textContent).toContain("Couldn't load titles.")
  await click('Retry')
  expect(host.textContent).toContain('Later Movie')
  await click('Open: Later Movie')
  expect(onOpenItem).toHaveBeenCalledWith(second)
  await click('Load more')
  expect(host.textContent).toContain('Showing the first page again.')
  expect(host.textContent).not.toContain('Later Movie')
  expect(host.textContent).not.toContain('Load more')
  await click('Home')
  expect(host.querySelector('h2').textContent).toBe('Trending Movies')
  expect(host.textContent).not.toContain('Later Movie')
})

it('loads the next page of a full Home category by itself when its end comes into view', async () => {
  const pages = { 1: { items: [{ id: '1', kind: 'movie', type: 'vod', name: 'First Movie' }], nextPage: 2, cursor: 'a' },
    2: { items: [{ id: '2', kind: 'movie', type: 'vod', name: 'Second Movie' }], nextPage: null } }
  const watchers = []
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) { this.callback = callback; this.live = true; watchers.push(this) }
    observe() {}
    disconnect() { this.live = false }
  })
  vi.stubGlobal('fetch', async (url) => {
    if (url === '/api/vod/home') return Response.json({ rows: [{ id: 'trendingMovies', title: 'Trending Movies' }] })
    if (url === '/api/vod/home/rows/trendingMovies') return Response.json(pages[1])
    const page = /page=(\d)/.exec(url)?.[1]
    if (page && url.includes('/trendingMovies?')) return Response.json(pages[page])
    throw new Error('Unexpected request ' + url)
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root.render(<HomeView onOpenItem={() => {}} />) })
  await act(async () => { [...host.querySelectorAll('button')].find((el) => el.getAttribute('aria-label') === 'See All Trending Movies').click() })
  expect(host.textContent).toContain('First Movie')
  expect(host.textContent).not.toContain('Load more')
  expect(host.textContent).not.toContain('Second Movie')
  // The end of the grid scrolls into view: the next page arrives without a click.
  await act(async () => { watchers.filter((w) => w.live).forEach((w) => w.callback([{ isIntersecting: true }])) })
  expect(host.textContent).toContain('Second Movie')
})

it.each(['3', 'inline'])('queues a movie and downloads from season %s', async (seasonId) => {
  const queued = []
  const movie = { id: '1', kind: 'movie', name: 'Movie', cmd: 'movie' }
  const show = { id: '2', kind: 'series', name: 'Show', cmd: 'show' }
  const season = { id: seasonId, name: 'Season 1' }
  const episodes = [
    { episodeId: '4', seriesNumber: '1', name: 'Episode 1' },
    { episodeId: '5', seriesNumber: '2', name: 'Episode 2' },
  ]
  vi.stubGlobal('fetch', async (url, options) => {
    if (url === '/api/vod/watch') return Response.json({ progress: [], history: [], watched: [] })
    if (url === '/api/vod/home') return Response.json({ rows: [{ id: 'recommended', title: 'Recommended for You' }] })
    if (url === '/api/vod/home/rows/recommended') return Response.json({ items: [movie, show] })
    if (url === '/api/vod/seasons/2') return Response.json({ seasons: [season] })
    if (url === `/api/vod/episodes/2/${seasonId}`) return Response.json({ episodes })
    if (url === '/api/downloads') {
      queued.push(JSON.parse(options.body).items)
      return Response.json({ success: true })
    }
    throw new Error('Unexpected request ' + url)
  })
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

  await act(async () => { host.querySelector('button[aria-label="Download to server"]').click() })
  expect(queued).toEqual([[{ videoId: '1', cmd: 'movie', series: 0, title: 'Movie' }]])

  await act(async () => { host.querySelector('button[aria-label="Choose episodes to download"]').click() })
  expect(queued).toHaveLength(1)
  const seasonButton = [...document.body.querySelectorAll('button')].find(el => el.textContent.trim() === 'Season 1')
  await act(async () => { seasonButton.click() })
  await act(async () => { document.body.querySelector('button[aria-label="Download Episode 2 to server"]').click() })
  const downloadSeason = [...document.body.querySelectorAll('button')].find(el => el.textContent.trim() === 'Download whole season')
  await act(async () => { downloadSeason.click() })

  const pilot = { videoId: '2', cmd: 'show', series: '1', seasonId, episodeId: '4', title: 'Episode 1', seriesTitle: 'Show' }
  const secondEpisode = { ...pilot, series: '2', episodeId: '5', title: 'Episode 2' }
  expect(queued.slice(1)).toEqual([[secondEpisode], [pilot, secondEpisode]])
})

it('lists the categories A-Z with All on top', async () => {
  const fetch = vi.fn(async (url) => {
    if (url.startsWith('/api/vod/categories')) return Response.json({ categories: [
      { id: '3', title: 'ZEE5 HINDI MOVIES' },
      { id: '1', title: 'NETFLIX ENGLISH MOVIES' },
      { id: '*', title: 'All' },
      { id: '2', title: 'ENGLISH LATEST MOVIES' },
    ] })
    if (url === '/api/vod/home') return Response.json({ rows: [] })
    return Response.json({ items: [], total: 0, categories: [] })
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
  await act(async () => { [...host.querySelectorAll('button')].find(el => el.textContent.trim() === 'Movies').click() })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  const names = [...host.querySelectorAll('button')].map(el => el.textContent.trim())
    .filter(t => ['All', 'ZEE5 HINDI MOVIES', 'NETFLIX ENGLISH MOVIES', 'ENGLISH LATEST MOVIES'].includes(t))
  expect([...new Set(names)]).toEqual(['All', 'ENGLISH LATEST MOVIES', 'NETFLIX ENGLISH MOVIES', 'ZEE5 HINDI MOVIES'])
})

it('comes back from the player to the details of the title that was playing', async () => {
  const fetch = vi.fn(async (url) => {
    if (url.startsWith('/api/vod/categories')) return Response.json({ categories: [{ id: '*', title: 'All' }, { id: '5', title: 'ANIME' }] })
    if (url === '/api/vod/home') return Response.json({ rows: [] })
    return Response.json({ items: [], total: 0, categories: [], details: null })
  })
  vi.stubGlobal('fetch', fetch)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const show = { id: '77', name: 'A Certain Show', cmd: '', screenshotUrl: '', genres: [], isSeries: true }
  await act(async () => {
    root.render(
      <AppContext.Provider value={{ viewer: { id: 'v' }, disabledLanguages: new Set(), showAdult: false }}>
        <MemoryRouter initialEntries={[{ pathname: '/vod', state: { vodPlace: { item: show, categoryId: '5' } } }]}><VodPage /></MemoryRouter>
      </AppContext.Provider>,
    )
  })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  const dialog = host.querySelector('[role="dialog"]')
  expect(dialog).not.toBeNull()
  expect(dialog.getAttribute('aria-label')).toBe('A Certain Show')
})

it('adds a Home tile to My List from its top-left corner', async () => {
  const movie = { id: 'home-1', kind: 'movie', type: 'vod', name: 'Home Movie', cmd: 'movie' }
  const added = []
  vi.stubGlobal('fetch', async (url, options) => {
    if (url === '/api/vod/home') return Response.json({ rows: [{ id: 'recommended', title: 'Recommended for You' }] })
    if (url === '/api/vod/home/rows/recommended') return Response.json({ items: [movie] })
    if (url === '/api/vod/watch/list') {
      added.push(JSON.parse(options.body))
      return Response.json({ progress: [], history: [], watched: [], list: [{ id: movie.id, item: movie, addedAt: 1, completedAt: null }] })
    }
    if (url === `/api/vod/watch/list/${movie.id}?kind=movie`) return Response.json({ progress: [], history: [], watched: [], list: [] })
    throw new Error('Unexpected request ' + url)
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root.render(<HomeView onOpenItem={() => {}} />) })

  const bookmark = host.querySelector('[aria-label="Add to My List"]')
  expect(bookmark).not.toBeNull()
  expect(bookmark.className).toContain('left-1.5')
  await act(async () => { bookmark.click() })
  expect(added).toEqual([movie])
  expect(host.querySelector('[aria-label="Remove from My List"]')).not.toBeNull()

  // Take it off again: later tests share this module's watch state.
  await act(async () => { host.querySelector('[aria-label="Remove from My List"]').click() })
})

it('refreshes a completed category and reorders it when metadata changes', async () => {
  let listing = { items: [
    { id: '1', name: 'Low', year: '2010', genres: [], rating: 5, country: 'Japan', isSeries: false, durationMin: 100 },
    { id: '2', name: 'High', year: '2012', genres: ['Animation'], rating: 9, country: 'Japan', isSeries: false, durationMin: 90 },
  ], loaded: 2, total: 2, complete: true }
  let status = { configured: true, running: true, total: 1, done: 0, revision: 0 }
  const fetch = vi.fn(async (url) => {
    if (url.startsWith('/api/vod/categories')) return Response.json({ categories: [{ id: '5', title: 'ANIME' }] })
    if (url.startsWith('/api/vod/listing')) return Response.json(listing)
    if (url.startsWith('/api/vod/meta/status')) return Response.json(status)
    if (url === '/api/vod/home') return Response.json({ rows: [] })
    return Response.json({ items: [], totalItems: 0, totalPages: 1 })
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
  await act(async () => { [...host.querySelectorAll('button')].find(el => el.textContent.trim() === 'Movies').click() })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  expect(fetch.mock.calls.some(([url]) => url.startsWith('/api/vod/listing'))).toBe(false)

  const sort = host.querySelector('select[aria-label="Sort titles"]')
  const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
  vi.useFakeTimers()
  await act(async () => { setValue.call(sort, 'rating'); sort.dispatchEvent(new Event('change', { bubbles: true })) })
  const names = () => [...host.querySelectorAll('p')].map(el => el.textContent.trim()).filter(t => t === 'High' || t === 'Low')
  expect(fetch.mock.calls.some(([url]) => url.startsWith('/api/vod/listing'))).toBe(true)
  expect(names()).toEqual(['High', 'Low'])
  for (const label of ['Country', 'Genre', 'Length']) expect(host.querySelector(`select[aria-label="${label}"]`)).not.toBeNull()

  status = { ...status, running: false, done: 1, revision: 1 }
  listing = { ...listing, items: [{ ...listing.items[0], rating: 9.5, genres: ['Action'], country: 'Canada' }, listing.items[1]] }
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
  expect(names()).toEqual(['Low', 'High'])
  expect(host.querySelector('select[aria-label="Country"]').textContent).toContain('Canada')
  expect(host.querySelector('select[aria-label="Genre"]').textContent).toContain('Action')
})
