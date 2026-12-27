import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter, once } from 'node:events'
import { createRequire } from 'node:module'
import { PassThrough } from 'node:stream'
import http from 'node:http'
import net from 'node:net'

const require = createRequire(import.meta.url)
const express = require('express')
const { WebSocket } = require('ws')
const FfmpegService = require('../stalker/FfmpegService')
const { createAccess } = require('../lib/access')
const { ActivityTracker } = require('../lib/activity')
const { inUse } = require('../lib/streamLimit')
const log = require('../logger')
const { attachCanvasWebSocket } = require('../lib/canvasWebSocket')

const KEY = 'a-long-enough-access-key'
let procs, server, canvas, appState, sockets

function fakeFfmpeg(_cmd, args) {
  const p = Object.assign(new EventEmitter(), { args, stdout: new PassThrough(), stderr: new PassThrough(), killed: false })
  p.kill = () => { p.killed = true }
  procs.push(p)
  return p
}

async function start({ access = { enabled: false }, ...opts } = {}) {
  const app = express()
  app.set('trust proxy', 1)
  app.get('/api/health', (_req, res) => res.json({ ok: true }))
  server = http.createServer(app)
  canvas = attachCanvasWebSocket({ servers: [server], app, appState, access, spawnProcess: fakeFfmpeg, ...opts })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
}

function open(query = 'type=live&id=7', options = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/canvas/stream?${query}`, options)
  ws.on('error', () => {})
  ws.closed = new Promise((resolve) => ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })))
  sockets.push(ws)
  return ws
}

const raw = (text) => new Promise((resolve, reject) => {
  const s = net.connect(server.address().port, '127.0.0.1', () => s.write(text))
  let out = ''
  s.setTimeout(3000, () => { s.destroy(); reject(new Error('no answer')) })
  s.on('data', (d) => { out += d })
  s.on('close', () => resolve(out))
  s.on('error', reject)
})
const started = (n = 1) => vi.waitFor(() => expect(procs).toHaveLength(n))

beforeEach(() => {
  procs = []
  sockets = []
  vi.spyOn(FfmpegService, 'isAvailable').mockReturnValue(true)
  appState = {
    activeStreams: 0,
    activity: new ActivityTracker(),
    viewers: { get: (id) => (id === 'v1' ? { id: 'v1' } : null) },
    attachStreamHeartbeat: (_req, res) => {
      appState.activeStreams++
      res.on('close', () => { appState.activeStreams-- })
    },
    sessionManager: { isAuthenticated: () => true },
    channelManager: {
      waitForChannel: async () => ({ uniqueId: 'u7', name: 'News' }),
      resolveStream: async () => ({ url: 'http://cdn.example/live', type: 'mpegts' }),
      getRawStreamUrl: () => 'http://cdn.example/raw',
      recordStreamSuccess: vi.fn(),
      recordStreamError: vi.fn(),
    },
    vodManager: { getStreamUrl: async () => 'http://cdn.example/film.mp4' },
    internalUA: 'internal',
    selfUrl: (path) => `http://self${path}`,
  }
})
afterEach(async () => {
  for (const ws of sockets) ws.terminate()
  canvas.close()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  vi.restoreAllMocks()
})

