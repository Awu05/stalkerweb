import { afterEach, describe, expect, it, vi } from 'vitest'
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

  // What FFmpeg measures in the canvas sound made from a source with these channels' tones.
  const soundOf = async (channels, format, layout = '5.1') => {
    const made = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=320x240:rate=25',
      '-f', 'lavfi', '-i', `aevalsrc=${channels}:s=48000:c=${layout}`, '-t', '1', '-c:v', 'mpeg2video',
      // The file says how loud its centre goes into stereo, and newer FFmpeg does as it says.
      '-c:a', 'ac3', '-center_mixlev', '0.707', '-f', 'mpegts', 'pipe:1'], { maxBuffer: 1e8 })
    expect(made.status, made.stderr?.toString()).toBe(0)
    const server = http.createServer((_req, res) => res.end(made.stdout))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const ff = spawn('ffmpeg', FfmpegService.canvasArgs(`http://127.0.0.1:${server.address().port}/a.ts`, null, 0, format), { stdio: ['ignore', 'pipe', 'ignore'] })
      const chunks = []
      ff.stdout.on('data', (d) => chunks.push(d))
      await new Promise((resolve) => ff.on('close', resolve))
      const heard = spawnSync('ffmpeg', ['-i', 'pipe:0', '-map', '0:a', '-af', 'astats=measure_perchannel=none', '-f', 'null', '-'], { input: Buffer.concat(chunks) }).stderr.toString()
      const read = (name) => Number(new RegExp(`${name}: (\\S+)`).exec(heard)[1])
      return { rms: read('RMS level dB'), clipped: read('Flat factor') }
    } finally {
      server.close()
    }
  }

  it.skipIf(!hasFfmpeg).each(['mpegts', 'mp4'])('keeps 5.1 dialogue as loud as a browser does, in %s', async (format) => {
    const { rms } = await soundOf('0|0|0.5*sin(2*PI*440*t)|0|0|0', format)
    // The sine's -9 dB, less 3 for a centre channel shared by two speakers.
    expect(Math.abs(rms + 12)).toBeLessThan(1)
  })

  it.skipIf(!hasFfmpeg).each([
    ['mono', 'mpegts'], ['mono', 'mp4'], ['stereo', 'mpegts'], ['stereo', 'mp4'],
  ])('keeps %s as loud as its source, in %s', async (layout, format) => {
    const tone = '0.5*sin(2*PI*440*t)'
    const { rms } = await soundOf(layout === 'mono' ? tone : `${tone}|${tone}`, format, layout)
    expect(Math.abs(rms + 9)).toBeLessThan(1)
  })

  it.skipIf(!hasFfmpeg).each(['mpegts', 'mp4'])('fills the gaps in a source\'s sound with silence, in %s', async (format) => {
    // Sound packets of 24 ms: none for the first 0.5 s, nor from 1.5 to 2.5 s.
    const made = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=320x240:rate=25', '-f', 'lavfi', '-i', 'sine=sample_rate=48000',
      '-t', '4', '-c:v', 'mpeg2video', '-c:a', 'mp2', '-bsf:a', "noise=drop='lt(n,21)+between(n,62,104)'", '-f', 'mpegts', 'pipe:1'], { maxBuffer: 1e8 })
    expect(made.status, made.stderr?.toString()).toBe(0)
    const server = http.createServer((_req, res) => res.end(made.stdout))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const ff = spawn('ffmpeg', FfmpegService.canvasArgs(`http://127.0.0.1:${server.address().port}/a.ts`, null, 0, format), { stdio: ['ignore', 'pipe', 'ignore'] })
      const chunks = []
      ff.stdout.on('data', (d) => chunks.push(d))
      await new Promise((resolve) => ff.on('close', resolve))
      // Its samples alone, as those decoders count them; the players see to the late start.
      const pcm = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-map', '0:a', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { input: Buffer.concat(chunks), maxBuffer: 1e8 }).stdout
      expect(Math.abs(pcm.length / 2 / 8000 - 3.5)).toBeLessThan(0.2)
    } finally {
      server.close()
    }
  }, 20_000)   // read at its own speed

  // At an ad break, say: FFmpeg sets its filters up anew, which mustn't add or lose sound.
  it.skipIf(!hasFfmpeg).each(['mpegts', 'mp4'])('goes on when the sound changes between mono and 5.1, in %s', async (format) => {
    const part = (layout, at) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=320x240:rate=25', '-f', 'lavfi', '-i', `anoisesrc=r=48000:a=0.2,aformat=channel_layouts=${layout}`,
      '-t', '2', '-c:v', 'mpeg2video', '-c:a', 'ac3', '-output_ts_offset', String(at), '-f', 'mpegts', 'pipe:1'], { maxBuffer: 1e8 }).stdout
    const source = Buffer.concat([part('mono', 0), part('5.1', 2), part('mono', 4)])
    const server = http.createServer((_req, res) => res.end(source))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const ff = spawn('ffmpeg', FfmpegService.canvasArgs(`http://127.0.0.1:${server.address().port}/a.ts`, null, 0, format), { stdio: ['ignore', 'pipe', 'ignore'] })
      const chunks = []
      ff.stdout.on('data', (d) => chunks.push(d))
      await new Promise((resolve) => ff.on('close', resolve))
      const pcm = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-map', '0:a', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { input: Buffer.concat(chunks), maxBuffer: 1e8 }).stdout
      expect(Math.abs(pcm.length / 2 / 8000 - 6)).toBeLessThan(0.3)
    } finally {
      server.close()
    }
  }, 20_000)

  it.skipIf(!hasFfmpeg)('does not clip loud 5.1 for JSMpeg', async () => {
    const loud = '0.8*sin(2*PI*440*t)'
    expect((await soundOf([loud, loud, loud, 0, loud, loud].join('|'), 'mpegts')).clipped).toBeLessThan(1)
  })
})

