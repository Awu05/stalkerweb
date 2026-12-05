// Settings → Connection: a background fetch's schedule said in one line.
// { enabled, time: 'HH:MM' | null, next: ms | null }, in the server's time zone.

export function scheduleLine(schedule, zone, { now = Date.now() } = {}) {
  if (!schedule.enabled) return 'Automatic checks are off.'
  const where = zone ? ` (server time, ${zone})` : ' (server time)'
  if (!schedule.time) return 'Runs whenever a day has passed since the last time, while connected.'
  const daily = `Runs every day at ${schedule.time}${where}.`
  if (schedule.next == null) return daily
  if (schedule.next <= now) return `${daily} Next: due now.`
  const timeZone = zone || undefined
  const date = new Intl.DateTimeFormat('en-US', { timeZone })
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const day = date.format(schedule.next) === date.format(now) ? 'today' : 'tomorrow'
  return `${daily} Next: ${day} at ${time.format(schedule.next)}.`
}
