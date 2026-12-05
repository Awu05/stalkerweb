// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { AppContext } from '@/lib/appContext'
import PackagesPanel from './PackagesPanel'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
const button = (text) => [...host.querySelectorAll('button')].find((el) => el.textContent.trim() === text)
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

const list = (uk = false) => ({ packages: [
  { id: '1', name: 'RADIO', type: 'radio', optional: false, subscribed: true },
  { id: '2', name: 'ENGLISH | UK', type: 'tv', optional: true, subscribed: uk },
  { id: '3', name: 'VOD - Hindi', type: 'video', optional: true, subscribed: false },
] })

async function mount(
  changeResponse = () => Response.json({ packages: list(true).packages, changed: true }),
  priceResponse = { id: '2', price: '5.00', subscribe: true, quote: 'current-quote' },
) {
  const posts = []
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url === '/api/packages' && !options?.method) return Response.json({ ...list(), scope: 'current-session' })
    if (url === '/api/packages/2/price?scope=current-session') return Response.json(priceResponse)
    if (url === '/api/packages/2' && options?.method === 'POST') {
      posts.push(JSON.parse(options.body))
      return changeResponse()
    }
    return Response.json({})
  }))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root.render(<AppContext.Provider value={{ showAdult: false }}><PackagesPanel /></AppContext.Provider>) })
  await settle()
  return posts
}

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('groups packages and locks the ones the plan includes', async () => {
  await mount()
  expect(host.textContent).toContain('Live TV')
  expect(host.textContent).toContain('Video on demand')
  expect(host.textContent).toContain('Included')
  expect(host.textContent).toContain('1 of 3 subscribed')
})

it('shows the price and subscribes only after Confirm', async () => {
  const posts = await mount()
  await act(async () => { button('Subscribe')?.click() })
  await settle()
  expect(host.textContent).toContain('price of 5.00')
  expect(posts).toEqual([])
  await act(async () => { button('Confirm subscribe').click() })
  await settle()
  expect(posts).toEqual([{ subscribe: true, confirm: true, quote: 'current-quote' }])
  expect(host.textContent).toContain('Subscribed to ENGLISH | UK')
})

it('offers no confirmation when the price is missing', async () => {
  const posts = await mount(undefined, { price: null, subscribe: true, quote: 'current-quote' })
  await act(async () => { button('Subscribe').click() })
  expect(host.textContent).toContain('The portal did not give a valid price.')
  expect(button('Confirm subscribe')).toBeUndefined()
  expect(posts).toEqual([])
})

it('clears stale confirmations and reloads the package list', async () => {
  await mount(() => Response.json({ error: 'The connection changed.', staleQuote: true }, { status: 409 }))
  await act(async () => { button('Subscribe').click() })
  await settle()
  await act(async () => { button('Confirm subscribe').click() })
  await settle()
  expect(host.textContent).toContain('The connection changed.')
  expect(button('Confirm subscribe')).toBeUndefined()
  expect(fetch.mock.calls.filter(([url]) => url === '/api/packages')).toHaveLength(2)
})

it('cancel leaves the account alone', async () => {
  const posts = await mount()
  await act(async () => { button('Subscribe').click() })
  await settle()
  await act(async () => { button('Cancel').click() })
  expect(posts).toEqual([])
  expect(host.textContent).not.toContain('Confirm subscribe')
})

it('lists each group alphabetically', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ packages: [
    { id: '1', name: 'Zulu', type: 'tv', optional: true, subscribed: false },
    { id: '2', name: 'alpha', type: 'tv', optional: true, subscribed: false },
    { id: '3', name: 'Mid', type: 'tv', optional: true, subscribed: false },
  ] })))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root.render(<AppContext.Provider value={{ showAdult: false }}><PackagesPanel /></AppContext.Provider>) })
  await settle()
  const names = [...host.querySelectorAll('p.font-medium')].map((el) => el.textContent)
  expect(names).toEqual(['alpha', 'Mid', 'Zulu'])
})

it('leaves adult packages out unless Show Adult Content is on', async () => {
  const adult = [
    { id: '1', name: 'ENGLISH | USA', type: 'tv', optional: true, subscribed: true },
    { id: '2', name: 'LIVE- ADULT', type: 'tv', optional: true, subscribed: true },
    { id: '3', name: 'VOD- ADULT', type: 'video', optional: true, subscribed: false },
  ]
  for (const on of [false, true]) {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ packages: adult })))
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root.render(<AppContext.Provider value={{ showAdult: on }}><PackagesPanel /></AppContext.Provider>) })
    await settle()
    expect(host.textContent.includes('LIVE- ADULT')).toBe(on)
    expect(host.textContent.includes('VOD- ADULT')).toBe(on)
    expect(host.textContent).toContain(on ? '2 of 3 subscribed' : '1 of 1 subscribed')
    if (!on) { act(() => root.unmount()); host.remove() }
  }
})
