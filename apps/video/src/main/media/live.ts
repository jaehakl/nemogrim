import { encoderArgs, type Encoder } from './encoder'
import type { MediaInfo } from './probe'

/** startMs부터 끝까지를 조각 MP4로 표준 출력에 내보내는 ffmpeg 인자. */
export function liveArgs(
  path: string, info: MediaInfo, startMs: number, audioIndex: number | null, encoder: Encoder,
): string[] {
  const args = ['-hide_banner', '-v', 'error', '-nostdin', '-ss', (startMs / 1000).toFixed(3), '-i', path]
  if (info.videoIndex !== null) {
    // CPU 인코딩만 가능하면 실시간 속도를 지키기 위해 1080p로 제한한다.
    const maxHeight = encoder === 'libx264' ? 1080 : 2160
    args.push('-map', `0:${info.videoIndex}`,
      '-vf', `bwdif=mode=send_frame:deint=interlaced,scale=-2:'min(${maxHeight},trunc(ih/2)*2)'`,
      ...encoderArgs(encoder, 'live'), '-g', String(Math.round(info.fps ?? 30)))
  }
  if (audioIndex !== null) args.push('-map', `0:${audioIndex}`, '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000')
  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-max_muxing_queue_size', '4096',
    '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '500000', '-f', 'mp4', 'pipe:1')
  return args
}
