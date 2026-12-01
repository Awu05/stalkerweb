// The sidebar's badge follows a wake at once. Asleep, the first request someone
// makes (a page's channel list) reconnects the server's portal session (backend
// lib/portalSession.js), but the status poll only runs every 30 s, so the badge
// said "Asleep" for up to that long after the app was already working. While
// asleep (or after a failed wake), each request that finishes asks for the
// status again: one check at a time, and one more for the requests that
// finished during it, so a page's burst of requests costs at most two.
// The check is a background one: it never wakes the server itself.
export function wakeWatch({ getStatus, onStatus }) {
  let asleep = false
  let running = false
  let again = false

  async function check() {
    running = true
    try {
      do {
        again = false
        try {
          onStatus(await getStatus({ background: true }))
        } catch { /* the next request or the poll tries again */ }
      } while (again && asleep)
    } finally {
      running = false
    }
  }

  return {
    setAsleep(v) { asleep = !!v },
    requestDone() {
      if (!asleep) return
      if (running) { again = true; return }
      check()
    },
  }
}
