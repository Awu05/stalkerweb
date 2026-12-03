import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { getSettings, saveSettings, getTmdbStatus } from '../stalkerApi'

// Settings → Playback → TMDB: the key the Trending rows come from (backend
// vod/home/Tmdb.js). Shared by every viewer. The key stays on the server: it
// never sends one back, only its last characters — and whether TMDB accepts
// it, asked at most every ten minutes so Settings doesn't spend the rate limit.
export default function TmdbSettings() {
  const [saved, setSaved] = useState(null)   // what the server has: the key hint
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null) // { type, msg }
  const [status, setStatus] = useState(null) // getTmdbStatus()'s answer

  const load = (s) => { setSaved(s); setKey('') }
  useEffect(() => { getSettings().then(load).catch(() => load({})) }, [])
  useEffect(() => { getTmdbStatus().then(setStatus).catch(() => setStatus({ configured: false, ok: false })) }, [])

  const kept = (hint) => (hint ? `Saved (ends in ${hint.replace('.', '')}) — leave blank to keep` : '')

  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      // A blank keeps the saved key.
      await saveSettings({ tmdb_api_key: key || undefined })
      load(await getSettings())
      setStatus(await getTmdbStatus())
      setNotice({ type: 'success', msg: 'Saved.' })
    } catch (err) {
      setNotice({ type: 'error', msg: err.message })
    } finally {
      setBusy(false)
    }
  }

  async function forget() {
    setBusy(true)
    setNotice(null)
    try {
      await saveSettings({ tmdb_api_key: null })
      load(await getSettings())
      setStatus(await getTmdbStatus())
    } catch (err) {
      setNotice({ type: 'error', msg: err.message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tmdb-key">TMDB API key or read access token</Label>
        <PasswordInput
          id="tmdb-key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={saved ? kept(saved.tmdb_key_hint) : ''}
          autoComplete="off"
        />
        <p className="text-xs text-[var(--color-muted)]">From themoviedb.org → Settings → API. Either the API key or the read access token works.</p>
        {saved?.tmdb_key_hint && (
          <button type="button" onClick={forget} disabled={busy} className="self-start text-xs text-[var(--color-muted)] hover:text-[var(--color-live)]">
            Forget the saved key
          </button>
        )}
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        {notice && <p className={`text-xs ${notice.type === 'error' ? 'text-[var(--color-live)]' : 'text-[var(--color-success)]'}`}>{notice.msg}</p>}
      </div>
      {status && (!status.configured
        ? <p className="text-xs text-[var(--color-muted)]">No key set — the Trending rows are hidden.</p>
        : status.ok
          ? <p className="text-xs text-[var(--color-success)]">TMDB accepted the key.</p>
          : <p className="text-xs text-[var(--color-live)]">{status.error || "TMDB didn't accept the key."}</p>)}
    </form>
  )
}
