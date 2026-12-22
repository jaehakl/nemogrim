import type { AudioTrack, PlaybackMode, SubtitleTrack } from '@shared/types'
import { run } from './ffmpeg'

export interface MediaInfo {
  kind: 'video' | 'audio'
  format: string
  durationMs: number
  /** 실제 영상 스트림 번호. 앨범 표지는 제외한다. */
  videoIndex: number | null
  coverIndex: number | null
  videoCodec: string | null
  pixelFormat: string | null
  width: number | null
  height: number | null
  fps: number | null
  audioTracks: AudioTrack[]
  subtitleTracks: SubtitleTrack[]
}

interface ProbeStream {
  index: number
  codec_type?: string
  codec_name?: string
  pix_fmt?: string
  width?: number
  height?: number
  sample_aspect_ratio?: string
  avg_frame_rate?: string
  r_frame_rate?: string
  duration?: string
  channels?: number
  disposition?: Record<string, number>
  tags?: Record<string, string>
  side_data_list?: { rotation?: number }[]
}

export interface ProbeOutput {
  streams?: ProbeStream[]
  format?: { format_name?: string; duration?: string }
}

/** ffprobe가 미디어처럼 읽어 버리는 그림·글자 형식 */
const NOT_MEDIA = /^(tty|image2|.*_pipe|srt|ass|webvtt|sami|lrc|ico|subviewer1?|microdvd|txt)$/
const TEXT_SUBTITLES = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text'])

function parseRate(value: string | undefined): number | null {
  const [num, den = '1'] = (value ?? '').split('/')
  const rate = Number(num) / Number(den)
  return Number.isFinite(rate) && rate > 0 && rate < 1000 ? rate : null
}

export function parseProbe(data: ProbeOutput): Omit<MediaInfo, 'durationMs'> & { durationMs: number | null } {
  const format = data.format?.format_name ?? ''
  const streams = data.streams ?? []
  if (NOT_MEDIA.test(format)) throw new Error('영상이나 음성 파일이 아닙니다')

  const videos = streams.filter((stream) => stream.codec_type === 'video')
  const cover = videos.find((stream) => stream.disposition?.attached_pic)
  const video = videos.find((stream) => !stream.disposition?.attached_pic)
  const audio = streams.filter((stream) => stream.codec_type === 'audio')
  if (!video && !audio.length) throw new Error('영상이나 음성 스트림을 찾을 수 없습니다')

  const rotation = Math.abs(video?.side_data_list?.find((item) => item.rotation !== undefined)?.rotation ?? 0)
  const [sarNum, sarDen] = (video?.sample_aspect_ratio ?? '1:1').split(':').map(Number)
  const displayWidth = video?.width ? Math.round(video.width * (sarNum && sarDen ? sarNum / sarDen : 1)) : null
  const size = [displayWidth, video?.height || null]
  if (rotation % 180 === 90) size.reverse()

  const duration = Number(data.format?.duration ?? video?.duration ?? audio[0]?.duration)
  const label = (stream: ProbeStream) => ({
    index: stream.index,
    codec: stream.codec_name ?? 'unknown',
    language: stream.tags?.language && stream.tags.language !== 'und' ? stream.tags.language : null,
    title: stream.tags?.title ?? null,
  })
  return {
    kind: video ? 'video' : 'audio',
    format,
    durationMs: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) : null,
    videoIndex: video?.index ?? null,
    coverIndex: cover?.index ?? null,
    videoCodec: video?.codec_name ?? null,
    pixelFormat: video?.pix_fmt ?? null,
    width: size[0],
    height: size[1],
    fps: video ? (parseRate(video.avg_frame_rate) ?? parseRate(video.r_frame_rate)) : null,
    audioTracks: audio.map((stream) => ({ ...label(stream), channels: stream.channels ?? null })),
    subtitleTracks: streams
      .filter((stream) => stream.codec_type === 'subtitle' && TEXT_SUBTITLES.has(stream.codec_name ?? ''))
      .map(label),
  }
}

/** 길이 정보가 없는 파일(원시 스트림 등)은 패킷을 끝까지 읽어 길이를 구한다. */
async function measureDuration(path: string): Promise<number> {
  let last = 0
  await run('ffmpeg', ['-v', 'error', '-nostdin', '-i', path, '-map', '0:v:0?', '-map', '0:a:0?', '-c', 'copy',
    '-f', 'null', '-progress', 'pipe:1', '-'], {
    timeoutMs: 300_000,
    onStdout: (text) => {
      for (const match of text.matchAll(/out_time_us=(\d+)/g)) last = Number(match[1])
    },
  })
  return Math.round(last / 1000)
}

export async function probe(path: string): Promise<MediaInfo> {
  const output = await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path],
    { timeoutMs: 60_000 })
  const info = parseProbe(JSON.parse(output.toString('utf8')) as ProbeOutput)
  const durationMs = info.durationMs ?? await measureDuration(path)
  if (!durationMs) throw new Error('재생 길이를 확인할 수 없습니다')
  return { ...info, durationMs }
}

const DIRECT_FORMATS = /^(mov,mp4,|matroska,webm|mp3$|wav$|flac$|ogg$|aac$)/
const DIRECT_VIDEO = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1'])
const DIRECT_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le', 'pcm_u8'])

/**
 * Chromium이 원본을 그대로 재생할 수 있는지 판정한다.
 * 음성 코덱을 모르면 Chromium은 오류 없이 소리만 빼고 재생하므로 여기서 미리 걸러야 한다.
 */
export function choosePlayback(info: MediaInfo): PlaybackMode {
  if (!DIRECT_FORMATS.test(info.format)) return 'transcode'
  if (info.videoCodec && !DIRECT_VIDEO.has(info.videoCodec)) return 'transcode'
  if (info.videoCodec === 'h264' && !['yuv420p', 'yuvj420p', null].includes(info.pixelFormat)) return 'transcode'
  if (info.audioTracks[0] && !DIRECT_AUDIO.has(info.audioTracks[0].codec)) return 'transcode'
  return 'direct'
}
