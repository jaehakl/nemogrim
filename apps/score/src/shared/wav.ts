export interface Pcm {
  rate: number
  /** 채널마다 -1~1 */
  channels: Float32Array[]
}

export function readWav(bytes: Uint8Array): Pcm {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('WAV 파일이 아닙니다')
  let format = 0
  let count = 0
  let rate = 0
  let bits = 0
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = view.getUint32(at + 4, true)
    const body = at + 8
    if (tag(at) === 'fmt ') {
      format = view.getUint16(body, true)
      count = view.getUint16(body + 2, true)
      rate = view.getUint32(body + 4, true)
      bits = view.getUint16(body + 14, true)
      if (format === 0xfffe) format = view.getUint16(body + 24, true)
    } else if (tag(at) === 'data') {
      const width = bits / 8
      const read =
        format === 3 && bits === 32 ? (place: number) => view.getFloat32(place, true)
        : format !== 1 ? null
        : bits === 16 ? (place: number) => view.getInt16(place, true) / 32768
        : bits === 24 ? (place: number) => ((view.getUint8(place) | (view.getInt16(place + 1, true) << 8)) / 8388608)
        : bits === 32 ? (place: number) => view.getInt32(place, true) / 2147483648
        : null
      if (!read || !count) throw new Error('지원하지 않는 WAV 형식입니다')
      const frames = Math.floor(Math.min(size, bytes.length - body) / (width * count))
      const channels = Array.from({ length: count }, (_, channel) => {
        const samples = new Float32Array(frames)
        for (let frame = 0; frame < frames; frame += 1) samples[frame] = read(body + (frame * count + channel) * width)
        return samples
      })
      return { rate, channels }
    }
    at = body + size + (size & 1)
  }
  throw new Error('WAV 파일에 소리가 없습니다')
}

export function toMono({ channels }: Pcm): Float32Array {
  if (channels.length === 1) return channels[0]
  return channels[0].map((_, index) => channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length)
}

/** 24비트 PCM. gain을 곱해 저장한다. */
export function writeWav({ rate, channels }: Pcm, gain = 1): Uint8Array {
  const frames = channels[0].length
  const block = channels.length * 3
  const bytes = new Uint8Array(44 + frames * block)
  const view = new DataView(bytes.buffer)
  const tag = (at: number, text: string) => bytes.set(new TextEncoder().encode(text), at)
  tag(0, 'RIFF')
  view.setUint32(4, 36 + frames * block, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels.length, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * block, true)
  view.setUint16(32, block, true)
  view.setUint16(34, 24, true)
  tag(36, 'data')
  view.setUint32(40, frames * block, true)
  let at = 44
  for (let frame = 0; frame < frames; frame += 1) {
    for (const channel of channels) {
      const value = Math.max(-8388608, Math.min(8388607, Math.round(channel[frame] * gain * 8388607)))
      bytes[at] = value & 0xff
      bytes[at + 1] = (value >> 8) & 0xff
      bytes[at + 2] = (value >> 16) & 0xff
      at += 3
    }
  }
  return bytes
}