describe('resolveCanvasTarget', () => {
  const appState = (vodUrl = 'https://cdn.example/movie.mp4') => {
    const s = {
      touched: false,
      lastVod: null,
      channelManager: {
        waitForChannel: async (id) => (id === '7' ? { number: 7, name: 'News' } : null),
        resolveStream: async () => ({ url: 'https://cdn.example/live.m3u8', type: 'hls' }),
        getRawStreamUrl: () => 'http://cdn.example/raw',
        client: { streamHeadersFor: () => ({ 'User-Agent': 'Lavf' }) },
      },
      vodManager: {
        getStreamUrl: async (...args) => { s.lastVod = args; return vodUrl },
        client: { streamHeadersFor: () => ({ Authorization: 'Bearer token' }) },
      },
      internalUA: 'internal',
      selfUrl: (p) => `http://self${p}`,
      touchActivity: () => { s.touched = true },
    }
    return s
  }

  afterEach(() => vi.unstubAllGlobals())
  const proxyAnswers = (body, type = 'application/vnd.apple.mpegurl', status = 200) => {
    const fetch = vi.fn(async () => new globalThis.Response(body, { status, headers: { 'Content-Type': type } }))
    vi.stubGlobal('fetch', fetch)
    return fetch
  }
  const MEDIA = '#EXTM3U\n#EXTINF:2,\na.ts\n'

  it("reads an HLS channel through this server's own proxy", async () => {
    const s = appState()
    proxyAnswers(MEDIA)
    const target = await resolveCanvasTarget(s, { type: 'live', id: '7' })
    expect(target).toMatchObject({
      url: 'http://self/proxy/stream/7', headers: { 'User-Agent': 'internal' }, proxied: true, sourceUrl: 'https://cdn.example/live.m3u8',
      fallback: { url: 'http://cdn.example/raw', headers: { 'User-Agent': 'Lavf' } }, live: true, title: 'News',
    })
    expect(s.touched).toBe(true)
  })

  it.each(['mpegts', 'native', 'unsupported'])('reads a %s channel straight from the provider', async (type) => {
    const s = appState()
    const fetch = proxyAnswers(MEDIA)
    s.channelManager.resolveStream = async () => ({ url: 'http://cdn.example/x', type })
    expect(await resolveCanvasTarget(s, { type: 'live', id: '7' })).toMatchObject({ url: 'http://cdn.example/x', headers: { 'User-Agent': 'Lavf' }, proxied: false })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['is a raw stream after all', 'G', 'video/mp2t', 200],
    ['has pieces that are byte ranges', '#EXTM3U\n#EXTINF:2,\n#EXT-X-BYTERANGE:10@0\na.ts\n', undefined, 200],
    ['has its sound in a separate track', '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="a.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="a"\nv.m3u8\n', undefined, 200],
    ['the proxy could not open', '', undefined, 502],
  ])('reads a link straight from the provider when it %s', async (_name, body, type, status) => {
    proxyAnswers(body, type, status)
    expect(await resolveCanvasTarget(appState(), { type: 'live', id: '7' })).toMatchObject({ url: 'https://cdn.example/live.m3u8', proxied: false })
  })

  it('stops opening when the browser has left', async () => {
    let stopped = false
    vi.stubGlobal('fetch', (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { stopped = true; reject(signal.reason) })
    }))
    const ctrl = new globalThis.AbortController()
    const opening = resolveCanvasTarget(appState(), { type: 'live', id: '7' }, { signal: ctrl.signal })
    setTimeout(() => ctrl.abort(), 20)
    await expect(opening).rejects.toThrow()
    expect(stopped).toBe(true)
  })

  it('rejects an unknown live channel', async () => {
    await expect(resolveCanvasTarget(appState(), { type: 'live', id: '8' })).rejects.toMatchObject({ status: 404 })
  })

  it('reads a movie file straight from its server, with the portal headers', async () => {
    const s = appState()
    const target = await resolveCanvasTarget(s, { type: 'vod', videoId: '12', cmd: 'movie', series: '2', seasonId: 's1', episodeId: 'e3' })
    expect(target).toMatchObject({ url: 'https://cdn.example/movie.mp4', proxied: false, live: false, headers: { Authorization: 'Bearer token' } })
    expect(s.lastVod).toEqual(['12', 'movie', 2, { seasonId: 's1', episodeId: 'e3' }])
  })

  it.each(['http://192.168.1.1/admin', 'http://127.0.0.1:8983/', 'http://[::1]/', 'file:///etc/passwd'])('refuses a VOD link to %s', async (url) => {
    const s = appState()
    s.vodManager.getStreamUrl = async () => url
    await expect(resolveCanvasTarget(s, { type: 'vod', videoId: '12', cmd: url })).rejects.toMatchObject({ status: 403 })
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
    channelManager: { waitForChannel: async () => ({ name: 'News' }), resolveStream: async () => ({ url: mediaUrl, type: 'mpegts' }) },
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
