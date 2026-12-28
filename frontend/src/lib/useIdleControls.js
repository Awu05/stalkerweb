import { useCallback, useEffect, useRef, useState } from 'react'
import { isTypingTarget } from './useSpaceToPlay'

export const HIDE_CONTROLS_MS = 3_000
export const CONTROLS_HIDDEN = 'sw:controls-hidden'   // on document, for TooltipLayer

// A finger, or a pen: with no resting place on the player, unlike a mouse.
const isTap = (e) => e.pointerType === 'touch' || e.pointerType === 'pen'

/**
 * A player's controls: shown while it is used, and gone a few seconds later, or
 * as soon as the mouse leaves it.
 * They stay while `hold` (paused, loading, dragging the seek bar) and while a
 * menu in the player is open (a button with aria-expanded).
 *
 *   showControls  whether to show them
 *   wake()        shows them for another few seconds
 *   revealing()   in a click on the picture: this tap only brought
 *                 them up, and shouldn't do anything else
 *   handlers      for the player's container
 */
export function useIdleControls(containerRef, hold) {
  const [active, setActive] = useState(true)
  const timerRef = useRef(null)
  const mouseRef = useRef('')
  const revealingRef = useRef(false)
  const showControls = active || hold

  const menuOpen = useCallback(() => !!containerRef.current?.querySelector('[aria-expanded="true"]'), [containerRef])

  const wake = useCallback(() => {
    setActive(true)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(function hide() {
      if (menuOpen()) timerRef.current = setTimeout(hide, HIDE_CONTROLS_MS)
      else setActive(false)
    }, HIDE_CONTROLS_MS)
  }, [menuOpen])

  useEffect(() => {
    wake()
    return () => clearTimeout(timerRef.current)
  }, [wake, hold])

  useEffect(() => {
    if (!showControls) document.dispatchEvent(new Event(CONTROLS_HIDDEN))
  }, [showControls])

  useEffect(() => {
    const onKey = (e) => { if (!isTypingTarget(e.target)) wake() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [wake])

  const handlers = {
    onPointerDown: (e) => {
      revealingRef.current = isTap(e) && !showControls
      if (showControls) wake()
    },
    onPointerMove: (e) => {
      // Browsers also report a resting mouse when what's under it changes.
      const at = `${e.clientX},${e.clientY}`
      if (at === mouseRef.current) return
      mouseRef.current = at
      // A tap brings hidden controls up once it's over, and can't press one of them.
      if (showControls || !isTap(e)) wake()
    },
    onPointerLeave: (e) => {
      mouseRef.current = ''
      // A finger "leaves" whenever it is lifted, and the mouse for a <select>'s own list.
      if (isTap(e) || menuOpen() || document.activeElement?.tagName === 'SELECT') return
      clearTimeout(timerRef.current)
      setActive(false)
    },
  }
  return { showControls, wake, revealing: () => revealingRef.current, handlers }
}
