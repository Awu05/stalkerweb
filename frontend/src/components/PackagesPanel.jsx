import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Search, Check, Lock, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useApp } from '@/lib/appContext'
import { isAdult } from '@/lib/adultFilter'
import { getPackages, getPackagePrice, setPackageSubscribed } from '../stalkerApi'

const GROUPS = [
  { type: 'tv', title: 'Live TV' },
  { type: 'video', title: 'Video on demand' },
  { type: 'radio', title: 'Radio' },
  { type: 'other', title: 'Plan' },
]
const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'on', label: 'Subscribed' },
  { id: 'off', label: 'Not subscribed' },
]

const groupOf = (pkg) => (['tv', 'video', 'radio'].includes(pkg.type) ? pkg.type : 'other')

function priceText(price, message) {
  const text = Number(price) === 0 ? 'No charge listed.' : `The portal lists a price of ${price}.`
  return message ? `${text} ${message}` : text
}

function PackageRow({ pkg, pending, onAsk, onCancel, onConfirm, busy }) {
  const action = pkg.subscribed ? 'Unsubscribe' : 'Subscribe'
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3">
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-[var(--color-text)] truncate">{pkg.name || `Package ${pkg.id}`}</p>
          <p className={cn('text-xs mt-0.5 flex items-center gap-1', pkg.subscribed ? 'text-[var(--color-success)]' : 'text-[var(--color-muted)]')}>
            {pkg.subscribed ? <Check size={12} /> : null}
            {pkg.subscribed ? 'Subscribed' : 'Not subscribed'}
          </p>
        </div>
        {pkg.optional ? (
          <Button
            size="sm"
            variant={pkg.subscribed ? 'outline' : 'default'}
            disabled={busy || !!pending}
            onClick={() => onAsk(pkg)}
          >
            {action}
          </Button>
        ) : (
          <span className="flex items-center gap-1 text-xs text-[var(--color-muted)]" title="Part of the plan; it can't be changed here">
            <Lock size={12} /> Included
          </span>
        )}
      </div>
      {pending && (
        <div className="mt-3 border-t border-[var(--color-border)] pt-3 flex flex-col gap-2" role="group" aria-label={`Confirm ${action.toLowerCase()}`}>
          <p className="text-sm text-[var(--color-text)]">
            {pkg.subscribed ? 'Unsubscribe from' : 'Subscribe to'} <strong>{pkg.name}</strong>?
          </p>
          <p className="text-xs text-[var(--color-muted)]">
            {pending.loading ? 'Asking the portal for the price…' : priceText(pending.price, pending.message)}
            {' '}This changes your account with the provider, and the channel list reloads afterward.
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant={pkg.subscribed ? 'danger' : 'default'} disabled={!pending.quote || busy} onClick={() => onConfirm(pkg)}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : null}
              Confirm {action.toLowerCase()}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function PackagesPanel() {
  const { showAdult } = useApp()
  const [packages, setPackages] = useState(null)
  const scope = useRef(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [pending, setPending] = useState(null)
  const [busy, setBusy] = useState(false)
  const confirming = useRef(false)
  const priceRequest = useRef(null)
  const [notice, setNotice] = useState('')

  const load = useCallback(() => {
    return getPackages()
      .then((r) => { scope.current = r.scope; setPackages(r.packages || []) })
      .catch((e) => setError(e.message || "Couldn't read the package list."))
  }, [])
  useEffect(() => { load() }, [load])

  function cancel() {
    priceRequest.current = null
    setPending(null)
  }

  async function ask(pkg) {
    setError('')
    setNotice('')
    const request = {}
    priceRequest.current = request
    setPending({ id: pkg.id, loading: true, price: null })
    try {
      const r = await getPackagePrice(pkg.id, scope.current)
      if (priceRequest.current !== request) return
      if (!r.quote || r.price == null || r.price === '') throw new Error('The portal did not give a valid price.')
      if (r.subscribe !== !pkg.subscribed) {
        cancel()
        setError('The subscription changed. Review the current package before confirming.')
        await load()
        return
      }
      setPending({ id: pkg.id, price: r.price, message: r.message, quote: r.quote })
    } catch (e) {
      if (priceRequest.current !== request) return
      cancel()
      setError(e.message || "Couldn't get a price quote.")
      if (e.body?.staleQuote) await load()
    }
  }

  async function confirm(pkg) {
    if (confirming.current || pending?.id !== pkg.id || !pending.quote) return
    confirming.current = true
    setBusy(true)
    setError('')
    try {
      const r = await setPackageSubscribed(pkg.id, !pkg.subscribed, pending.quote)
      setPackages(r.packages || [])
      setNotice(`${pkg.subscribed ? 'Unsubscribed from' : 'Subscribed to'} ${pkg.name}. The channel list is reloading.`)
      cancel()
    } catch (e) {
      cancel()
      setError(e.message || "Couldn't change the subscription.")
      await load()
    } finally {
      confirming.current = false
      setBusy(false)
    }
  }

  // With Show Adult Content off the adult packages are not offered at all.
  const visible = useMemo(() => (showAdult ? packages : packages?.filter((p) => !isAdult(p.name))), [packages, showAdult])

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    const shown = (visible || [])
      .filter((p) => (!q || p.name.toLowerCase().includes(q)) && (filter === 'all' || (filter === 'on') === p.subscribed))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
    return GROUPS.map((g) => ({ ...g, items: shown.filter((p) => groupOf(p) === g.type) })).filter((g) => g.items.length)
  }, [visible, query, filter])

  const counts = useMemo(() => {
    const list = visible || []
    return { on: list.filter((p) => p.subscribed).length, total: list.length }
  }, [visible])

  return (
    <div>
      <p className="mb-4 text-sm text-[var(--color-muted)]">
        {packages ? `${counts.on} of ${counts.total} subscribed.` : 'Reading the list from the portal…'}
      </p>

      {error && (
        <div className="mb-4 flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-live)]/40 bg-[var(--color-live)]/10 px-3 py-2 text-sm text-[var(--color-live)]" role="alert">
          <AlertCircle size={15} className="shrink-0" /> {error}
        </div>
      )}
      {notice && <p className="mb-4 text-sm text-[var(--color-success)]" role="status">{notice}</p>}

      {!packages && !error && (
        <div className="flex justify-center py-16"><Loader2 size={24} className="animate-spin text-[var(--color-primary-light)]" /></div>
      )}

      {packages && (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[12rem]">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-muted)]" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search packages" aria-label="Search packages" className="pl-8" />
            </div>
            <div className="flex gap-1" role="radiogroup" aria-label="Show">
              {FILTERS.map((f) => (
                <Button key={f.id} size="sm" role="radio" aria-checked={filter === f.id} variant={filter === f.id ? 'default' : 'outline'} onClick={() => setFilter(f.id)}>
                  {f.label}
                </Button>
              ))}
            </div>
          </div>

          {grouped.length === 0 ? (
            <p className="py-12 text-center text-sm text-[var(--color-muted)]">
              {visible.length ? 'No packages match.' : 'The portal lists no packages for this plan.'}
            </p>
          ) : grouped.map((g) => (
            <section key={g.type} className="mb-6">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-muted)]">{g.title}</h2>
              <div className="flex flex-col gap-2">
                {g.items.map((pkg) => (
                  <PackageRow
                    key={pkg.id}
                    pkg={pkg}
                    pending={pending?.id === pkg.id ? pending : null}
                    busy={busy}
                    onAsk={ask}
                    onCancel={cancel}
                    onConfirm={confirm}
                  />
                ))}
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  )
}
