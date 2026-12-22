import type { Clip, ExportOptions, Video } from '@shared/types'
import type { Encoder } from '../media/encoder'
import { encoderArgs } from '../media/encoder'
import type { MediaInfo } from '../media/probe'

export interface Rate {
  num: number
  den: number
}

export interface OutputSpec {
  width: number
  height: number
  rate: Rate
}

const COMMON_RATES: Rate[] = [
  { num: 24000, den: 1001 }, { num: 24, den: 1 }, { num: 25, den: 1 }, { num: 30000, den: 1001 }, { num: 30, den: 1 },
  { num: 50, den: 1 }, { num: 60000, den: 1001 }, { num: 60, den: 1 },
]

const rateValue = (rate: Rate) => rate.num / rate.den

/** 가장 가까운 표준 프레임 속도. 60을 넘으면 60으로 맞춘다. */
export function snapRate(fps: number): Rate {
  return COMMON_RATES.reduce((best, rate) =>
    Math.abs(rateValue(rate) - fps) < Math.abs(rateValue(best) - fps) ? rate : best)
}

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2)

/** 클립들에 맞는 결과 규격. 화면비는 가장 큰 클립을 따른다. */
export function outputSpec(videos: Pick<Video, 'width' | 'height' | 'fps'>[], options: ExportOptions): OutputSpec {
  const sized = videos.filter((video) => video.width && video.height)
  const largest = sized.reduce<{ width: number; height: number }>(
    (best, video) => (video.width! * video.height! > best.width * best.height
      ? { width: video.width!, height: video.height! } : best),
    { width: 0, height: 0 })
  const base = largest.width ? largest : { width: 1280, height: 720 }
  let scale = 1
  if (options.resolution !== 'auto') scale = Number(options.resolution) / Math.min(base.width, base.height)
  // H.264 하드웨어 인코더의 한계
  scale = Math.min(scale, 4096 / Math.max(base.width, base.height))
  const fps = options.fps === 'auto' ? Math.max(0, ...videos.map((video) => video.fps ?? 0)) || 30 : Number(options.fps)
  return { width: even(base.width * scale), height: even(base.height * scale), rate: snapRate(fps) }
}

/** 클립별 프레임 수. 누적 시각을 반올림해 클립이 많아도 길이 오차가 쌓이지 않는다. */
export function frameCounts(clips: Pick<Clip, 'inMs' | 'outMs'>[], rate: Rate): number[] {
  const toFrame = (ms: number) => Math.round((ms / 1000) * rateValue(rate))
  let elapsed = 0
  return clips.map((clip) => {
    const start = toFrame(elapsed)
    elapsed += clip.outMs - clip.inMs
    return toFrame(elapsed) - start
  })
}

/** 클립 하나를 공통 규격의 임시 파일로 만드는 ffmpeg 인자. */
export function clipArgs(
  source: { path: string; info: MediaInfo }, clip: Pick<Clip, 'inMs' | 'outMs'>, frames: number,
  spec: OutputSpec, encoder: Encoder, quality: ExportOptions['quality'], output: string,
): string[] {
  const { path, info } = source
  const rate = `${spec.rate.num}/${spec.rate.den}`
  const seconds = ((frames * spec.rate.den) / spec.rate.num).toFixed(6)
  const audio = info.audioTracks[0]
  const inputs = ['-ss', (clip.inMs / 1000).toFixed(3), '-t', ((clip.outMs - clip.inMs) / 1000).toFixed(3), '-i', path]
  let extra = 1
  let videoSource = `[0:${info.videoIndex}]`
  let audioSource = `[0:${audio?.index}]`
  if (info.videoIndex === null) {
    inputs.push('-f', 'lavfi', '-i', `color=black:s=${spec.width}x${spec.height}:r=${rate}`)
    videoSource = `[${extra++}:v]`
  }
  if (!audio) {
    inputs.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo')
    audioSource = `[${extra}:a]`
  }
  const { width, height } = spec
  const graph = [
    `${videoSource}bwdif=mode=send_frame:deint=interlaced,scale='trunc(iw*sar/2)*2':ih,setsar=1,` +
    `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,` +
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${rate}:start_time=0,format=yuv420p,` +
    // 원본이 조금 짧아도 마지막 프레임을 유지해 음성과 길이를 맞춘다.
    `tpad=stop=-1:stop_mode=clone[v]`,
    `${audioSource}aresample=48000:async=1:first_pts=0,aformat=sample_fmts=s16:channel_layouts=stereo,apad[a]`,
  ].join(';')
  return ['-hide_banner', '-v', 'error', '-nostdin', '-y', ...inputs, '-filter_complex', graph,
    '-map', '[v]', '-map', '[a]', '-frames:v', String(frames), '-t', seconds,
    ...encoderArgs(encoder, quality), '-video_track_timescale', '90000',
    // 음성은 무손실로 두었다가 마지막에 한 번만 압축해야 이음매에 잡음이 없다.
    '-c:a', 'pcm_s16le', '-map_metadata', '-1', '-map_chapters', '-1', '-progress', 'pipe:1', '-f', 'mov', output]
}

export function concatArgs(listFile: string, output: string): string[] {
  return ['-hide_banner', '-v', 'error', '-nostdin', '-y', '-f', 'concat', '-safe', '0', '-i', listFile,
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-progress', 'pipe:1', '-f', 'mp4', output]
}
