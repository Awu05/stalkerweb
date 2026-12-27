import { useEffect, useRef, useState } from 'react'
import { Settings } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useCanvasPlayback } from '@/lib/canvasPlayback'

/** The on/off switch for canvas playback, shared by the player settings menus. */
export function CanvasModeSwitch({ className }) {
  const [canvas, setCanvas] = useCanvasPlayback()
  return (
    <button
      type="button"
      role="switch"
      aria-checked={canvas}
      onClick={() => setCanvas(!canvas)}
      className={cn('w-full flex items-start gap-2.5 rounded-[var(--radius-sm)] px-2 py-1.5 text-left text-xs hover:bg-white/10 transition-colors', className)}
    >
      <span aria-hidden="true" className={cn(
        'relative mt-0.5 inline-flex h-4 w-7 shrink-0 rounded-full transition-colors',
        canvas ? 'bg-[var(--color-primary-light)]' : 'bg-white/25',
      )}>
        <span className={cn(
          'absolute top-0.5 h-3 w-3 rounded-full bg-black transition-transform',
          canvas ? 'translate-x-3.5' : 'translate-x-0.5',
        )} />
      </span>
      <span className="min-w-0">
        <span className="block font-medium text-white">Canvas playback</span>
        <span className="block text-[10px] leading-relaxed text-white/50">For the Tesla browser while the car is moving. Passengers only.</span>
        {canvas && !window.isSecureContext && (
          <span className="block mt-1 text-[10px] leading-relaxed text-amber-300">Basic picture on this page. Open StalkerWeb at an https:// address for the full one.</span>
        )}
      </span>
    </button>
  )
}

/**
 * A gear button with its own settings menu, for the live player and the
 * canvas player (the VOD player already has a larger settings menu).
 */
export default function CanvasModeMenu({ iconSize = 18, buttonClassName, menuClassName }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const away = (e) => {
      if (ref.current && !ref.current.contains(e.target) && !e.target.closest?.('[data-canvas-mode-button]')) setOpen(false)
    }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  return (
    <div ref={ref} className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        data-canvas-mode-button
        onClick={() => setOpen((o) => !o)}
        aria-label="Player settings"
        aria-expanded={open}
        title="Player settings"
        className={cn(
          'p-1.5 rounded transition-colors',
          open ? 'text-[var(--color-primary-light)] bg-white/10' : 'text-white/80 hover:text-white hover:bg-white/10',
          buttonClassName,
        )}
      >
        <Settings size={iconSize} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Player settings"
          className={cn('absolute right-0 bottom-full mb-2 z-50 w-72 rounded-[var(--radius-md)] bg-black/95 backdrop-blur p-2 text-white shadow-xl', menuClassName)}
        >
          <p className="px-2 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wide text-white/50">Car browser</p>
          <CanvasModeSwitch />
        </div>
      )}
    </div>
  )
}
