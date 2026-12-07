import * as React from 'react'
import * as SliderPrimitive from '@radix-ui/react-slider'
import { cn } from '@/lib/utils'

const Slider = React.forwardRef(({ className, buffered = [], ...props }, ref) => (
  <SliderPrimitive.Root
    ref={ref}
    className={cn('relative flex w-full touch-none select-none items-center', className)}
    {...props}
  >
    <SliderPrimitive.Track className="relative h-1 w-full grow overflow-hidden rounded-full bg-[var(--color-surface-2)]">
      {/* The part already loaded: under the played range, which paints over it. */}
      {buffered.map(([start, end], i) => (
        <div
          key={i}
          className="absolute inset-y-0 bg-white/30"
          style={{ left: `${start * 100}%`, width: `${Math.max(0, end - start) * 100}%` }}
        />
      ))}
      <SliderPrimitive.Range className="absolute h-full bg-[var(--color-primary-light)]" />
    </SliderPrimitive.Track>
    <SliderPrimitive.Thumb className="block h-3 w-3 rounded-full bg-white shadow-sm transition-colors focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50" />
  </SliderPrimitive.Root>
))
Slider.displayName = 'Slider'

export { Slider }
