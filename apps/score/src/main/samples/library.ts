import { mkdir, readFile, rm } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative } from 'node:path'
import { spreadRegions, type Region } from '@shared/instrument'
import { detectPitch, findLoop, pitchFromName } from '@shared/pitch'
import type { AddedSample } from '@shared/types'
import { readWav, toMono } from '@shared/wav'
import type { Store } from '../library/store'
import { run } from '../media/ffmpeg'

export const AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'ogg', 'opus', 'm4a', 'aac', 'aif', 'aiff', 'wma']
const LONGEST_SECONDS = 60
const FIRST_DRUM_KEY = 36

const sameRange = (a: Region, b: Region) => a.low === b.low && a.high === b.high

export class SampleLibrary {
  constructor(private readonly root: string, private readonly store: Store) {}

  folder(name: string): string {
    return join(this.root, name)
  }

  /** 앱이 관리하는 폴더 밖은 읽지 않는다. */
  read(folder: string, file: string): Promise<Buffer> {
    const path = join(this.root, folder, file)
    const inside = relative(this.root, path)
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error('샘플 경로가 올바르지 않습니다')
    return readFile(path)
  }

  /** 음원을 WAV로 바꿔 복사하고 원래 음과 반복 구간을 찾아 악기에 더한다. */
  async add(id: number, paths: string[]): Promise<AddedSample[]> {
    const instrument = this.store.instrument(id)
    if (instrument.source !== 'user') throw new Error('기본 악기에는 샘플을 더할 수 없습니다. 새 악기를 만드세요.')
    const folder = this.folder(instrument.folder)
    await mkdir(folder, { recursive: true })
    const added: Region[] = []
    const results: AddedSample[] = []
    const used = new Set(instrument.regions.map((region) => region.root))
    for (const path of paths) {
      const name = basename(path)
      const file = `${crypto.randomUUID().slice(0, 8)}_${basename(path, extname(path)).replace(/[^\p{L}\p{N}#_-]+/gu, '_').slice(0, 60)}.wav`
      try {
        await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', path, '-map', '0:a:0', '-t', String(LONGEST_SECONDS),
          // 앞의 무음은 소리가 늦게 나게 하므로 잘라 낸다.
          '-af', 'silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.004,aformat=channel_layouts=mono|stereo',
          '-ar', '44100', '-c:a', 'pcm_s16le', '-map_metadata', '-1', join(folder, file)], { timeoutMs: 60_000 })
        const pcm = readWav(await readFile(join(folder, file)))
        const mono = toMono(pcm)
        if (mono.length < pcm.rate * 0.02) throw new Error('소리가 없는 파일입니다')
        const region: Region = {
          file, low: 0, high: 127, root: 60, cents: 0, velocityLow: 0, velocityHigh: 127, gain: 0, loop: null,
        }
        let pitch: AddedSample['pitch'] = 'none'
        if (instrument.drums) {
          let key = FIRST_DRUM_KEY
          while (used.has(key) && key < 127) key += 1
          region.root = key
          pitch = 'detected'
        } else {
          const heard = detectPitch(mono, pcm.rate)
          const named = pitchFromName(name)
          if (heard) Object.assign(region, heard)
          else if (named !== null) region.root = named
          pitch = heard ? 'detected' : named !== null ? 'name' : 'none'
          region.loop = findLoop(mono, pcm.rate)
        }
        used.add(region.root)
        added.push(region)
        results.push({ name, pitch, error: null })
      } catch (error) {
        await rm(join(folder, file), { force: true })
        results.push({ name, pitch: 'none', error: error instanceof Error ? error.message : String(error) })
      }
    }
    if (added.length) {
      // 변환하는 동안 화면에서 고친 것을 잃지 않도록 다시 읽는다. 손으로 정한 음 범위는 그대로 둔다.
      const { regions, drums } = this.store.instrument(id)
      const automatic = spreadRegions(regions, drums).every((region, index) => sameRange(region, regions[index]))
      const all = [...regions, ...added]
      const spread = spreadRegions(all, drums)
      this.store.updateInstrument(id, {
        regions: automatic ? spread : [...regions, ...spread.slice(regions.length)],
      })
    }
    return results
  }

  async remove(id: number): Promise<void> {
    const instrument = this.store.instrument(id)
    this.store.deleteInstrument(id)
    if (instrument.source === 'user') await rm(this.folder(instrument.folder), { recursive: true, force: true })
  }

  /** 악기에서 뺀 샘플 파일을 지운다. */
  async prune(id: number, before: Region[]): Promise<void> {
    const instrument = this.store.instrument(id)
    if (instrument.source !== 'user') return
    const kept = new Set(instrument.regions.map((region) => region.file))
    await Promise.all(before.filter((region) => !kept.has(region.file))
      .map((region) => rm(join(this.folder(instrument.folder), region.file), { force: true })))
  }
}
