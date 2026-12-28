// @vitest-environment jsdom
import { act, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import TooltipLayer from '@/components/TooltipLayer'
import { useIdleControls } from './useIdleControls'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root, toggled
// A player as the pages build it: a click on the picture plays or pauses.
function Player({ hold = false, menu = false }) {
  const ref = useRef(null)
  const { showControls, wake, revealing, handlers } = useIdleControls(ref, hold)
  return (
    <div ref={ref} {...handlers} onClick={wake}>
      <video onClick={() => { if (!revealing()) toggled() }} />
      <button aria-expanded={menu} />
      <input type="search" />
      <select />
      {showControls && <p>controls</p>}
    </div>
  )
}
const render = (props) => act(() => root.render(<Player {...props} />))
const shown = () => !!host.querySelector('p')
const advance = (ms) => act(() => vi.advanceTimersByTime(ms))
const pointer = (type, x = 0, pointerType = 'mouse') => act(() => {
  const e = new MouseEvent(type, { bubbles: true, clientX: x })
  Object.defineProperty(e, 'pointerType', { value: pointerType })
  host.querySelector('video').dispatchEvent(e)
})
const key = (target) => act(() => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })))

beforeEach(() => {
  vi.useFakeTimers()
  toggled = vi.fn()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers() })

it('hides them after 3 seconds', () => {
  render()
  pointer('pointermove', 5)
  advance(2_900)
  expect(shown()).toBe(true)
  advance(200)
  expect(shown()).toBe(false)
})

it('hides them as soon as the mouse leaves, and shows them when it is back', () => {
  render()
  pointer('pointermove', 5)
  pointer('pointerout', 5)
  expect(shown()).toBe(false)
  pointer('pointermove', 5)
  expect(shown()).toBe(true)
})

it('keeps them when the mouse leaves on hold, from an open menu or for a list, or a finger is lifted', () => {
  render({ hold: true })
  pointer('pointerout')
  expect(shown()).toBe(true)
  render({ menu: true })
  pointer('pointerout')
  expect(shown()).toBe(true)
  render()
  pointer('pointerout', 0, 'touch')
  pointer('pointerout', 0, 'pen')
  expect(shown()).toBe(true)
  host.querySelector('select').focus()
  pointer('pointerout')
  expect(shown()).toBe(true)
  advance(3_100)
  expect(shown()).toBe(false)
})

it('keeps them on hold, and counts anew after it', () => {
  render({ hold: true })
  advance(60_000)
  expect(shown()).toBe(true)
  render({ hold: false })
  advance(2_900)
  expect(shown()).toBe(true)
  advance(200)
  expect(shown()).toBe(false)
})

it('keeps them under an open menu', () => {
  render({ menu: true })
  advance(30_000)
  expect(shown()).toBe(true)
  render({ menu: false })
  advance(3_100)
  expect(shown()).toBe(false)
})

it.each(['touch', 'pen'])('has the first tap (%s) only bring them up, and the next one play or pause', (by) => {
  render()
  advance(3_100)
  for (const type of ['pointerdown', 'pointermove', 'pointerout']) pointer(type, 9, by)
  expect(shown()).toBe(false)
  pointer('click', 9, by)
  expect(shown()).toBe(true)
  expect(toggled).not.toHaveBeenCalled()
  for (const type of ['pointerdown', 'pointerout', 'click']) pointer(type, 9, by)
  expect(shown()).toBe(true)
  expect(toggled).toHaveBeenCalledTimes(1)
})

it('has every click of a mouse play or pause', () => {
  render()
  advance(3_100)
  for (const type of ['pointerdown', 'click']) pointer(type, 0)
  expect(toggled).toHaveBeenCalledTimes(1)
  expect(shown()).toBe(true)
})

it('takes the tooltip of a focused control away with them', () => {
  act(() => root.render(<><Player /><TooltipLayer /></>))
  const button = host.querySelector('button')
  button.setAttribute('aria-label', 'Fullscreen')
  button.matches = () => true
  act(() => button.focus())
  advance(600)
  const tip = document.querySelector('[role=tooltip]')
  expect(tip.hidden).toBe(false)
  advance(3_100)
  expect(tip.hidden).toBe(true)
})

it('brings them up for a key, but not for typing', () => {
  render()
  advance(3_100)
  key(host.querySelector('input'))
  expect(shown()).toBe(false)
  key(document.body)
  expect(shown()).toBe(true)
})
