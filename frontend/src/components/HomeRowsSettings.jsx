import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Loader2 } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useApp } from '@/lib/appContext'
import { showToast } from '@/lib/toast'
import { serialSaves } from '@/lib/serialSaves'
import { getMyViewer, saveMyFilters } from '../stalkerApi'
import { ROW_TITLES, completeOrder, moveRow, toggleRow } from '@/lib/vodHome'

const save = serialSaves(saveMyFilters)

// Settings → My VOD home: the viewer's 11 rows in their order, each with a
// drag handle, move buttons and an on/off switch. Every change is optimistic
// and put back if the server refuses it (the load/save pattern of
// lib/usePlayerSettings.js). The order itself lives on the server, so each
// viewer's Home follows them to every device.
export default function HomeRowsSettings() {
  const { viewer } = useApp()
  const [order, setOrder] = useState(null) // [{ id, on }], the 11
  const orderRef = useRef(null)
  useEffect(() => { orderRef.current = order })

  useEffect(() => {
    let cancelled = false
    getMyViewer()
      .then((me) => { if (!cancelled) setOrder(completeOrder(me.homeRows)) })
      .catch(() => { if (!cancelled) setOrder(completeOrder(null)) })
    return () => { cancelled = true }
  }, [viewer?.id])

  function commit(next) {
    const before = orderRef.current
    setOrder(next)
    save({ homeRows: next }).catch((e) => {
      setOrder(before)
      showToast(`Couldn't save: ${e.message}`, 'error')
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
    const from = order.findIndex((r) => r.id === id)
    const to = order.findIndex((r) => r.id === targetId)
    if (from < 0 || to < 0) return
    const next = [...order]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    commit(next)
  }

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
            onClick={() => commit(moveRow(order, row.id, -1))}
            className={moveBtn}
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            aria-label={`Move ${title(row)} down`}
            disabled={i === order.length - 1}
            onClick={() => commit(moveRow(order, row.id, 1))}
            className={moveBtn}
          >
            <ArrowDown size={14} />
          </button>
          <Switch
            checked={row.on}
            onCheckedChange={() => commit(toggleRow(order, row.id))}
            aria-label={`Show ${title(row)}`}
          />
        </li>
      ))}
    </ul>
  )
}
