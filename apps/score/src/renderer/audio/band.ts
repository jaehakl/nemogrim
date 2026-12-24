import { pickRegion, resolveInstrument, turnOf, type Instrument, type Region } from '@shared/instrument'
import { audibleTracks, type Note, type Song, type Track } from '@shared/song'
import { loadSample, type Sample } from './samples'
import { playSample, playSynth, type Voice, type VoiceRequest } from './voice'

const pickFor = (instrument: Instrument, pitch: number, velocity: number, id: string) => pickRegion(instrument, pitch, velocity, turnOf(id))

/**
 * 트랙마다 악기, 음량, 좌우를 맡아 음표를 소리로 바꾼다.
 * 실시간 재생과 파일로 내보내기가 함께 쓰므로 둘의 소리가 같다.
 */
export class Band {
  private readonly strips = new Map<string, { gain: GainNode; pan: StereoPannerNode }>()
  private samples = new Map<Region, Sample>()
  private instruments: Instrument[] = []

  constructor(private readonly context: BaseAudioContext, private readonly output: AudioNode) {}

  /** 음량과 좌우를 곡에 맞춘다. */
  sync(song: Song): void {
    const audible = new Set(audibleTracks(song.tracks))
    const ids = new Set(song.tracks.map((track) => track.id))
    for (const [id, strip] of this.strips) {
      if (ids.has(id)) continue
      strip.pan.disconnect()
      this.strips.delete(id)
    }
    for (const track of song.tracks) {
      const level = audible.has(track) ? track.volume ** 2 : 0
      const strip = this.strips.get(track.id)
      if (strip) {
        strip.gain.gain.setTargetAtTime(level, this.context.currentTime, 0.01)
        strip.pan.pan.setTargetAtTime(track.pan, this.context.currentTime, 0.01)
      } else {
        const pan = new StereoPannerNode(this.context, { pan: track.pan })
        const gain = new GainNode(this.context, { gain: level })
        gain.connect(pan).connect(this.output)
        this.strips.set(track.id, { gain, pan })
      }
    }
  }

  /** 곡에 쓰이는 샘플을 모두 읽는다. 읽지 못한 파일 이름을 돌려준다. */
  async prepare(song: Song, instruments: Instrument[], onProgress?: (done: number, total: number) => void): Promise<string[]> {
    // 악기가 바뀌면 새로 모은 뒤에 한꺼번에 바꿔, 읽는 동안에도 앞의 소리가 이어지게 한다.
    const samples = instruments === this.instruments ? this.samples : new Map<Region, Sample>()
    const needed = new Map<Region, Instrument>()
    for (const track of song.tracks) {
      const instrument = resolveInstrument(track, instruments)
      if (!instrument) continue
      for (const note of track.notes) {
        const region = pickFor(instrument, note.pitch, note.velocity, note.id)
        if (region && !samples.has(region)) needed.set(region, instrument)
      }
    }
    const failed: string[] = []
    let done = 0
    await Promise.all([...needed].map(async ([region, instrument]) => {
      try {
        samples.set(region, await loadSample(instrument, region))
      } catch {
        failed.push(region.file)
      }
      done += 1
      onProgress?.(done, needed.size)
    }))
    this.instruments = instruments
    this.samples = samples
    return failed
  }

  play(track: Track, note: Pick<Note, 'id' | 'pitch' | 'velocity'>, timing: Omit<VoiceRequest, 'pitch' | 'velocity'>, output?: AudioNode): Voice | null {
    const target = output ?? this.strips.get(track.id)?.gain
    if (!target) return null
    const request = { ...timing, pitch: note.pitch, velocity: note.velocity }
    const instrument = resolveInstrument(track, this.instruments)
    if (!instrument) return playSynth(target, track.drums, request)
    const region = pickFor(instrument, note.pitch, note.velocity, note.id)
    if (!region) return instrument.drums ? playSynth(target, true, request) : null
    const sample = this.samples.get(region)
    return sample ? playSample(target, instrument, region, sample, request) : null
  }
}
