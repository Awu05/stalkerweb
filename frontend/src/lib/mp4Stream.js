import { createFile, DataStream, Endianness } from 'mp4box'

const RENEW_FRAGMENTS = 60   // about a minute

/** Cuts a byte stream into whole top-level MP4 boxes. */
class BoxReader {
  chunks = []
  length = 0
  need = 8   // a box's size and type

  /** The boxes `data` (an ArrayBuffer) completes, as { type, bytes }. */
  push(data) {
    this.chunks.push(new Uint8Array(data))
    this.length += data.byteLength
    const boxes = []
    while (this.length >= this.need) {
      const all = this.join()
      const size = new DataView(all.buffer, all.byteOffset).getUint32(0)
      if (size < 8) throw new Error('unreadable stream')
      if (this.length < size) { this.need = size; break }
      boxes.push({ type: String.fromCharCode(...all.subarray(4, 8)), bytes: all.slice(0, size) })
      this.chunks = [all.subarray(size)]
      this.length -= size
      this.need = 8
    }
    return boxes
  }

  join() {
    if (this.chunks.length > 1) {
      const all = new Uint8Array(this.length)
      let at = 0
      for (const chunk of this.chunks) { all.set(chunk, at); at += chunk.length }
      this.chunks = [all]
    }
    return this.chunks[0]
  }
}

const entryOf = (file, track) => file.getTrackById(track.id).mdia.minf.stbl.stsd.entries[0]

function videoConfig(file, track) {
  const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN)
  entryOf(file, track).avcC.write(stream)
  return { codec: track.codec, description: new Uint8Array(stream.buffer, 8) }   // without the box header
}

const audioConfig = (file, track) => ({
  codec: track.codec,
  sampleRate: track.audio.sample_rate,
  numberOfChannels: track.audio.channel_count,
  description: entryOf(file, track).esds?.esd?.descs?.[0]?.descs?.[0]?.data,
})

/**
 * Splits a fragmented MP4 as it arrives, however long it runs. MP4Box keeps
 * every fragment it has read and gets slower with each, so a new one takes over
 * regularly, starting from the same header. It only gets whole boxes, so it has
 * handed over all it read by then.
 *
 *   onTracks({ video, audio })  the decoder configs; null for a missing track
 *   onSamples(kind, samples)    'video' or 'audio', in order
 */
export default class Mp4Stream {
  constructor({ onTracks, onSamples, renewAfter = RENEW_FRAGMENTS }) {
    Object.assign(this, { onTracks, onSamples, renewAfter })
    this.reader = new BoxReader()
    this.header = []
    this.announced = false
    this.open()
  }

  push(data) {
    for (const { type, bytes } of this.reader.push(data)) {
      if (type === 'ftyp' || type === 'moov') this.header.push(bytes)
      if (type === 'moof' && ++this.fragments > this.renewAfter) {
        this.open()
        this.fragments = 1
        for (const box of this.header) this.append(box)
      }
      this.append(bytes)
    }
  }

  open() {
    const file = createFile()
    this.file = file
    this.bytes = 0
    this.fragments = 0
    file.onError = (_module, message) => { throw new Error(message) }
    file.onReady = ({ videoTracks: [video], audioTracks: [audio] }) => {
      if (!this.announced) {
        this.announced = true
        this.onTracks({ video: video ? videoConfig(file, video) : null, audio: audio ? audioConfig(file, audio) : null })
      }
      if (video) file.setExtractionOptions(video.id, 'video', { nbSamples: 5 })
      if (audio) file.setExtractionOptions(audio.id, 'audio', { nbSamples: 5 })
      file.start()
    }
    file.onSamples = (id, kind, samples) => {
      this.onSamples(kind, samples)
      file.releaseUsedSamples(id, samples.at(-1).number + 1)
    }
  }

  append(bytes) {
    const { buffer } = bytes.slice()   // MP4Box marks and keeps what it's given
    buffer.fileStart = this.bytes
    this.bytes += buffer.byteLength
    this.file.appendBuffer(buffer)
  }
}
