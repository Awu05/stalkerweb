import { describe, expect, it } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import express from 'express'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'
import FfmpegService from '../stalker/FfmpegService.js'
import canvasRoutes, { resolveCanvasTarget } from '../routes/canvas.js'
import { attachCanvasWebSocket } from '../lib/canvasWebSocket.js'

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0

describe('canvasArgs', () => {
  it('encodes MPEG1/MP2 in MPEG-TS for JSMpeg', () => {
    const args = FfmpegService.canvasArgs('https://cdn.example/movie.m3u8', { 'User-Agent': 'UA' }, 42)
    expect(args).toContain('-re')
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2)).toEqual(['-ss', '42'])
    expect(args).toContain('-user_agent')
    expect(args).toContain('mpeg1video')
    expect(args).toContain('mp2')
    expect(args).toContain('mpegts')
    expect(args[args.length - 1]).toBe('pipe:1')
    expect(args).not.toContain('copy')
    expect(args.slice(args.indexOf('-bf'), args.indexOf('-bf') + 2)).toEqual(['-bf', '0'])
  })

  it('encodes H.264/AAC in fragmented MP4 for WebCodecs, unpaced so the browser can buffer', () => {
    const args = FfmpegService.canvasArgs('https://cdn.example/movie.mkv', { 'User-Agent': 'UA' }, 42, 'mp4')
    expect(args).not.toContain('-re')
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2)).toEqual(['-ss', '42'])
    expect(args).toContain('-user_agent')
    for (const a of ['libx264', 'aac', 'mp4']) expect(args).toContain(a)
    expect(args[args.indexOf('-movflags') + 1]).toContain('empty_moov')
    expect(args.slice(args.indexOf('-bf'), args.indexOf('-bf') + 2)).toEqual(['-bf', '0'])
  })

  it('does not seek for a live or from-the-start stream', () => {
    const args = FfmpegService.canvasArgs('https://cdn.example/live.m3u8')
    expect(args).not.toContain('-ss')
  })

  it.skipIf(!hasFfmpeg)('produces an MPEG-TS stream FFmpeg accepts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-canvas-'))
    const src = path.join(dir, 'src.ts')
    const made = spawnSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
      '-t', '1', '-c:v', 'mpeg2video', '-c:a', 'mp2', '-f', 'mpegts', src,
    ], { stdio: 'pipe' })
    expect(made.status, made.stderr?.toString()).toBe(0)
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'video/MP2T', 'Content-Length': fs.statSync(src).size })
      fs.createReadStream(src).pipe(res)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${server.address().port}/src.ts`
    try {
      const ff = spawn('ffmpeg', FfmpegService.canvasArgs(url), { stdio: ['ignore', 'pipe', 'pipe'] })
      const chunks = []
      let err = ''
      ff.stdout.on('data', (d) => chunks.push(d))
      ff.stderr.on('data', (d) => { err += d.toString() })
      const code = await new Promise((resolve) => ff.on('close', resolve))
      expect(code, err).toBe(0)
      const out = Buffer.concat(chunks)
      expect(out.length).toBeGreaterThan(1000)
      expect(out[0]).toBe(0x47)
    } finally {
      server.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('resolveCanvasTarget', () => {
  const appState = (resolved = { url: 'https://cdn.example/live.m3u8' }) => {
    const s = {
      touched: false,
      lastVod: null,
      channelManager: {
        waitForChannel: async (id) => (id === '7' ? { number: 7, name: 'News' } : null),
        resolveStream: async () => resolved,
        client: { streamHeadersFor: () => ({ 'User-Agent': 'Lavf' }) },
      },
      vodManager: {
        getStreamUrl: async (...args) => { s.lastVod = args; return 'https://cdn.example/movie.m3u8' },
        client: { streamHeadersFor: () => ({ Authorization: 'Bearer token' }) },
      },
      touchActivity: () => { s.touched = true },
    }
    return s
  }

  it('resolves a live channel', async () => {
    const s = appState()
    const target = await resolveCanvasTarget(s, { type: 'live', id: '7' })
    expect(target).toMatchObject({ url: 'https://cdn.example/live.m3u8', headers: { 'User-Agent': 'Lavf' }, live: true, title: 'News' })
    expect(s.touched).toBe(true)
  })

  it('rejects an unknown live channel', async () => {
    await expect(resolveCanvasTarget(appState(), { type: 'live', id: '8' })).rejects.toMatchObject({ status: 404 })
  })

  it('resolves a VOD title with its episode query', async () => {
    const s = appState()
    const target = await resolveCanvasTarget(s, { type: 'vod', videoId: '12', cmd: 'movie', series: '2', seasonId: 's1', episodeId: 'e3' })
    expect(target).toMatchObject({ live: false, headers: { Authorization: 'Bearer token' } })
    expect(s.lastVod).toEqual(['12', 'movie', 2, { seasonId: 's1', episodeId: 'e3' }])
  })

  it.each(['http://192.168.1.1/admin', 'http://127.0.0.1:8983/', 'http://[::1]/', 'file:///etc/passwd'])('refuses a VOD link to %s', async (url) => {
    const s = appState()
    s.vodManager.getStreamUrl = async () => url
    await expect(resolveCanvasTarget(s, { type: 'vod', videoId: '12', cmd: url })).rejects.toMatchObject({ status: 403 })
  })

  it("offers the channel's own link as a fallback, only when it differs", async () => {
    const s = appState()
    s.channelManager.getRawStreamUrl = () => 'http://cdn.example/raw'
    expect((await resolveCanvasTarget(s, { type: 'live', id: '7' })).fallback).toEqual({ url: 'http://cdn.example/raw', headers: { 'User-Agent': 'Lavf' } })
    s.channelManager.getRawStreamUrl = () => 'https://cdn.example/live.m3u8'
    expect((await resolveCanvasTarget(s, { type: 'live', id: '7' })).fallback).toBeNull()
  })

  it('rejects unknown stream types and missing VOD ids', async () => {
    await expect(resolveCanvasTarget(appState(), { type: 'nope' })).rejects.toMatchObject({ status: 400 })
    await expect(resolveCanvasTarget(appState(), { type: 'vod' })).rejects.toMatchObject({ status: 400 })
  })
})

it.skipIf(!hasFfmpeg)('serves the canvas info endpoint and streams MPEG-TS over its WebSocket', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-canvas-ws-'))
  const src = path.join(dir, 'src.ts')
  const made = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
    '-t', '2', '-c:v', 'mpeg2video', '-c:a', 'mp2', '-f', 'mpegts', src,
  ], { stdio: 'pipe' })
  expect(made.status, made.stderr?.toString()).toBe(0)
  const media = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'video/MP2T', 'Content-Length': fs.statSync(src).size })
    fs.createReadStream(src).pipe(res)
  })
  await new Promise((resolve) => media.listen(0, '127.0.0.1', resolve))
  const mediaUrl = `http://127.0.0.1:${media.address().port}/src.ts`
  const appState = {
    sessionManager: { isAuthenticated: () => true },
    channelManager: { waitForChannel: async () => ({ name: 'News' }), resolveStream: async () => ({ url: mediaUrl }) },
    touchActivity: () => {},
  }
  const app = express()
  app.use('/api/canvas', canvasRoutes(appState))
  const server = http.createServer(app)
  const wsServer = attachCanvasWebSocket({ servers: [server], app, appState, access: { enabled: false } })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const info = await (await fetch(`${base}/api/canvas/info?type=live&id=1`)).json()
    expect(info).toMatchObject({ video: 'mpeg2video', audio: 'mp2' })

    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/canvas/stream?type=live&id=1`)
    const bytes = await new Promise((resolve, reject) => {
      const chunks = []
      const timer = setTimeout(() => reject(new Error('canvas WebSocket timed out')), 15_000)
      ws.on('message', (d) => {
        chunks.push(Buffer.from(d))
        if (Buffer.concat(chunks).length > 10_000) {
          clearTimeout(timer)
          ws.close()
          resolve(Buffer.concat(chunks))
        }
      })
      ws.on('error', (e) => { clearTimeout(timer); reject(e) })
    })
    expect(bytes[0]).toBe(0x47)
    expect(bytes.length).toBeGreaterThan(10_000)
  } finally {
    wsServer.close()
    server.close()
    media.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
