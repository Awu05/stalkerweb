// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

vi.mock('../stalkerApi', () => ({
  getGroups: vi.fn(async () => ({ groups: [
    { id: '1', name: 'ENGLISH | USA' },
    { id: '2', name: 'ADULT | ENGLISH 18+' },
    { id: '3', name: 'ENGLISH | KIDS' },
  ] })),
  getAllVodCategories: vi.fn(async () => ({ categories: [{ id: '9', title: 'VOD- ADULT' }, { id: '8', title: 'ENGLISH LATEST MOVIES' }] })),
  getMyViewer: vi.fn(async () => ({})),
  saveMyFilters: vi.fn(async () => ({})),
}))
const app = vi.hoisted(() => ({ showAdult: false }))
vi.mock('@/lib/appContext', () => ({
  useApp: () => ({
    connected: true, portalLive: true, viewer: { id: 'v' }, showAdult: app.showAdult, setShowAdult: () => {},
    disabledGenres: new Set(), setDisabledGenres: () => {}, disabledLanguages: new Set(), setDisabledLanguages: () => {},
    applyViewer: () => {}, updateViewerFields: () => {},
  }),
}))

import ChannelFilters from './ChannelFilters'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host

async function mount() {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root.render(<ChannelFilters />) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}
afterEach(() => { act(() => root.unmount()); host.remove(); app.showAdult = false })

describe('ChannelFilters adult categories', () => {
  it('offers no adult categories, and does not count them, while Show Adult Content is off', async () => {
    await mount()
    expect(host.textContent).toContain('ENGLISH | USA')
    expect(host.textContent).not.toContain('ADULT | ENGLISH 18+')
    expect(host.textContent).not.toContain('VOD- ADULT')
    expect(host.textContent).toContain('2 of 2 categories shown')
  })

  it('lists them when it is on', async () => {
    app.showAdult = true
    await mount()
    expect(host.textContent).toContain('ADULT | ENGLISH 18+')
    expect(host.textContent).toContain('3 of 3 categories shown')
  })
})
