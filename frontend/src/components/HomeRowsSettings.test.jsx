// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

vi.mock('../stalkerApi', () => ({
  getMyViewer: vi.fn(async (id) => ({ id, homeRows: [{ id: 'continue', on: true }, { id: 'mylist', on: true }] })),
  saveMyFilters: vi.fn(async () => ({})),
}))
const active = vi.hoisted(() => ({ id: 'v' }))
vi.mock('@/lib/appContext', () => ({ useApp: () => ({ viewer: { id: active.id } }) }))

import HomeRowsSettings from './HomeRowsSettings'
import { saveMyFilters } from '../stalkerApi'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, host
async function mount() {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root.render(<HomeRowsSettings />) })
  return host
}
afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); active.id = 'v' })

const btn = (label) => host.querySelector(`[aria-label="${label}"]`)

describe('HomeRowsSettings', () => {
  it('moves a row up and saves the new order', async () => {
    await mount()
    // The saved two rows are completed with the other eight, in the default order.
    expect(host.querySelectorAll('li').length).toBe(10)
    await act(async () => { btn('Move My List up').click() })
    const order = saveMyFilters.mock.calls[0][0].homeRows
    expect(order[0]).toEqual({ id: 'mylist', on: true })
    expect(order[1]).toEqual({ id: 'continue', on: true })
    expect(order).toHaveLength(10)
  })

  it('keeps queued edits attached to the viewer who made them', async () => {
    await mount()
    let finish
    saveMyFilters.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await act(async () => { btn('Show Continue Watching').click() })
    await act(async () => { btn('Show My List').click() })
    expect(saveMyFilters).toHaveBeenCalledTimes(1)
    active.id = 'other'
    await act(async () => { root.render(<HomeRowsSettings />) })
    await act(async () => { finish({}) })
    expect(saveMyFilters.mock.calls.map(([, viewerId]) => viewerId)).toEqual(['v', 'v'])
    expect(btn('Show My List').getAttribute('aria-checked')).toBe('true')
  })

  it('the switch turns a row off and saves', async () => {
    await mount()
    await act(async () => { btn('Show Continue Watching').click() })
    const order = saveMyFilters.mock.calls[0][0].homeRows
    expect(order.find((r) => r.id === 'continue').on).toBe(false)
  })
})
