// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

vi.mock('../stalkerApi', () => ({
  getMyViewer: vi.fn(async () => ({ id: 'v', homeRows: [{ id: 'continue', on: true }, { id: 'mylist', on: true }] })),
  saveMyFilters: vi.fn(async () => ({})),
}))
vi.mock('@/lib/appContext', () => ({ useApp: () => ({ viewer: { id: 'v' } }) }))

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
afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks() })

const btn = (label) => host.querySelector(`[aria-label="${label}"]`)

describe('HomeRowsSettings', () => {
  it('moves a row up and saves the new order', async () => {
    await mount()
    // The saved two rows are completed with the other nine, in the default order.
    expect(host.querySelectorAll('li').length).toBe(11)
    await act(async () => { btn('Move My List up').click() })
    const order = saveMyFilters.mock.calls[0][0].homeRows
    expect(order[0]).toEqual({ id: 'mylist', on: true })
    expect(order[1]).toEqual({ id: 'continue', on: true })
    expect(order).toHaveLength(11)
  })

  it('the switch turns a row off and saves', async () => {
    await mount()
    await act(async () => { btn('Show Continue Watching').click() })
    const order = saveMyFilters.mock.calls[0][0].homeRows
    expect(order.find((r) => r.id === 'continue').on).toBe(false)
  })
})
