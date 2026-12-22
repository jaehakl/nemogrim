import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const video = (size: string, rate: number, seconds: number) => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}:duration=${seconds}`]
const audio = (frequency: number, seconds: number) => ['-f', 'lavfi', '-i', `sine=frequency=${frequency}:duration=${seconds}`]
const h264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']

const SAMPLES: Record<string, string[]> = {
  'direct.mp4': [...video('1280x720', 30, 12), ...audio(440, 12), ...h264, '-c:a', 'aac'],
  'ac3.mkv': [...video('640x480', 25, 12), ...audio(550, 12), ...h264, '-c:a', 'ac3'],
  'xvid.avi': [...video('640x360', 25, 12), ...audio(660, 12), '-c:v', 'mpeg4', '-vtag', 'XVID', '-q:v', '5', '-c:a', 'libmp3lame'],
  'old.wmv': [...video('320x240', 25, 6), ...audio(330, 6), '-c:v', 'wmv2', '-c:a', 'wmav2'],
  'old.flv': [...video('320x240', 25, 6), ...audio(330, 6), '-c:v', 'flv1', '-ar', '44100', '-c:a', 'libmp3lame'],
  'tv.ts': [...video('320x240', 25, 6), ...audio(330, 6), '-c:v', 'mpeg2video', '-c:a', 'mp2'],
  'sub/web.webm': [...video('320x180', 24, 6), ...audio(330, 6), '-c:v', 'libvpx', '-deadline', 'realtime', '-c:a', 'libopus'],
  'sub/세로 무음.mp4': [...video('360x640', 60, 6), ...h264],
  'song.mp3': [...audio(220, 8), '-c:a', 'libmp3lame'],
}

/** 여러 형식의 짧은 영상과 자막, 미디어가 아닌 파일을 만든다. */
export async function createSamples(directory: string): Promise<void> {
  mkdirSync(join(directory, 'sub'), { recursive: true })
  await Promise.all(Object.entries(SAMPLES).map(([name, args]) =>
    run('ffmpeg', ['-v', 'error', '-y', ...args, join(directory, name)])))
  writeFileSync(join(directory, 'inner.srt.txt'), '1\n00:00:00,000 --> 00:00:10,000\n내장 자막\n')
  // 음성 트랙 두 개와 내장 자막이 있는 파일
  await run('ffmpeg', ['-v', 'error', '-y', '-i', join(directory, 'direct.mp4'), ...audio(880, 12), '-f', 'srt', '-i', join(directory, 'inner.srt.txt'),
    '-map', '0', '-map', '1', '-map', '2', '-c:v', 'copy', '-c:a', 'aac', '-c:s', 'srt', join(directory, 'multi.mkv')])
  writeFileSync(join(directory, 'direct.srt'), '1\n00:00:00,000 --> 00:00:10,000\n자막 시험\n')
  writeFileSync(join(directory, 'notes.txt'), 'not a video')
  writeFileSync(join(directory, 'broken.mp4'), 'broken')
}
