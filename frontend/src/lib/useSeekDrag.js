import { useCallback, useMemo, useRef, useState } from 'react'

/**
 * Dragging a seek bar (components/ui/slider.jsx): `dragged` is where the handle
 * is held, or null. onSeek(value) comes once, as it is let go or for a key.
 * Only a pointer drags: for a key, the slider reports the change after the seek.
 * A drag the system cuts short seeks nowhere.
 */
export function useSeekDrag(onSeek) {
  const [dragged, setDragged] = useState(null)
  const holding = useRef(false)
  const cancel = useCallback(() => { holding.current = false; setDragged(null) }, [])
  const drag = useMemo(() => ({
    onPointerDown: () => { holding.current = true },
    onValueChange: ([v]) => { if (holding.current) setDragged(v) },
    onLostPointerCapture: cancel,
  }), [cancel])
  return { dragged, cancel, sliderProps: { ...drag, onValueCommit: ([v]) => { cancel(); onSeek(v) } } }
}
