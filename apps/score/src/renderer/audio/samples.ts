import type { Instrument, Region } from '@shared/instrument'
import { readWav } from '@shared/wav'
import { api } from '../lib/api'

export interface Sample {
  buffer: AudioBuffer
  /** 초. 이음매를 다듬은 뒤의 반복 구간 */
  loop: { start: number; end: number } | null
}

const CACHE_LIMIT = 1.5 * 1024 ** 3
const LONGEST_FADE = 0.12

const cache = new Map<string, Promise<Sample>>()
const sizes = new Map<string, number>()

const keyOf = (instrument: Pick<Instrument, 'folder'>, { file, loop }: Region) => `${instrument.folder}/${file}|${loop ? `${loop.start}-${loop.end}` : ''}`

/** 반복 구간의 끝부분에 시작 앞부분을 겹쳐, 끝에서 처음으로 돌아갈 때 끊기지 않게 한다. */
export function smoothLoop(samples: Float32Array, start: number, end: number, fade: number): void {
  for (let index = 0; index < fade; index += 1) {
    const mix = (index + 1) / fade
    const at = end - fade + index
    samples[at] = samples[at] * (1 - mix) + samples[start - fade + index] * mix
  }
}

async function load(instrument: Pick<Instrument, 'folder'>, region: Region): Promise<Sample> {
  const { rate, channels } = readWav(await api.readSample(instrument.folder, region.file))
  const length = channels[0].length
  let loop: Sample['loop'] = null
  if (region.loop) {
    const start = Math.round(region.loop.start * rate)
    const end = Math.min(length - 1, Math.round(region.loop.end * rate))
    if (end - start > rate * 0.01) {
      const fade = Math.min(start, Math.floor((end - start) / 2), Math.round(rate * LONGEST_FADE))
      for (const samples of channels) smoothLoop(samples, start, end, fade)
      loop = { start: start / rate, end: end / rate }
    }
  }
  const buffer = new AudioBuffer({ length, numberOfChannels: Math.min(2, channels.length), sampleRate: rate })
  channels.slice(0, 2).forEach((samples, channel) => buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, channel))
  return { buffer, loop }
}

/** 한 번 읽은 샘플은 기억한다. 가득 차면 오래전에 쓴 것부터 버린다. */
export function loadSample(instrument: Pick<Instrument, 'folder'>, region: Region): Promise<Sample> {
  const key = keyOf(instrument, region)
  let sample = cache.get(key)
  if (sample) {
    cache.delete(key)
  } else {
    sample = load(instrument, region)
    sample.then(({ buffer }) => {
      sizes.set(key, buffer.length * buffer.numberOfChannels * 4)
      let total = [...sizes.values()].reduce((sum, size) => sum + size, 0)
      for (const old of cache.keys()) {
        if (total <= CACHE_LIMIT || old === key) break
        total -= sizes.get(old) ?? 0
        sizes.delete(old)
        cache.delete(old)
      }
    }, () => cache.delete(key))
  }
  cache.set(key, sample)
  return sample
}
