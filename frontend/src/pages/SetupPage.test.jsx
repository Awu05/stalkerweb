// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AppContext } from '@/lib/appContext'
import SetupPage from './SetupPage'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
const profile = { id: 'p1', name: 'Test portal', portal: 'https://example.com/c/', mac: '00-1a-79-aa-bb-cc', stb_type: 'Custom STB' }
const button = (text) => [...host.querySelectorAll('button')].find(el => el.textContent.trim() === text)

async function mount(deviceDefaults, { profiles = [profile], portalDump } = {}) {
  const fetch = vi.fn(async (url, options) => {
    if (url === '/api/profiles') return Response.json({ profiles, activeProfileId: null })
    if (url === '/api/profiles/p1') return Response.json(JSON.parse(options.body))
    if (url === '/api/device-presets' && options?.method === 'POST') {
      const { name, fields } = JSON.parse(options.body)
      const preset = { id: 'dev_1', name, fields }
      return Response.json({ preset, presets: [preset] })
    }
    if (url.startsWith('/api/auth/device-defaults?')) return deviceDefaults()
    if (url.startsWith('/api/auth/portal-dump?')) return portalDump()
    return Response.json({})
  })
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const render = (deviceProfile, status) => act(async () => {
    root.render(
      <AppContext.Provider value={{ badge: { tone: 'idle' }, deviceProfile, ...status }}>
        <MemoryRouter initialEntries={['/settings?tab=connection']}><SetupPage /></MemoryRouter>
      </AppContext.Provider>,
    )
  })
  await render()
  return { fetch, render }
}

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('opens saved custom fields and sends the same normalized MAC when filling and saving', async () => {
  const { fetch } = await mount(() => Response.json({ adid: 'derived-adid', stb_type: 'MAG250' }))
  await act(async () => host.querySelector('button[title="Edit"]').click())
  expect(host.querySelector('#prof-fp-stb_type').value).toBe('Custom STB')
  await act(async () => button('Fill with defaults').click())
  expect(host.querySelector('#prof-fp-adid').value).toBe('derived-adid')
  await act(async () => button('Save Profile').click())

  const [defaultsUrl] = fetch.mock.calls.find(([url]) => url.startsWith('/api/auth/device-defaults?'))
  const [, save] = fetch.mock.calls.find(([url]) => url === '/api/profiles/p1')
  const saved = JSON.parse(save.body)
  expect(new URL(defaultsUrl, 'https://example.com').searchParams.get('mac')).toBe('00:1A:79:AA:BB:CC')
  expect(saved).toMatchObject({ mac: '00:1A:79:AA:BB:CC', adid: 'derived-adid', stb_type: 'Custom STB' })
})

it('ignores a defaults response that arrives after removing the custom device', async () => {
  let resolveDefaults
  const pending = new Promise(resolve => { resolveDefaults = resolve })
  const { fetch } = await mount(() => pending)
  await act(async () => host.querySelector('button[title="Edit"]').click())
  await act(async () => button('Fill with defaults').click())
  await act(async () => button('STB model + firmware').click())
  await act(async () => resolveDefaults(Response.json({ adid: 'stale-adid', stb_type: 'MAG250' })))
  await act(async () => button('Save Profile').click())
  const [, save] = fetch.mock.calls.find(([url]) => url === '/api/profiles/p1')
  expect(JSON.parse(save.body)).toMatchObject({ adid: '', stb_type: '' })
})

