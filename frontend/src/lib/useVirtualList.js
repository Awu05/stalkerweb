import { useEffect, useState } from 'react'

/** The height every row must have, in px. */
export const ROW_H = 48

/** The rows of `items` in view of the scrolling `containerRef`, and where to put them. */
export function useVirtualList(items, containerRef, overscan = 3) {
  const [containerHeight, setContainerHeight] = useState(0)
  const [scrollTop, setScrollTop] = useState(0)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setContainerHeight(entry.contentRect.height))
    ro.observe(el)
    setContainerHeight(el.clientHeight)
    return () => ro.disconnect()
  }, [containerRef])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onScroll = () => setScrollTop(el.scrollTop)
    el.addEventListener('scroll', onScroll, { passive: true })
    setScrollTop(el.scrollTop)
    return () => el.removeEventListener('scroll', onScroll)
  }, [containerRef])

  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_H) - overscan)
  const endIndex   = Math.min(items.length - 1, Math.ceil((scrollTop + containerHeight) / ROW_H) + overscan)
  return {
    visibleItems: items.slice(startIndex, endIndex + 1),
    totalHeight:  items.length * ROW_H,
    offsetY:      startIndex * ROW_H,
  }
}
