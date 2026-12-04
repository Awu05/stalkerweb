// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import VodMetaCard from './VodMetaCard'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('turns every action off until the server answers, so a second click does nothing', async () => {
  let status = { configured: true, tmdb: true, anilist: true, running: false, saved: { found: 1, missed: 3, retried: 0 }, pending: 2 }
  let answer
  const slow = new Promise((resolve) => { answer = resolve })
  const fetch = vi.fn(async (url, options) => {
    if (url === '/api/vod/meta/retry') return slow
    return Response.json(status)
  })
  vi.stubGlobal('fetch', fetch)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<VodMetaCard />))

  const button = (re) => [...host.querySelectorAll('button')].find((b) => re.test(b.textContent))
  await act(async () => { button(/Retry not found/).click(); button(/Retry not found/)?.click() })
  expect(fetch.mock.calls.filter(([u]) => u === '/api/vod/meta/retry')).toHaveLength(1)
  expect(button(/Starting/).disabled).toBe(true)
  expect(button(/Start now/).disabled).toBe(true)

  status = { ...status, running: true, total: 3, done: 0 }
  await act(async () => answer(Response.json(status)))
  expect(button(/Start now/).disabled).toBe(true)   // a pass is running
  expect(button(/Stop/)).toBeTruthy()
})
