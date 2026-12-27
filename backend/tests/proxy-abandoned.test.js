import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import http from 'node:http'
import proxyModule from '../routes/proxy.js'

// A player that leaves before the provider answers. Each stream has one
// connection to the provider: an answer nobody reads would keep it for good.

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler)
  server.listen(0, '127.0.0.1', () => resolve(server))
})
const origin = (s) => `http://127.0.0.1:${s.address().port}`

let cdn, app, appState, path
let answers
beforeEach(async () => {
  answers = 0
  cdn = await listen((req, res) => {
    if (req.url.endsWith('.m3u8')) return res.setHeader('Content-Type', 'application/vnd.apple.mpegurl').end('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\na.ts\n')
    answers++
    // More than the socket buffers hold.
    setTimeout(() => { res.setHeader('Content-Type', 'video/mp2t'); res.end(Buffer.alloc(8_000_000, 0x47)) }, 150)
  })
  const client = { getBasePath: () => origin(cdn), getHttpClient: () => null, streamHeadersFor: () => ({}) }
  appState = {
    client, internalUA: 'internal', touchActivity: vi.fn(), attachStreamHeartbeat: vi.fn(),
    channelManager: {
      waitForChannel: async (id) => ({ uniqueId: id, number: id, name: 'c', cmd: 'x' }),
      resolveStream: async () => ({ url: `${origin(cdn)}${path}`, type: 'mpegts' }),
      recordStreamSuccess: vi.fn(), recordStreamError: vi.fn(), invalidateResolved: () => {}, getRawStreamUrl: () => null,
    },
  }
  const e = express()
  e.use('/proxy', proxyModule(appState))
  app = await listen(e)
})
afterEach(() => { for (const s of [cdn, app]) { s.closeAllConnections(); s.close() } })

const get = (url, headers = {}) => fetch(new URL(url, origin(app)), { headers, signal: globalThis.AbortSignal.timeout(3000) })
async function leaveEarlyThenPlay(url) {
  const before = answers
  const ctrl = new globalThis.AbortController()
  const left = fetch(new URL(url, origin(app)), { signal: ctrl.signal }).catch(() => {})
  await vi.waitFor(() => expect(answers).toBe(before + 1))
  ctrl.abort()
  await left
  await new Promise((r) => setTimeout(r, 300))
  return (await (await get(url)).arrayBuffer()).byteLength
}

describe('a player that leaves before the provider answers', () => {
  it('leaves a channel playable, and is no error of the channel', async () => {
    path = '/live-a/x.ts'
    expect(await leaveEarlyThenPlay('/proxy/stream/801')).toBe(8_000_000)
    expect(appState.channelManager.recordStreamError).not.toHaveBeenCalled()
  })

  it('leaves an HLS stream playable', async () => {
    path = '/live-b/x.m3u8'
    const playlist = await (await get('/proxy/stream/802')).text()
    const segment = playlist.split('\n').find((l) => l.startsWith('http'))
    expect(await leaveEarlyThenPlay(segment)).toBe(8_000_000)
  })
})

it("leaves counting a film it reads itself to the canvas player, not other players' films or its own channels", async () => {
  path = '/live-c/x.m3u8'
  const segment = (await (await get('/proxy/stream/803')).text()).split('\n').find((l) => l.startsWith('http'))
  const film = segment.replace(/&ch=\d+/, '')
  const counted = async (url, ua) => {
    appState.attachStreamHeartbeat.mockClear()
    await (await get(url, { 'User-Agent': ua })).arrayBuffer()
    return appState.attachStreamHeartbeat.mock.calls.length
  }
  expect(film).not.toBe(segment)
  expect(await counted(film, 'internal')).toBe(0)
  expect(await counted(film, 'VLC')).toBe(1)
  expect(await counted(segment, 'internal')).toBe(1)
})