it('clears generated values when the serial changes and preserves typed overrides', async () => {
  await mount(() => Response.json({ adid: 'derived-adid', stb_type: 'MAG250' }))
  await act(async () => host.querySelector('button[title="Edit"]').click())
  await act(async () => button('Fill with defaults').click())
  expect(host.querySelector('#prof-fp-adid').value).toBe('derived-adid')

  const serial = host.querySelector('#prof-sn')
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  await act(async () => {
    setValue.call(serial, 'new-serial')
    serial.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(host.querySelector('#prof-fp-adid').value).toBe('')
  expect(host.querySelector('#prof-fp-stb_type').value).toBe('Custom STB')
})

it('updates the device card from connection status published in app context', async () => {
  const { render } = await mount()
  await render({ stb_type: 'First STB' })
  expect(host.textContent).toContain('First STB')
  await render({ stb_type: 'Second STB' })
  expect(host.textContent).toContain('Second STB')
  expect(host.textContent).not.toContain('First STB')
})

it('enables a dump only on the active live card and sends its session ID', async () => {
  const copy = { ...profile, id: 'p2', name: 'Copy' }
  const { fetch, render } = await mount(null, {
    profiles: [profile, copy],
    portalDump: () => Response.json({ error: 'The portal connection changed.' }, { status: 409 }),
  })
  const dumpButtons = () => [...host.querySelectorAll('button[aria-label="Portal dump"]')]
  await render(null, { connected: true, badge: { tone: 'asleep' }, connection: { profileId: 'p2' } })
  expect(dumpButtons().map(element => element.disabled)).toEqual([true, true])

  await render(null, { connected: true, portalLive: true, badge: { tone: 'ok' }, connection: { profileId: 'p2', sessionId: 'current' } })
  expect(dumpButtons().map(element => element.disabled)).toEqual([true, false])
  await act(async () => dumpButtons()[1].click())
  expect(fetch).toHaveBeenCalledWith('/api/auth/portal-dump?session=current', expect.anything())
  expect(host.textContent).toContain('The portal connection changed.')
})

it('saves the custom device under a name and offers it in the preset dropdown', async () => {
  const { fetch } = await mount(() => Response.json({}))
  await act(async () => host.querySelector('button[title="Edit"]').click())
  const name = host.querySelector('#prof-preset-name')
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  await act(async () => {
    setValue.call(name, 'Living room box')
    name.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => button('Save preset').click())
  const [, post] = fetch.mock.calls.find(([url, options]) => url === '/api/device-presets' && options?.method === 'POST')
  expect(JSON.parse(post.body)).toMatchObject({ name: 'Living room box', fields: { stb_type: 'Custom STB' } })
  const options = [...host.querySelectorAll('#prof-preset option')].map(o => o.textContent)
  expect(options).toContain('Living room box')
  expect(host.querySelector('#prof-preset').selectedOptions[0].textContent).toBe('Living room box')
})

it('keeps the four hash fields under Advanced, closed until one has a value or is asked for', async () => {
  await mount(() => Response.json({}), { profiles: [{ ...profile, adid: '' }] })
  await act(async () => host.querySelector('button[title="Edit"]').click())
  expect(host.querySelector('#prof-fp-stb_type')).not.toBeNull()
  expect(host.querySelector('#prof-fp-adid')).toBeNull()
  await act(async () => button('Advanced (optional)').click())
  for (const key of ['hw_version_2', 'prehash', 'adid', 'metrics_random']) expect(host.querySelector(`#prof-fp-${key}`)).not.toBeNull()
})

it('opens Advanced at once for a profile that has a hash value', async () => {
  await mount(() => Response.json({}), { profiles: [{ ...profile, prehash: 'abc123' }] })
  await act(async () => host.querySelector('button[title="Edit"]').click())
  expect(host.querySelector('#prof-fp-prehash').value).toBe('abc123')
})


it('the connected card offers Disconnect, not Reconnect; other cards offer Connect', async () => {
  const copy = { ...profile, id: 'p2', name: 'Copy' }
  const { fetch, render } = await mount(null, { profiles: [profile, copy] })
  await render(null, { connected: true, portalLive: true, badge: { tone: 'ok' }, connection: { profileId: 'p2', sessionId: 's' }, setConnected: () => {}, refreshConnection: () => {}, setLastPingAt: () => {}, setIdleInfo: () => {} })
  const labels = [...host.querySelectorAll('button')].map(el => el.textContent.trim())
  expect(labels).not.toContain('Reconnect')
  expect(labels.filter(text => text === 'Connect')).toHaveLength(1)
  // Exactly one Disconnect: on the connected card (the page header has none).
  expect(labels.filter(text => text === 'Disconnect')).toHaveLength(1)

  await render(null, { connected: true, portalLive: false, badge: { tone: 'error', text: 'x' }, connection: { profileId: 'p2' } })
  expect(button('Reconnect')).toBeDefined()
  expect(button('Disconnect')).toBeDefined()

  const setConnected = vi.fn()
  await render(null, { connected: true, portalLive: true, badge: { tone: 'ok' }, connection: { profileId: null }, setConnected, setLastPingAt: vi.fn(), setIdleInfo: vi.fn() })
  await act(async () => button('Disconnect').click())
  expect(fetch).toHaveBeenCalledWith('/api/auth/disconnect', expect.objectContaining({ method: 'DELETE' }))
  expect(setConnected).toHaveBeenCalledWith(false)
})
