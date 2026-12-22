import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { SUBTITLE_EXTENSIONS } from '@shared/subtitles'
import type { SubtitleData, SubtitleSource, Video } from '@shared/types'
import { run } from './ffmpeg'

const MAX_BYTES = 20 * 1024 * 1024

/** 같은 폴더에서 이름이 같은 자막(`영화.srt`, `영화.ko.srt`)과 내장 텍스트 자막을 찾는다. */
export async function listSubtitles(video: Video): Promise<SubtitleSource[]> {
  const stem = basename(video.path, extname(video.path)).toLowerCase()
  const names = await readdir(dirname(video.path)).catch(() => [])
  const files = names.filter((name) => {
    const ext = extname(name).toLowerCase()
    const own = basename(name, extname(name)).toLowerCase()
    return ext in SUBTITLE_EXTENSIONS && (own === stem || own.startsWith(`${stem}.`))
  }).sort((a, b) => a.length - b.length)
  return [
    ...files.map((name) => ({ key: `file:${name}`, label: name })),
    ...video.subtitleTracks.map((track, order) => ({
      key: `track:${track.index}`,
      label: `내장 ${order + 1}${track.language ? ` (${track.language})` : ''}${track.title ? ` ${track.title}` : ''}`,
    })),
  ]
}

export async function readSubtitle(video: Video, key: string): Promise<SubtitleData> {
  const source = (await listSubtitles(video)).find((item) => item.key === key)
  if (!source) throw new Error('자막을 찾을 수 없습니다')
  if (key.startsWith('file:')) return readSubtitleFile(join(dirname(video.path), key.slice(5)))
  const bytes = await run('ffmpeg', ['-v', 'error', '-nostdin', '-i', video.path, '-map', `0:${key.slice(6)}`,
    '-f', 'srt', 'pipe:1'], { timeoutMs: 120_000 })
  return { label: source.label, format: 'srt', bytes }
}

export async function readSubtitleFile(path: string): Promise<SubtitleData> {
  const format = SUBTITLE_EXTENSIONS[extname(path).toLowerCase()]
  if (!format) throw new Error('지원하지 않는 자막 형식입니다')
  if ((await stat(path)).size > MAX_BYTES) throw new Error('자막 파일이 너무 큽니다')
  return { label: basename(path), format, bytes: await readFile(path) }
}
