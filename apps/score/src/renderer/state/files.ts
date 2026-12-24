import { programName } from '@shared/gm'
import { detectKey } from '@shared/key'
import { readMidi, type Imported } from '@shared/midi'
import { readMusicXml } from '@shared/musicxml/read'
import { dropLeadingBars } from '@shared/song'
import type { TranscribeResult } from '@shared/types'
import { api, errorText } from '../lib/api'
import { createAndOpen } from './editor'
import { toast } from './feedback'

const SCORES = /\.(midi?|musicxml|xml|mxl)$/i
const AUDIO = /\.(wav|mp3|flac|ogg|opus|m4a|aac|aiff?|wma|mp4|mkv|webm|mov)$/i

export const isScore = (path: string) => SCORES.test(path)
export const isAudio = (path: string) => AUDIO.test(path)

/** MIDI와 MusicXML을 저마다 새 곡으로 연다. */
export async function importFiles(paths: string[] | null): Promise<void> {
  for (const { name, data } of await api.openScores(paths)) {
    try {
      const imported: Imported = /\.midi?$/i.test(name) ? readMidi(data) : readMusicXml(data, new DOMParser())
      const { song, warnings } = imported
      // 조표가 없는 MIDI는 다장조로 적혀 있어 임시표투성이가 된다.
      if (/\.midi?$/i.test(name) && song.keys.length === 1 && song.keys[0].fifths === 0 && !song.keys[0].minor) song.keys = [{ tick: 0, ...detectKey(song.tracks) }]
      await createAndOpen(imported.title || name.replace(/\.[^.]+$/, ''), song)
      if (warnings.length) toast(`${name}에서 옮기지 못했거나 달라진 것: ${warnings.join(', ')}`, { action: { label: '확인', run: () => {} } })
    } catch (error) {
      toast(`${name}: ${errorText(error)}`, { tone: 'error' })
    }
  }
}

const TRANSCRIBED_VELOCITY = 90
/** MuScriptor는 플루트 계열을 모두 피콜로로 적는다. */
const PICCOLO = 72
const FLUTE = 73

/** 추출한 MIDI를 원본 음원과 이어진 새 곡으로 연다. */
export async function openTranscription({ midi, name, path, offset }: TranscribeResult): Promise<number> {
  const { song } = readMidi(midi)
  const tracks = song.tracks.map((track) => {
    const program = track.program === PICCOLO ? FLUTE : track.program
    return { ...track, name: programName(program, track.drums), program, volume: 0.8, notes: track.notes.map((note) => ({ ...note, velocity: TRANSCRIBED_VELOCITY })) }
  })
  await createAndOpen(name, dropLeadingBars({
    ...song, tracks, keys: [{ tick: 0, ...detectKey(tracks) }], reference: { path, name: path.split(/[\\/]/).at(-1) ?? name, offset },
  }))
  return tracks.reduce((sum, track) => sum + track.notes.length, 0)
}
