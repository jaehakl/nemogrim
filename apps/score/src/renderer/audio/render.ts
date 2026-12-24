import type { Instrument } from '@shared/instrument'
import { audibleTracks, songEnd, soundingEnd, TempoMap, type Song } from '@shared/song'
import { writeWav } from '@shared/wav'
import { Band } from './band'

export const SAMPLE_RATE = 44100
const LONGEST_SECONDS = 60 * 60
const TAIL = 6
/** 가장 큰 소리를 -1dBFS에 맞춘다. */
const PEAK = 10 ** (-1 / 20)

export interface Rendered {
  channels: Float32Array[]
  rate: number
  peak: number
  failed: string[]
}

export async function renderSong(song: Song, instruments: Instrument[], onProgress?: (done: number, total: number) => void): Promise<Rendered> {
  const tempo = new TempoMap(song.tempos)
  const length = tempo.seconds(songEnd(song))
  if (!length) throw new Error('음표가 없는 곡입니다')
  if (length > LONGEST_SECONDS) throw new Error('한 시간이 넘는 곡은 음원으로 저장할 수 없습니다')
  const context = new OfflineAudioContext(2, Math.ceil((length + TAIL) * SAMPLE_RATE), SAMPLE_RATE)
  const band = new Band(context, context.destination)
  const heard = { ...song, tracks: audibleTracks(song.tracks) }
  band.sync(heard)
  const failed = await band.prepare(heard, instruments, onProgress)
  for (const track of heard.tracks) {
    for (const note of track.notes) {
      const when = tempo.seconds(note.tick)
      band.play(track, note, { when, duration: tempo.seconds(soundingEnd(note, track.pedals)) - when })
    }
  }
  const buffer = await context.startRendering()
  let channels = [buffer.getChannelData(0), buffer.getChannelData(1)]
  let peak = 0
  let last = 0
  for (const samples of channels) {
    for (let index = 0; index < samples.length; index += 1) {
      const level = Math.abs(samples[index])
      if (level > peak) peak = level
      if (level > 0.0003 && index > last) last = index
    }
  }
  if (!peak) throw new Error('들리는 소리가 없습니다. 음소거와 음량을 확인하세요.')
  channels = channels.map((samples) => samples.subarray(0, Math.min(samples.length, last + SAMPLE_RATE / 4)))
  return { channels, rate: SAMPLE_RATE, peak, failed }
}

export const toWav = ({ channels, rate, peak }: Rendered) => writeWav({ channels, rate }, PEAK / peak)
