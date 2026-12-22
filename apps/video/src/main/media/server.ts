import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname } from 'node:path'
import { pipeline } from 'node:stream'
import type { LibraryStore } from '../library/store'
import { detectEncoder } from './encoder'
import { spawnFfmpeg } from './ffmpeg'
import { liveArgs } from './live'
import { THUMB_WIDTHS, type Thumbnails } from './thumbs'

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.flac': 'audio/flac', '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.aac': 'audio/aac',
}

export interface ByteRange {
  start: number
  end: number
}

/** `Range` 헤더 해석. 헤더가 없거나 이해할 수 없으면 null, 범위를 벗어나면 'invalid'. */
export function parseRange(header: string | undefined, size: number): ByteRange | null | 'invalid' {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return start > end || start >= size ? 'invalid' : { start, end }
}

/** 이 PC의 앱 창에만 영상 데이터를 제공하는 HTTP 서버. 경로 앞의 토큰을 모르면 접근할 수 없다. */
export class MediaServer {
  private readonly token = randomBytes(24).toString('hex')
  private readonly server: Server
  base = ''

  constructor(
    private readonly store: LibraryStore,
    private readonly thumbs: Thumbnails,
    private readonly onMissing: () => void = () => undefined,
  ) {
    this.server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        if (response.headersSent) response.destroy()
        else response.writeHead(500).end(error instanceof Error ? error.message : String(error))
      })
    })
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', resolve)
    })
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/${this.token}`
  }

  stop(): void {
    this.server.close()
    this.server.closeAllConnections()
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const [, token, route, idText] = url.pathname.split('/')
    if (token !== this.token || !/^\d+$/.test(idText ?? '')) return void response.writeHead(404).end()
    response.setHeader('Access-Control-Allow-Origin', '*')
    const id = Number(idText)
    const number = (name: string) => Math.max(0, Number(url.searchParams.get(name)) || 0)
    if (route === 'raw') return this.raw(request, response, id)
    if (route === 'live') return this.live(response, id, number('t'), url.searchParams.get('a'))
    if (route === 'thumb') return this.thumb(response, id, number('t'), number('w'))
    response.writeHead(404).end()
  }

  /** 재생하려는 순간 파일이 없으면 바로 '파일 없음'으로 표시한다. */
  private async statSource(id: number, path: string) {
    const info = await stat(path).catch(() => null)
    if (!info && !this.store.missing.has(id)) {
      this.store.missing.add(id)
      this.onMissing()
    }
    return info
  }

  private async raw(request: IncomingMessage, response: ServerResponse, id: number): Promise<void> {
    const { path } = this.store.video(id)
    const info = await this.statSource(id, path)
    if (!info) return void response.writeHead(404).end()
    const range = parseRange(request.headers.range, info.size)
    if (range === 'invalid') {
      return void response.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end()
    }
    const { start, end } = range ?? { start: 0, end: info.size - 1 }
    response.writeHead(range ? 206 : 200, {
      'Content-Type': MIME[extname(path).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size ? end - start + 1 : 0,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      ...(range && { 'Content-Range': `bytes ${start}-${end}/${info.size}` }),
    })
    if (request.method === 'HEAD' || !info.size) return void response.end()
    // 탐색할 때마다 브라우저가 연결을 끊으므로 그 오류는 정상이다.
    pipeline(createReadStream(path, { start, end, highWaterMark: 1 << 20 }), response, () => undefined)
  }

  private async live(response: ServerResponse, id: number, startMs: number, audio: string | null): Promise<void> {
    const video = this.store.video(id)
    const info = this.store.media(id)
    if (!info) return void response.writeHead(409).end('아직 분석하지 않은 파일입니다')
    if (!await this.statSource(id, video.path)) return void response.writeHead(404).end()
    const tracks = info.audioTracks.map((track) => track.index)
    const audioIndex = audio && tracks.includes(Number(audio)) ? Number(audio) : (tracks[0] ?? null)
    const encoder = await detectEncoder()
    if (response.destroyed) return
    const child = spawnFfmpeg(liveArgs(video.path, info, startMs, audioIndex, encoder))
    let errors = ''
    child.stderr!.on('data', (chunk: Buffer) => { errors = (errors + chunk.toString()).slice(-1000) })
    response.on('close', () => child.kill('SIGKILL'))
    child.on('error', (error) => {
      if (!response.headersSent) response.writeHead(500).end(error.message)
    })
    // 첫 데이터가 나온 뒤에 성공 응답을 보내야 변환 실패를 구분할 수 있다.
    child.stdout!.once('data', (chunk: Buffer) => {
      response.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' })
      response.write(chunk)
      child.stdout!.pipe(response)
    })
    child.on('close', () => {
      if (!response.headersSent && !response.destroyed) {
        response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end(errors.trim() || '변환 실패')
      }
    })
  }

  private async thumb(response: ServerResponse, id: number, timeMs: number, width: number): Promise<void> {
    const video = this.store.video(id)
    const info = this.store.media(id)
    const image = info && THUMB_WIDTHS.includes(width)
      ? await this.thumbs.get(id, video.path, info, timeMs, width).catch(() => null)
      : null
    if (!image) return void response.writeHead(404, { 'Cache-Control': 'no-store' }).end()
    response.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=86400' }).end(image)
  }
}
