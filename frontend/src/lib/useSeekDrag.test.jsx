// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Slider } from '@/components/ui/slider'
import { useSeekDrag } from './useSeekDrag'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }

let host, root, seek
function Bar() {
  const { dragged, sliderProps } = useSeekDrag(seek)
  return <><Slider min={0} max={100} step={1} value={[dragged ?? 50]} {...sliderProps} /><p>{String(dragged)}</p></>
}
const dragged = () => host.querySelector('p').textContent
const bar = () => host.firstElementChild
const send = (type, x = 0) => act(() => {
  const e = new MouseEvent(type, { bubbles: true, clientX: x })
  Object.defineProperty(e, 'pointerId', { value: 1 })
  bar().dispatchEvent(e)
})

beforeEach(() => {
  seek = vi.fn()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<Bar />))
  // jsdom has no pointer capture or layout: the bar is 100 px wide.
  let held = false
  Object.assign(bar(), { setPointerCapture() { held = true }, hasPointerCapture: () => held, releasePointerCapture() { held = false } })
  bar().getBoundingClientRect = () => ({ left: 0, width: 100, top: 0, height: 4 })
})
afterEach(() => { act(() => root.unmount()); host.remove() })

it('seeks once, where the handle is let go', () => {
  send('pointerdown', 20)
  send('pointermove', 70)
  expect(dragged()).toBe('70')
  expect(seek).not.toHaveBeenCalled()
  send('pointerup', 70)
  send('lostpointercapture')
  expect(seek.mock.calls).toEqual([[70]])
  expect(dragged()).toBe('null')
})

it('is over, without a seek, when the system cuts it short', () => {
  send('pointerdown', 20)
  expect(dragged()).toBe('20')
  send('lostpointercapture')
  expect(dragged()).toBe('null')
  expect(seek).not.toHaveBeenCalled()
})

it('is over when let go where it began', () => {
  send('pointerdown', 50)
  send('pointermove', 60)
  send('pointermove', 50)
  send('pointerup', 50)
  send('lostpointercapture')
  expect(dragged()).toBe('null')
})

it('seeks by key without a drag', () => {
  act(() => host.querySelector('[role=slider]').focus())
  act(() => host.querySelector('[role=slider]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
  expect(seek.mock.calls).toEqual([[51]])
  expect(dragged()).toBe('null')
})