describe('upgrade requests', () => {
  it('survives a request whose URL cannot be parsed', async () => {
    await start()
    await raw('GET // HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    expect(await raw('GET /api/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')).toContain('{"ok":true}')
  })

  it('serves other paths as plain HTTP', async () => {
    await start()
    const answer = await raw('GET /api/health HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: h2c\r\n\r\n')
    expect(answer).toMatch(/^HTTP\/1\.1 200 /)
    expect(answer).toContain('{"ok":true}')
  })
})

describe('access key', () => {
  const bearer = (key, from) => ({ headers: { authorization: `Bearer ${key}`, ...(from && { 'x-forwarded-for': from }) } })

  it('streams with the key, and refuses without it or with only the share token', async () => {
    const access = createAccess({ key: KEY })
    await start({ access })
    open('type=live&id=7', bearer(KEY))
    await started()
    expect(await open().closed).toMatchObject({ code: 1008 })
    expect(await open('type=live&id=7', bearer(access.shareToken)).closed).toMatchObject({ code: 1008 })
    expect(procs).toHaveLength(1)
  })

  it('counts wrong keys against the address that sent them', async () => {
    await start({ access: createAccess({ key: KEY }) })
    for (let i = 0; i < 10; i++) await open('type=live&id=7', bearer('wrong', '203.0.113.1')).closed
    expect(await open('type=live&id=7', bearer(KEY, '203.0.113.1')).closed).toMatchObject({ code: 1008 })
    open('type=live&id=7', bearer(KEY, '203.0.113.2'))
    await started()
  })
})

describe('streams', () => {
  it('never runs more than four, even when they arrive together', async () => {
    let connect
    const connected = new Promise((resolve) => { connect = resolve })
    let ready = false
    appState.sessionManager.isAuthenticated = () => ready
    appState.ensureSession = () => connected
    await start()
    const all = Array.from({ length: 6 }, () => open())
    const refused = []
    for (const ws of all) ws.closed.then((c) => refused.push(c.code))
    await vi.waitFor(() => expect(refused).toEqual([1013, 1013]))
    ready = true
    connect()
    await started(4)
  })

  it('frees the slot of a stream that never started', async () => {
    appState.sessionManager.isAuthenticated = () => false
    await start()
    for (let i = 0; i < 5; i++) expect(await open().closed).toMatchObject({ code: 1011 })
  })

  it('counts toward the stream limit and shows in Activity until it closes', async () => {
    await start()
    const ws = open('type=live&id=7&viewer=v1')
    await started()
    await vi.waitFor(() => expect(appState.activity.list()).toMatchObject([{ kind: 'live', id: 'u7', title: 'News', viewerId: 'v1' }]))
    expect(appState.activeStreams).toBe(1)
    expect(inUse(appState)).toBe(1)
    ws.close()
    await vi.waitFor(() => expect(appState.activeStreams).toBe(0))
    expect(procs[0].killed).toBe(true)
  })

  // Its own requests to /proxy are stubbed away here: what counts is this socket.
  it.each([
    ['a film', 'type=vod&videoId=5', 1],
    ['a live channel, which its requests to the proxy count already', 'type=live&id=7', 0],
  ])('counts HLS read through the proxy: %s', async (_name, query, count) => {
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (url, o) => (String(url).startsWith('http://self') ? new globalThis.Response('#EXTM3U\n#EXTINF:2,\na.ts\n', { headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } }) : realFetch(url, o)))
    appState.vodManager.getStreamUrl = async () => 'http://cdn.example/film.m3u8'
    appState.channelManager.resolveStream = async () => ({ url: 'http://cdn.example/live.m3u8', type: 'hls' })
    try {
      await start()
      const ws = open(query)
      await started()
      expect(procs[0].args[procs[0].args.indexOf('-i') + 1]).toMatch(/^http:\/\/self\/proxy/)
      expect(procs[0].args).toContain('-http_multiple')
      await vi.waitFor(() => expect(appState.activity.list()).toHaveLength(1))
      expect(appState.activeStreams).toBe(count)
      ws.close()
      await vi.waitFor(() => expect(appState.activeStreams).toBe(0))
    } finally { vi.unstubAllGlobals() }
  })

  it("tries the channel's own link once when the first gives nothing", async () => {
    await start()
    const ws = open('type=live&id=7&format=mp4')
    await started()
    procs[0].emit('close', 1, null)
    await started(2)
    expect(procs[0].args).toContain('http://cdn.example/live')
    expect(procs[1].args).toContain('http://cdn.example/raw')
    expect(procs[1].args).toContain('libx264')
    const warn = vi.spyOn(log, 'warn')
    procs[1].emit('close', 1, null)
    expect(await ws.closed).toEqual({ code: 1011, reason: 'Stream stopped' })
    expect(warn.mock.calls.filter(([, msg]) => /without any video/.test(msg))).toEqual([])
    expect(appState.channelManager.recordStreamSuccess).not.toHaveBeenCalled()
    expect(appState.channelManager.recordStreamError).toHaveBeenCalledTimes(1)
  })

  it('does not switch links once video was sent, and says the stream ended', async () => {
    await start()
    const ws = open()
    const got = once(ws, 'message')
    await started()
    procs[0].stdout.write('G')
    await got
    expect(appState.channelManager.recordStreamSuccess).toHaveBeenCalledWith('7')
    procs[0].emit('close', 0, null)
    expect(await ws.closed).toEqual({ code: 1000, reason: 'Stream ended' })
    expect(procs).toHaveLength(1)
  })

  it('says in the log when the browser gave up before any video, and what FFmpeg was at', async () => {
    const warn = vi.spyOn(log, 'warn')
    await start()
    const ws = open()
    await started()
    procs[0].stderr.write('Opening http://x\nConnection timed out\n')
    await new Promise((r) => setTimeout(r, 50))
    ws.close()
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('canvas', expect.stringMatching(/"News" stopped after .* without any video .*Connection timed out/)))
  })

  it('sends the format asked for', async () => {
    await start()
    open('type=live&id=7&format=mp4')
    await started()
    expect(procs[0].args).toContain('libx264')
    open()
    await started(2)
    expect(procs[1].args).toContain('mpeg1video')
  })

  it('holds FFmpeg back while the browser has enough', async () => {
    await start()
    const ws = open('type=live&id=7&format=mp4')
    const got = []
    ws.on('message', (d) => got.push(String(d)))
    await started()
    procs[0].stdout.write('a')
    await vi.waitFor(() => expect(got).toEqual(['a']))
    ws.send('pause')
    await vi.waitFor(() => expect(procs[0].stdout.isPaused()).toBe(true))
    procs[0].stdout.write('b')
    await new Promise((r) => setTimeout(r, 100))
    expect(got).toEqual(['a'])
    ws.send('resume')
    await vi.waitFor(() => expect(got).toEqual(['a', 'b']))
  })

  it('stops the stream of a browser that no longer answers pings, and keeps one that does', async () => {
    await start({ pingMs: 100 })
    open('type=live&id=7', { autoPong: false })
    await started()
    open()
    await started(2)
    await vi.waitFor(() => expect(procs[0].killed).toBe(true))
    await new Promise((r) => setTimeout(r, 400))
    expect(procs[1].killed).toBe(false)
  })
})
