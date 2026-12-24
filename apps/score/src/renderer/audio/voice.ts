import { decibels, playbackRate, type Instrument, type Region } from '@shared/instrument'
import { clamp, frequencyOf } from '@shared/song'
import type { Sample } from './samples'

export interface VoiceRequest {
  pitch: number
  velocity: number
  /** 컨텍스트 시각(초) */
  when: number
  duration: number
  /** 음이 시작된 뒤 지난 시간. 음 중간부터 재생할 때 쓴다. */
  elapsed?: number
}

export interface Voice {
  start: number
  end: number
  stop(when: number): void
}

const QUICK_FADE = 0.015
const velocityGain = (velocity: number) => (clamp(velocity, 1, 127) / 127) ** 2

function finish(gain: GainNode, sources: AudioScheduledSourceNode[], start: number, end: number): Voice {
  const last = sources[0]
  last.onended = () => gain.disconnect()
  return {
    start, end,
    stop(when) {
      const at = Math.max(when, gain.context.currentTime)
      gain.gain.cancelScheduledValues(at)
      gain.gain.setTargetAtTime(0, at, QUICK_FADE / 3)
      for (const source of sources) source.stop(at + QUICK_FADE * 2)
    },
  }
}

/** 샘플의 재생 속도를 바꿔 목표 음의 진동수로 낸다. */
export function playSample(
  output: AudioNode, instrument: Pick<Instrument, 'attack' | 'release' | 'gain' | 'oneShot'>, region: Region, sample: Sample,
  { pitch, velocity, when, duration, elapsed = 0 }: VoiceRequest,
): Voice | null {
  const { context } = output
  const rate = playbackRate(pitch, region)
  const { buffer } = sample
  const loop = instrument.oneShot ? null : sample.loop
  let offset = elapsed * rate
  if (loop && offset > loop.end) offset = loop.start + ((offset - loop.start) % (loop.end - loop.start))
  if (!loop && offset >= buffer.duration) return null

  const level = velocityGain(velocity) * decibels(region.gain + instrument.gain)
  const gain = new GainNode(context, { gain: 0 })
  const attack = elapsed ? 0.005 : Math.max(0.001, instrument.attack)
  gain.gain.setValueAtTime(0, when)
  gain.gain.linearRampToValueAtTime(level, when + attack)
  const natural = when + (buffer.duration - offset) / rate
  let end = natural
  if (!instrument.oneShot) {
    const release = when + Math.max(duration, attack)
    if (loop || release < natural) {
      gain.gain.setValueAtTime(level, release)
      gain.gain.setTargetAtTime(0, release, Math.max(0.005, instrument.release / 4))
      end = release + instrument.release * 1.5 + 0.02
      if (!loop) end = Math.min(end, natural)
    }
  }
  const source = new AudioBufferSourceNode(context, {
    buffer, playbackRate: rate, loop: Boolean(loop), loopStart: loop?.start ?? 0, loopEnd: loop?.end ?? 0,
  })
  source.connect(gain).connect(output)
  source.start(when, offset)
  source.stop(end)
  return finish(gain, [source], when, end)
}

const noise = new Map<number, AudioBuffer>()

function noiseBuffer(rate: number): AudioBuffer {
  let buffer = noise.get(rate)
  if (!buffer) {
    buffer = new AudioBuffer({ length: rate, sampleRate: rate })
    const samples = buffer.getChannelData(0)
    let seed = 1
    for (let index = 0; index < samples.length; index += 1) {
      seed = (seed * 16807) % 2147483647
      samples[index] = (seed / 2147483647) * 2 - 1
    }
    noise.set(rate, buffer)
  }
  return buffer
}

/** 악기가 없는 트랙의 합성음 */
export function playSynth(output: AudioNode, drums: boolean, { pitch, velocity, when, duration, elapsed = 0 }: VoiceRequest): Voice | null {
  const { context } = output
  const level = velocityGain(velocity) * 0.35
  if (drums) {
    if (elapsed) return null
    // 낮은 북은 음이 떨어지는 사인파, 나머지는 잡음
    const low = [35, 36, 41, 43, 45, 47, 48, 50].includes(pitch)
    const length = low ? 0.3 : [46, 49, 51, 52, 55, 57, 59].includes(pitch) ? 0.6 : 0.12
    const gain = new GainNode(context, { gain: 0 })
    gain.gain.setValueAtTime(level * (low ? 2 : 0.8), when)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + length)
    let source: AudioScheduledSourceNode
    if (low) {
      const oscillator = new OscillatorNode(context)
      const base = pitch <= 36 ? 50 : 60 + (pitch - 41) * 8
      oscillator.frequency.setValueAtTime(base * 3, when)
      oscillator.frequency.exponentialRampToValueAtTime(base, when + 0.06)
      oscillator.connect(gain)
      source = oscillator
    } else {
      const hiss = new AudioBufferSourceNode(context, { buffer: noiseBuffer(context.sampleRate), loop: true })
      const snare = [37, 38, 39, 40].includes(pitch)
      hiss.connect(new BiquadFilterNode(context, { type: snare ? 'bandpass' : 'highpass', frequency: snare ? 1800 : 7000, Q: 0.6 })).connect(gain)
      source = hiss
    }
    gain.connect(output)
    source.start(when)
    source.stop(when + length)
    return finish(gain, [source], when, when + length)
  }

  const frequency = frequencyOf(pitch)
  const gain = new GainNode(context, { gain: 0 })
  const release = when + Math.max(duration, 0.02)
  gain.gain.setValueAtTime(0, when)
  gain.gain.linearRampToValueAtTime(level, when + 0.012)
  gain.gain.setTargetAtTime(level * 0.6, when + 0.012, 0.25)
  gain.gain.cancelAndHoldAtTime(release)
  gain.gain.setTargetAtTime(0, release, 0.05)
  const end = release + 0.3
  const filter = new BiquadFilterNode(context, { type: 'lowpass', frequency: Math.min(frequency * 5, context.sampleRate / 2.2), Q: 0.3 })
  filter.connect(gain).connect(output)
  const sources = (['triangle', 'sawtooth'] as const).map((type, index) => {
    const oscillator = new OscillatorNode(context, { type, frequency })
    oscillator.connect(new GainNode(context, { gain: index ? 0.2 : 0.8 })).connect(filter)
    oscillator.start(when)
    oscillator.stop(end)
    return oscillator
  })
  return finish(gain, sources, when, end)
}
