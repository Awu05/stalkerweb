import { afterEach, describe, expect, it } from 'vitest'
import http from 'node:http'
import { oneVariant, pickVariant } from '../lib/hlsVariant.js'

const master = (...variants) => `#EXTM3U\n${variants.map(([attrs, uri]) => `#EXT-X-STREAM-INF:${attrs}\n${uri}`).join('\n')}\n`

describe('pickVariant', () => {
  it.each([
    ['the smallest that is tall enough', [['BANDWIDTH=9,RESOLUTION=3840x2160', '4k'], ['BANDWIDTH=5,RESOLUTION=1280x720', '720'], ['BANDWIDTH=1,RESOLUTION=640x360', '360']], '720'],
    ['the tallest when none is', [['BANDWIDTH=1,RESOLUTION=640x360', '360'], ['BANDWIDTH=2,RESOLUTION=854x480', '480']], '480'],
    ['the best bandwidth without sizes', [['BANDWIDTH=1', 'low'], ['BANDWIDTH=2', 'high']], 'high'],
  ])('takes %s', (_name, variants, uri) => {
    expect(pickVariant(master(...variants), 720)).toBe(uri)
  })

  it('takes none from a playlist of segments, or when the sound is a separate track', () => {
    expect(pickVariant('#EXTM3U\n#EXTINF:2,\na.ts\n', 720)).toBeNull()
    const text = master(['BANDWIDTH=1,AUDIO="a"', 'v']).replace('#EXTM3U\n', '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",DEFAULT=YES,URI="sound.m3u8"\n')
    expect(pickVariant(text, 720)).toBeNull()
  })
})

describe('oneVariant', () => {
  let server
  afterEach(() => { server.closeAllConnections(); server.close() })
  const serve = async (handler) => {
    server = http.createServer(handler)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${server.address().port}/a/index`
  }

  it('gives the full URL of the quality it picked', async () => {
    const url = await serve((req, res) => res.setHeader('Content-Type', 'application/vnd.apple.mpegurl').end(req.url.includes('v.m3u8') ? '#EXTM3U\n#EXTINF:2,\na.ts\n' : master(['BANDWIDTH=1', 'v.m3u8?t=1'])))
    expect(await oneVariant(url, {}, 720)).toBe(new URL('v.m3u8?t=1', url).href)
  })

  it('leaves an endless raw stream alone, and lets go of it', async () => {
    let closed
    const gone = new Promise((resolve) => { closed = resolve })
    const url = await serve((_req, res) => { res.on('close', closed); res.setHeader('Content-Type', 'video/mp2t'); res.write('G') })
    expect(await oneVariant(url, {}, 720)).toBeNull()
    await gone
  })

  it('gives up on a stream that does not answer', async () => {
    const url = await serve(() => {})
    await expect(oneVariant(url, {}, 720, { timeoutMs: 50 })).rejects.toThrow('did not answer in time')
  })

  it('fails on an error answer', async () => {
    const url = await serve((_req, res) => { res.statusCode = 502; res.end() })
    await expect(oneVariant(url, {}, 720)).rejects.toThrow('502')
  })
})
