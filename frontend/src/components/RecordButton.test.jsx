// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import RecordButton from './RecordButton'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
vi.mock('../stalkerApi', () => ({ getRecordings: vi.fn(async () => ({ recordings: [] })), recordNow: vi.fn(), stopRecording: vi.fn() }))

it('says while its menu is open, which keeps the player controls up (useIdleControls)', () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  act(() => root.render(<RecordButton channel={{ uniqueId: '1', name: 'News' }} />))
  const button = host.querySelector('button')
  expect(button.getAttribute('aria-expanded')).toBe('false')
  act(() => button.click())
  expect(host.querySelector('[role=menu]')).toBeTruthy()
  expect(button.getAttribute('aria-expanded')).toBe('true')
  act(() => root.unmount())
  host.remove()
})
