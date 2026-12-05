// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { AppContext } from '@/lib/appContext'
import ScheduleControl from './ScheduleControl'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

async function mount(kind, { admin }) {
  let schedule = { lists: { enabled: true, time: null, next: null }, details: { enabled: true, time: '00:00', next: Date.now() + 3600_000 }, timezone: 'UTC' }
  const fetch = vi.fn(async (url, options) => {
    if (options?.method === 'POST') {
      const patch = JSON.parse(options.body).schedule
      schedule = { ...schedule, [kind]: { ...schedule[kind], ...patch[kind] } }
      return Response.json({ success: true })
    }
    return Response.json({ schedule })
  })
  vi.stubGlobal('fetch', fetch)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const viewers = [{ id: 'a', name: 'Admin', admin: true }, { id: 'g', name: 'Guest' }]
  await act(async () => root.render(
    <AppContext.Provider value={{ viewer: admin ? viewers[0] : viewers[1], viewers }}>
      <ScheduleControl kind={kind} label="Schedule" />
    </AppContext.Provider>,
  ))
  return fetch
}

const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set

it('the admin sets a time and saves it', async () => {
  const fetch = await mount('details', { admin: true })
  const time = host.querySelector('input[type="time"]')
  expect(time.value).toBe('00:00')
  const save = () => [...host.querySelectorAll('button')].find((b) => b.textContent.startsWith('Save'))
  expect(save().disabled).toBe(true)
  await act(async () => { setValue.call(time, '03:30'); time.dispatchEvent(new Event('input', { bubbles: true })) })
  expect(save().disabled).toBe(false)
  await act(async () => save().click())
  const [, post] = fetch.mock.calls.find(([, o]) => o?.method === 'POST')
  expect(JSON.parse(post.body)).toEqual({ schedule: { details: { enabled: true, time: '03:30' } } })
  expect(host.querySelector('input[type="time"]').value).toBe('03:30')
})

it('other viewers only read it', async () => {
  await mount('details', { admin: false })
  expect(host.querySelector('input[type="time"]')).toBeNull()
  expect(host.textContent).toContain('Runs every day at 00:00')
  expect(host.textContent).toContain('Only the admin can change this')
})

it('a title-details schedule needs a time; the lists may leave it empty', async () => {
  await mount('details', { admin: true })
  const time = host.querySelector('input[type="time"]')
  await act(async () => { setValue.call(time, ''); time.dispatchEvent(new Event('input', { bubbles: true })) })
  expect([...host.querySelectorAll('button')].find((b) => b.textContent.startsWith('Save')).disabled).toBe(true)
})
