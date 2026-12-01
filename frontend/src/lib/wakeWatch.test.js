import { describe, it, expect, vi } from 'vitest'
import { wakeWatch } from './wakeWatch'

const flush = () => new Promise((r) => setTimeout(r, 0))

// While the badge says asleep, each request someone made asks for the status
// again, so the badge follows the wake at once instead of at the 30 s poll.
describe('wakeWatch', () => {
  it('asks for the status after a request while asleep, and passes it on', async () => {
    const getStatus = vi.fn().mockResolvedValue({ connected: true })
    const onStatus = vi.fn()
    const w = wakeWatch({ getStatus, onStatus })
    w.setAsleep(true)
    w.requestDone()
    await flush()
    expect(getStatus).toHaveBeenCalledTimes(1)
    expect(getStatus).toHaveBeenCalledWith({ background: true })
    expect(onStatus).toHaveBeenCalledWith({ connected: true })
  })

  it('does nothing while connected', async () => {
    const getStatus = vi.fn().mockResolvedValue({ connected: true })
    const w = wakeWatch({ getStatus, onStatus: () => {} })
    w.setAsleep(false)
    w.requestDone()
    await flush()
    expect(getStatus).not.toHaveBeenCalled()
  })

  it('runs one check at a time, and one more for requests that finished during it', async () => {
    let release
    const getStatus = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { release = r }))
      .mockResolvedValue({ connected: true })
    const onStatus = vi.fn()
    const w = wakeWatch({ getStatus, onStatus })
    w.setAsleep(true)
    w.requestDone()          // the page's first answer: the server still waking
    w.requestDone()          // more answers while that check runs…
    w.requestDone()
    expect(getStatus).toHaveBeenCalledTimes(1)
    release({ asleep: true })
    await flush()
    await flush()
    expect(getStatus).toHaveBeenCalledTimes(2)   // …one more check, not three
    expect(onStatus).toHaveBeenLastCalledWith({ connected: true })
  })

  it('keeps going after a failed check', async () => {
    const getStatus = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ connected: true })
    const onStatus = vi.fn()
    const w = wakeWatch({ getStatus, onStatus })
    w.setAsleep(true)
    w.requestDone()
    await flush()
    w.requestDone()
    await flush()
    expect(onStatus).toHaveBeenCalledWith({ connected: true })
  })
})
