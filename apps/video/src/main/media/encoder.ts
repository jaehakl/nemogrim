import type { ExportOptions } from '@shared/types'
import { run } from './ffmpeg'

export const ENCODERS = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'libx264'] as const
export type Encoder = (typeof ENCODERS)[number]

let detected: Promise<Encoder> | null = null

/** 목록에 있어도 GPU가 없으면 실패하므로 실제로 몇 프레임을 인코딩해 본다. */
export function detectEncoder(): Promise<Encoder> {
  detected ??= (async () => {
    for (const encoder of ENCODERS) {
      try {
        await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=640x360:r=30', '-frames:v', '5',
          '-pix_fmt', 'yuv420p', '-c:v', encoder, '-f', 'null', '-'], { timeoutMs: 15_000 })
        return encoder
      } catch {
        // 다음 인코더를 시도한다.
      }
    }
    return 'libx264'
  })()
  return detected
}

type Quality = ExportOptions['quality'] | 'live'

const LEVEL: Record<Quality, number> = { high: 18, normal: 22, small: 28, live: 22 }

export function encoderArgs(encoder: Encoder, quality: Quality): string[] {
  const level = String(LEVEL[quality])
  const live = quality === 'live'
  // B 프레임을 쓰지 않으면 첫 프레임이 정확히 0에서 시작하고 조각을 이어붙이기 쉽다.
  const common = ['-bf', '0', '-pix_fmt', 'yuv420p']
  switch (encoder) {
    case 'h264_nvenc':
      return ['-c:v', encoder, '-preset', live ? 'p2' : 'p5', '-rc', 'vbr', '-cq', level, '-b:v', '0', ...common]
    case 'h264_qsv':
      return ['-c:v', encoder, '-preset', live ? 'veryfast' : 'medium', '-global_quality', level, ...common]
    case 'h264_amf':
      return ['-c:v', encoder, '-quality', live ? 'speed' : 'quality', '-rc', 'cqp', '-qp_i', level, '-qp_p', level,
        ...common]
    case 'libx264':
      return ['-c:v', encoder, '-preset', live ? 'ultrafast' : 'medium', '-crf', level, ...common]
  }
}
