import { realpathSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { NewVideo } from './store'

/** 폴더를 추가할 때 찾는 확장자. 파일을 직접 드롭하면 이 목록과 무관하게 ffprobe로 판정한다. */
export const MEDIA_EXTENSIONS = new Set(
  `3g2 3gp amv asf avi divx dv f4v flv gxf h264 h265 hevc ivf m1v m2p m2t m2ts m2v m4v mjpeg mk3d mkv mov mp4 mpe
   mpeg mpg mpv mts mxf nsv nut ogm ogv qt rm rmvb roq swf tod tp trp ts vob vro webm wmv wtv xvid y4m
   aac ac3 aif aiff alac amr ape au caf dts eac3 flac m4a m4b mka mp2 mp3 mpc oga ogg opus ra spx tak tta wav wma wv`
    .split(/\s+/).map((ext) => `.${ext}`),
)

export function pathKey(path: string): string {
  const real = realpathSync.native(path)
  return process.platform === 'win32' ? real.toLowerCase() : real
}

export async function describeFile(path: string): Promise<NewVideo> {
  const info = await stat(path)
  if (!info.isFile()) throw new Error('일반 파일이 아닙니다')
  return { path, pathKey: pathKey(path), sizeBytes: info.size, modifiedAt: Math.round(info.mtimeMs) }
}

export interface ScanResult {
  /** 확장자로 미디어임을 알 수 있는 파일 */
  media: string[]
  /** 직접 지정했지만 확장자만으로는 알 수 없는 파일 */
  unknown: string[]
  failures: string[]
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export async function scanPaths(paths: string[]): Promise<ScanResult> {
  const result: ScanResult = { media: [], unknown: [], failures: [] }

  async function walk(folder: string): Promise<void> {
    let entries
    try {
      entries = await readdir(folder, { withFileTypes: true })
    } catch (error) {
      result.failures.push(`${folder}: ${message(error)}`)
      return
    }
    for (const entry of entries) {
      const full = join(folder, entry.name)
      // 심볼릭 링크와 정션은 순환할 수 있어 따라가지 않는다.
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile() && MEDIA_EXTENSIONS.has(extname(entry.name).toLowerCase())) result.media.push(full)
    }
  }

  for (const path of paths) {
    try {
      const info = await stat(path)
      if (info.isDirectory()) await walk(path)
      else (MEDIA_EXTENSIONS.has(extname(path).toLowerCase()) ? result.media : result.unknown).push(path)
    } catch (error) {
      result.failures.push(`${path}: ${message(error)}`)
    }
  }
  const byName = new Intl.Collator('ko', { numeric: true })
  result.media.sort(byName.compare)
  return result
}
