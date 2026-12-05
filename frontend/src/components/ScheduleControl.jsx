import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useApp } from '@/lib/appContext'
import { getSettings, saveSettings } from '@/stalkerApi'
import { scheduleLine } from '@/lib/schedule'

// Settings → Connection: when a background fetch runs, once a day at a time in
// the server's time zone, or not at all. Everyone sees it; only the admin
// changes it. kind: 'lists' (the saved lists) or 'newEpisodes' (the New Episodes
// check) — no time = whenever a day has passed — or 'details' (title details; always a time).
export default function ScheduleControl({ kind, label }) {
  const { viewer, viewers } = useApp()
  const canEdit = !!viewers?.some((v) => v.id === viewer?.id && v.admin)
  const [saved, setSaved] = useState(null)   // { enabled, time, next }, and the server's time zone
  const [zone, setZone] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [time, setTime] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const apply = useCallback((s) => {
    setSaved(s.schedule[kind])
    setZone(s.schedule.timezone)
    setEnabled(s.schedule[kind].enabled)
    setTime(s.schedule[kind].time ?? '')
  }, [kind])
  useEffect(() => { getSettings().then(apply).catch(() => {}) }, [apply])

  if (!saved) return null
  const timeRequired = kind === 'details'
  const changed = enabled !== saved.enabled || (time || null) !== (saved.time || null)
  const invalid = enabled && timeRequired && !time

  async function save() {
    if (busy || invalid) return
    setBusy(true)
    setError('')
    try {
      const nextTime = time || (timeRequired ? saved.time : null)
      await saveSettings({ schedule: { [kind]: { enabled, time: nextTime } } })
      apply(await getSettings())
    } catch (e) {
      setError(e.message || 'Could not save the schedule')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-1 flex flex-col gap-2 border-t border-[var(--color-border)] pt-3">
      <p className="text-xs font-medium text-[var(--color-text)]">{label}</p>
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-[var(--color-text)]">
            <Switch checked={enabled} onCheckedChange={setEnabled} aria-label={`${label} automatically`} />
            Run automatically
          </label>
          <label className="flex items-center gap-2 text-sm text-[var(--color-muted)]">
            at
            <input
              type="time"
              value={time}
              disabled={!enabled}
              onChange={(e) => setTime(e.target.value)}
              aria-label={`${label}: time of day`}
              className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface-2)] px-2 py-1 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary-light)] disabled:opacity-50"
            />
          </label>
          <Button type="button" variant="outline" onClick={save} disabled={!changed || busy || invalid}>{busy ? 'Saving…' : 'Save schedule'}</Button>
        </div>
      ) : null}
      <p className="text-xs text-[var(--color-muted)]">{scheduleLine(saved, zone)}</p>
      {!timeRequired && canEdit && <p className="text-xs text-[var(--color-muted)]">Leave the time empty to run whenever a day has passed since the last time.</p>}
      {!canEdit && <p className="text-xs text-[var(--color-muted)]">Only the admin can change this.</p>}
      {error && <p className="text-sm text-[var(--color-live)]">{error}</p>}
    </div>
  )
}
