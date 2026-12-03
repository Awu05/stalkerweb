import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Loader2 } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useApp } from '@/lib/appContext'
import { showToast } from '@/lib/toast'
import { serialSaves } from '@/lib/serialSaves'
import { getMyViewer, saveMyFilters } from '../stalkerApi'
import { ROW_TITLES, completeOrder, moveRow, toggleRow } from '@/lib/vodHome'

const save = serialSaves(({ viewer, order }) => saveMyFilters({ homeRows: order }, viewer))

export default function HomeRowsSettings() {
  const { viewer } = useApp()
  return viewer?.id ? <ViewerHomeRows key={viewer.id} viewerId={viewer.id} /> : null
}

function ViewerHomeRows({ viewerId }) {
  const [order, setOrder] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const liveOrder = useRef(null)
  const savedOrder = useRef(null)
  const version = useRef(0)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    let cancelled = false
    getMyViewer(viewerId).then((me) => {
      if (cancelled) return
      const rows = completeOrder(me.homeRows)
      savedOrder.current = rows
      liveOrder.current = rows
      setOrder(rows)
    }).catch(() => { if (!cancelled) setError("Could not load your Home rows.") })
    return () => { cancelled = true }
  }, [attempt, viewerId])

  function commit(change) {
    const next = change(liveOrder.current)
    const pendingVersion = ++version.current
    liveOrder.current = next
    setOrder(next)
    save({ viewer: viewerId, order: next }).then(() => {
      savedOrder.current = next
    }).catch((e) => {
      if (!mounted.current || version.current !== pendingVersion) return
      liveOrder.current = savedOrder.current
      setOrder(savedOrder.current)
      showToast("Could not save: " + e.message, "error")
    })
  }

  // Native HTML5 drag and drop: the handle carries the id, a row receives it.
  const dragId = useRef(null)
  const onDragStart = (id) => (e) => {
    dragId.current = id
    e.dataTransfer.effectAllowed = 'move'
  }
  const onDrop = (targetId) => (e) => {
    e.preventDefault()
    const id = dragId.current
    dragId.current = null
    if (id == null || id === targetId) return
    commit((rows) => {
      const from = rows.findIndex((r) => r.id === id)
      const to = rows.findIndex((r) => r.id === targetId)
      if (from < 0 || to < 0) return rows
      const next = [...rows]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  if (error) return (
    <div className="flex items-center gap-2 text-sm">
      <p>{error}</p>
      <button type="button" className="underline" onClick={() => { setError(''); setAttempt(attempt + 1) }}>Retry</button>
    </div>
  )
  if (!order) return <Loader2 size={16} className="animate-spin text-[var(--color-muted)]" />

  const title = (row) => ROW_TITLES[row.id] || row.id
  const moveBtn = 'h-9 w-9 grid place-items-center rounded-[var(--radius-sm)] text-[var(--color-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors disabled:opacity-30 disabled:pointer-events-none'

  return (
    <ul className="flex flex-col gap-1.5">
      {order.map((row, i) => (
        <li
          key={row.id}
          onDragOver={(e) => e.preventDefault()}
          onDrop={onDrop(row.id)}
          className="flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] pl-1.5 pr-3 py-1.5"
        >
          <span
            draggable
            onDragStart={onDragStart(row.id)}
            onDragEnd={() => { dragId.current = null }}
            title="Drag to reorder"
            aria-label={`Drag ${title(row)}`}
            className="cursor-grab active:cursor-grabbing p-1.5 text-[var(--color-muted)]"
          >
            <GripVertical size={14} />
          </span>
          <span className="flex-1 min-w-0 truncate text-sm text-[var(--color-text)]">{title(row)}</span>
          <button
            type="button"
            aria-label={`Move ${title(row)} up`}
            disabled={i === 0}
            onClick={() => commit(rows => moveRow(rows, row.id, -1))}
            className={moveBtn}
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            aria-label={`Move ${title(row)} down`}
            disabled={i === order.length - 1}
            onClick={() => commit(rows => moveRow(rows, row.id, 1))}
            className={moveBtn}
          >
            <ArrowDown size={14} />
          </button>
          <Switch
            checked={row.on}
            onCheckedChange={() => commit(rows => toggleRow(rows, row.id))}
            aria-label={`Show ${title(row)}`}
          />
        </li>
      ))}
    </ul>
  )
}
