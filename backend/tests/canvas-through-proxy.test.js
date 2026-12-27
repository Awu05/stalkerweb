import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import dns from 'node:dns'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import express from 'express'
import proxyModule from '../routes/proxy.js'
import FfmpegService from '../stalker/FfmpegService.js'
import { resolveCanvasTarget } from '../routes/canvas.js'

// Canvas playback with real FFmpeg through the real proxy, against a stream
// server that serves one connection per link and hangs any other.

const hasFfmpeg = ['ffmpeg', 'ffprobe'].every((bin) => spawnSync(bin, ['-version'], { stdio: 'ignore' }).status === 0)
const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler)
  server.listen(0, '127.0.0.1', () => resolve(server))
})
const PLAYLIST = 'application/vnd.apple.mpegurl'

describe.skipIf(!hasFfmpeg)('canvas playback from a one-connection stream server', () => {
  let root, cdn, app, appState, cdnUrl
  let hung = 0
  const started = Date.now()

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-canvas-proxy-'))
    // Noise: segments of several MB, as a real channel has, don't fit in the socket buffers.
    const made = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25,noise=alls=60:allf=t,format=yuv420p', '-f', 'lavfi', '-i', 'sine',
      '-t', '40', '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '18', '-g', '50', '-c:a', 'aac', '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0',
      '-hls_segment_filename', path.join(root, 's%03d.ts'), path.join(root, 'all.m3u8')])
    expect(made.status, made.stderr?.toString()).toBe(0)
    // The same film encrypted, and as fMP4.
    fs.writeFileSync(path.join(root, 'film.key'), Buffer.from('ff00fe80c3280a0d9f92a0ffeeddccbb', 'hex'))
    fs.writeFileSync(path.join(root, 'keyinfo'), `film.key\n${path.join(root, 'film.key')}\n`)
    const copyAs = (...args) => {
      const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', path.join(root, 'all.m3u8'), '-t', '10', '-c', 'copy', '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0', ...args], { cwd: root })
      expect(r.status, r.stderr?.toString()).toBe(0)
    }
    copyAs('-hls_key_info_file', 'keyinfo', '-hls_segment_filename', 'e%03d.ts', 'encrypted.m3u8')
    copyAs('-hls_segment_type', 'fmp4', '-bsf:a', 'aac_adtstoasc', '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', 'f%03d.m4s', 'fmp4.m3u8')
    const vod = fs.readFileSync(path.join(root, 'all.m3u8'), 'utf8')
    const segs = vod.split('\n').map((l) => l.trim()).filter((l) => l.endsWith('.ts'))

    const holders = {}
    cdn = await listen((req, res) => {
      const link = req.url.split('/')[1]
      if (holders[link] && holders[link] !== req.socket) { hung++; return }
      if (!holders[link]) {
        holders[link] = req.socket
        req.socket.once('close', () => { holders[link] = null })
      }
      const name = path.basename(req.url.split('?')[0])
      if (name.endsWith('.m3u8')) res.setHeader('Content-Type', PLAYLIST)
      if (name === 'index.m3u8') {
        return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=1920x1080\nvideo.m3u8?q=1080\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720\nvideo.m3u8?q=720\n')
      }
      if (name === 'video.m3u8' && req.url.startsWith('/live/')) {
        const n = Math.min(segs.length, 4 + Math.floor((Date.now() - started) / 2000))
        const from = Math.max(0, n - 5)
        return res.end(['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:2', `#EXT-X-MEDIA-SEQUENCE:${from}`,
          ...segs.slice(from, n).flatMap((s) => ['#EXTINF:2.0,', s]), ''].join('\n'))
      }
      if (name === 'video.m3u8') return res.end(vod)
      const file = path.join(root, name)
      if (!fs.existsSync(file)) { res.statusCode = 404; return res.end() }
      res.setHeader('Content-Type', 'video/mp2t')
      fs.createReadStream(file).pipe(res)
    })
    // A film's link to 127.0.0.1 is refused, so its server gets a name.
    const lookup = dns.lookup
    vi.spyOn(dns, 'lookup').mockImplementation((host, ...rest) => lookup(host === 'cdn.test' ? '127.0.0.1' : host, ...rest))
    cdnUrl = `http://cdn.test:${cdn.address().port}`

    const client = { getBasePath: () => 'http://portal.example.com/c/', getHttpClient: () => null, streamHeadersFor: () => ({}) }
    appState = {
      client,
      internalUA: 'internal',
      selfUrl: (p) => `http://127.0.0.1:${app.address().port}${p}`,
      channelManager: {
        waitForChannel: async () => ({ uniqueId: '7', number: 7, name: 'Test', cmd: 'ffmpeg http://x' }),
        resolveStream: async () => ({ url: `http://127.0.0.1:${cdn.address().port}/live/index.m3u8`, type: 'hls' }),
        recordStreamSuccess: () => {}, recordStreamError: () => {}, invalidateResolved: () => {}, getRawStreamUrl: () => null,
      },
      vodManager: { client, getStreamUrl: async (id) => `${cdnUrl}/${id}/${id === 'film' ? 'index' : id}.m3u8?token=abc` },
    }
    const e = express()
    e.use('/proxy', proxyModule(appState))
    app = await listen(e)
  }, 60_000)

  afterAll(() => {
    vi.restoreAllMocks()
    for (const s of [cdn, app]) { s?.closeAllConnections(); s?.close() }
    if (root) fs.rmSync(root, { recursive: true, force: true })
  })

  /** FFmpeg's first `bytes` of output for a target, within 15 s. */
  const play = (target, startSec = 0, bytes = 20_000) => new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', FfmpegService.canvasArgs(target.url, target.headers, startSec, 'mp4', { oneRequest: target.proxied }), { stdio: ['ignore', 'pipe', 'pipe'] })
    let got = 0
    let err = ''
    const timer = setTimeout(() => { ff.kill('SIGKILL'); reject(new Error(`no video: ${err}`)) }, 15_000)
    ff.stderr.on('data', (d) => { err += d })
    ff.stdout.on('data', (d) => {
      got += d.length
      if (got < bytes) return
      clearTimeout(timer)
      ff.kill('SIGKILL')
      resolve(got)
    })
    ff.on('close', () => { clearTimeout(timer); reject(new Error(`ended after ${got} bytes: ${err}`)) })
  })

  it('plays a live channel', async () => {
    const target = await resolveCanvasTarget(appState, { type: 'live', id: '7' })
    expect(await play(target)).toBeGreaterThan(0)
    expect(hung).toBe(0)
  }, 30_000)

  it('reads the length of a film, starts it part way, and seeks', async () => {
    const film = () => resolveCanvasTarget(appState, { type: 'vod', videoId: 'film' })
    const info = await film()
    expect((await FfmpegService.probeCodecs(info.url, info.headers, { oneRequest: true })).duration).toBeCloseTo(40, 0)
    expect(await play(await film(), 20)).toBeGreaterThan(0)
    expect(await play(await film(), 6, 3_000_000)).toBeGreaterThan(0)   // several pieces
    expect(hung).toBe(0)
  }, 60_000)

  it("keeps a film's length under the provider's link, not under this server's own", async () => {
    const { url, headers } = await resolveCanvasTarget(appState, { type: 'vod', videoId: 'encrypted' })
    const probe = (sourceUrl, signal) => FfmpegService.probeCodecs(url, headers, { oneRequest: true, sourceUrl, signal })
    expect((await probe('http://portal-a.example/5.m3u8')).duration).toBeCloseTo(10, 0)
    // Stopped at once: only a kept answer has a length.
    const stopped = globalThis.AbortSignal.abort()
    expect((await probe('http://portal-a.example/5.m3u8', stopped))?.duration).toBeCloseTo(10, 0)
    expect((await probe('http://portal-b.example/5.m3u8', stopped))?.duration ?? null).toBeNull()
  }, 30_000)

  it.each(['encrypted', 'fmp4'])('plays a film whose HLS is %s', async (videoId) => {
    const target = await resolveCanvasTarget(appState, { type: 'vod', videoId })
    expect(target.proxied).toBe(true)
    expect(await play(target, 0, 1_000_000)).toBeGreaterThan(0)
    expect(hung).toBe(0)
  }, 30_000)
})
