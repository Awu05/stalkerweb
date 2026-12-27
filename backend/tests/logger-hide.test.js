import { expect, it, vi } from 'vitest'
import log from '../logger.js'

it('keeps a hidden token out of the console and the log monitor', () => {
  const warn = vi.spyOn(globalThis.console, 'warn').mockImplementation(() => {})
  log.hide(null)
  log.hide('s3cret-token')
  log.warn('ffmpeg', 'ffprobe timed out for http://127.0.0.1:8983/k/s3cret-token/proxy/x and /k/s3cret-token/y')
  expect(warn.mock.calls[0][0]).toContain('/k/***/proxy/x and /k/***/y')
  expect(log.getBuffer().at(-1).msg).not.toContain('s3cret-token')
  warn.mockRestore()
})
