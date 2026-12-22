import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Clip, ExportJob, ExportOptions, Video } from '@shared/types'
import { openDatabase } from '../../src/main/db/database'
import { ExportManager } from '../../src/main/export/manager'
import { LibraryService } from '../../src/main/library/service'
import { LibraryStore } from '../../src/main/library/store'
import { MediaServer } from '../../src/main/media/server'
import { listSubtitles } from '../../src/main/media/subtitles'
import { Thumbnails } from '../../src/main/media/thumbs'
import { createSamples } from '../samples'

const root = mkdtempSync(join(tmpdir(), 'nemogrim-video-'))
const media = join(root, 'media')
const db = openDatabase(join(root, 'test.sqlite3'))
const store = new LibraryStore(db)
const thumbs = new Thumbnails(join(root, 'thumbs'))
const service = new LibraryService(store, thumbs, () => undefined)
const server = new MediaServer(store, thumbs)
const videos = () => new Map(store.library().videos.map((video) => [video.fileName, video]))
const video = (name: string) => videos().get(name) as Video

interface Probed {
  format: { duration: string }
  streams: { codec_type: string; codec_name: string; width?: number; height?: number; avg_frame_rate?: string; nb_read_frames?: string; duration?: string }[]
}
const probeFile = (path: string) => JSON.parse(execFileSync('ffprobe',
  ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', path]).toString()) as Probed

beforeAll(async () => {
  await createSamples(media)
  await server.start()
})
afterAll(() => {
  service.stop()
  server.stop()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

it('폴더와 파일을 등록하고 중복과 미디어가 아닌 파일을 거른다', async () => {
  const first = await service.addPaths([media, join(media, 'notes.txt'), join(media, '없음.mp4')])
  expect(first).toMatchObject({ added: 11, duplicates: 0 })
  expect(first.failures).toHaveLength(2)
  expect(await service.addPaths([join(media, 'direct.mp4'), join(media, 'sub')])).toMatchObject({ added: 0, duplicates: 3 })
  copyFileSync(join(media, 'direct.mp4'), join(media, '확장자없음'))
  expect(await service.addPaths([join(media, '확장자없음')])).toMatchObject({ added: 1 })

  await vi.waitFor(() => expect(store.pendingVideoIds()).toEqual([]), 30_000)
  expect(video('broken.mp4')).toMatchObject({ status: 'failed' })
  const modes = Object.fromEntries([...videos()].map(([name, item]) => [name, item.playback]))
  expect(modes).toMatchObject({
    'direct.mp4': 'direct', 'web.webm': 'direct', 'song.mp3': 'direct', '세로 무음.mp4': 'direct', '확장자없음': 'direct',
    'ac3.mkv': 'transcode', 'xvid.avi': 'transcode', 'old.wmv': 'transcode', 'old.flv': 'transcode', 'tv.ts': 'transcode',
  })
  expect(video('song.mp3').kind).toBe('audio')
  expect(Math.abs(video('xvid.avi').durationMs! - 12_000)).toBeLessThan(100)
})

it('원본을 Range로 제공하고 토큰 없는 접근을 막는다', async () => {
  const { id, sizeBytes } = video('direct.mp4')
  const response = await fetch(`${server.base}/raw/${id}`, { headers: { Range: 'bytes=100-199' } })
  expect(response.status).toBe(206)
  expect(response.headers.get('content-range')).toBe(`bytes 100-199/${sizeBytes}`)
  expect((await response.arrayBuffer()).byteLength).toBe(100)
  expect((await fetch(`${new URL(server.base).origin}/wrong/raw/${id}`)).status).toBe(404)
  expect((await fetch(`${server.base}/raw/${id}`, { headers: { Range: `bytes=${sizeBytes}-` } })).status).toBe(416)
})

it.each(['ac3.mkv', 'xvid.avi', 'old.wmv', 'old.flv', 'tv.ts'])('%s를 중간부터 변환해 내보낸다', async (name) => {
  const item = video(name)
  const start = item.durationMs! / 2
  const response = await fetch(`${server.base}/live/${item.id}?t=${start}`)
  expect(response.status).toBe(200)
  const output = join(root, `${name}.live.mp4`)
  writeFileSync(output, Buffer.from(await response.arrayBuffer()))
  const result = probeFile(output)
  expect(result.streams.map((stream) => stream.codec_name).sort()).toEqual(['aac', 'h264'])
  expect(Math.abs(Number(result.format.duration) - start / 1000)).toBeLessThan(0.25)
})

it('썸네일을 만들고, 화면이 없으면 404를 준다', async () => {
  const response = await fetch(`${server.base}/thumb/${video('xvid.avi').id}?t=6000&w=160`)
  expect(response.headers.get('content-type')).toBe('image/webp')
  expect((await fetch(`${server.base}/thumb/${video('direct.mp4').id}?t=99999999&w=160`)).status).toBe(200)
  expect((await fetch(`${server.base}/thumb/${video('song.mp3').id}?t=0&w=160`)).status).toBe(404)
})

it('이름이 같은 자막을 찾는다', async () => {
  expect(await listSubtitles(video('direct.mp4'))).toEqual([{ key: 'file:direct.srt', label: 'direct.srt' }])
})

const OPTIONS: ExportOptions = { resolution: '480', fps: '30', quality: 'small' }
const clip = (name: string, inMs: number, outMs: number): Clip => ({ id: name, videoId: video(name).id, inMs, outMs })

function exporter() {
  const jobs: ExportJob[] = []
  const manager = new ExportManager(store, join(root, 'tmp'), (job) => jobs.push(job))
  const finished = () => vi.waitFor(() => {
    const last = jobs.at(-1)
    if (!last || last.state === 'running') throw new Error('진행 중')
    return last
  }, 50_000)
  return { jobs, manager, finished }
}

it('규격이 제각각인 클립을 이어붙여 길이가 정확한 MP4를 만든다', async () => {
  const { jobs, manager, finished } = exporter()
  const edit = store.createEdit({ title: '섞기', clips: [
    clip('direct.mp4', 1000, 3000), clip('세로 무음.mp4', 500, 2000), clip('xvid.avi', 5000, 6250), clip('song.mp3', 1000, 2000),
    clip('ac3.mkv', 10_500, 11_990), clip('direct.mp4', 7000, 7500),
  ] })
  const output = join(root, '결과 [1].mp4')
  manager.start(edit, OPTIONS, output)
  expect(await finished()).toMatchObject({ state: 'done', error: null })
  const result = probeFile(output)
  const picture = result.streams.find((stream) => stream.codec_type === 'video')!
  const sound = result.streams.find((stream) => stream.codec_type === 'audio')!
  expect(picture).toMatchObject({ codec_name: 'h264', width: 854, height: 480, avg_frame_rate: '30/1' })
  const seconds = 2 + 1.5 + 1.25 + 1 + 1.49 + 0.5
  expect(Number(picture.nb_read_frames)).toBe(Math.round(seconds * 30))
  expect(Math.abs(Number(sound.duration) - seconds)).toBeLessThan(0.06)
  expect(jobs.length).toBeGreaterThan(2)
  expect(readdirSync(join(root, 'tmp'))).toEqual([])
})

it('취소하면 임시 파일을 지우고 기존 파일을 건드리지 않는다', async () => {
  const { manager, finished } = exporter()
  const output = join(root, 'keep.mp4')
  writeFileSync(output, 'original')
  const edit = store.createEdit({ title: '취소', clips: [clip('direct.mp4', 0, 12_000), clip('xvid.avi', 0, 12_000)] })
  const job = manager.start(edit, { ...OPTIONS, resolution: '2160' }, output)
  setTimeout(() => manager.cancel(job.id), 300)
  expect((await finished()).state).toBe('cancelled')
  expect(existsSync(output)).toBe(true)
  expect(readdirSync(root).filter((name) => name.endsWith('.part'))).toEqual([])
  expect(readdirSync(join(root, 'tmp'))).toEqual([])
})

it('사라진 파일을 알아채고 다시 지정할 수 있다', async () => {
  const item = video('old.wmv')
  const moved = join(root, 'moved.wmv')
  copyFileSync(item.path, moved)
  rmSync(item.path)
  await service.checkMissing()
  expect(video('old.wmv').missing).toBe(true)
  await service.relink(item.id, moved)
  await vi.waitFor(() => expect(store.pendingVideoIds()).toEqual([]))
  expect(video('moved.wmv')).toMatchObject({ id: item.id, missing: false, status: 'ready', title: 'old' })
})
