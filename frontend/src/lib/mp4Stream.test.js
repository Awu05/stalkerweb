import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import Mp4Stream from './mp4Stream'

// 6 s from FFmpeg, as canvasArgs(…, 'mp4') sends it: 10 fps, 48 kHz stereo, a fragment a second.
const sample = readFileSync(new URL('./fixtures/canvas-sample.mp4', import.meta.url))

function read(pieceSize, renewAfter) {
  const got = { tracks: [], video: [], audio: [], files: new Set() }
  const stream = new Mp4Stream({
    renewAfter,
    onTracks: (t) => got.tracks.push(t),
    onSamples: (kind, samples) => got[kind].push(...samples.map((s) => ({ at: s.cts / s.timescale, data: [...s.data] }))),
  })
  for (let i = 0; i < sample.length; i += pieceSize) {
    stream.push(new Uint8Array(sample.subarray(i, i + pieceSize)).buffer)
    got.files.add(stream.file)
  }
  return got
}

describe('Mp4Stream', () => {
  it('gives the decoder configs once, and every sample', () => {
    const { tracks, video, audio } = read(sample.length)
    expect(tracks).toHaveLength(1)
    expect(tracks[0].video.codec).toMatch(/^avc1\.64/)
    expect(tracks[0].video.description[0]).toBe(1)   // an avcC's version
    expect(tracks[0].audio).toMatchObject({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2 })
    expect(tracks[0].audio.description.length).toBeGreaterThan(0)
    expect(video).toHaveLength(60)
    video.forEach((s, i) => expect(Math.abs(s.at - i / 10)).toBeLessThan(0.03))   // the sound's lead-in shifts them 21 ms
    expect(audio.length).toBeGreaterThanOrEqual(281)
  })

  it.each([1, 7, 1000, 5000])('gives the same in pieces of %i bytes, across MP4Box files', (size) => {
    const whole = read(sample.length)
    const pieces = read(size, 2)
    expect(pieces.files.size).toBeGreaterThan(2)
    expect(pieces.tracks).toEqual(whole.tracks)
    expect(pieces.video).toEqual(whole.video)
    expect(pieces.audio).toEqual(whole.audio)
  })

  it('refuses what is not MP4', () => {
    expect(() => new Mp4Stream({}).push(new ArrayBuffer(16))).toThrow('unreadable stream')
  })
})
