import { createHash } from 'node:crypto'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { writeMidiFile } from '@shared/midi'
import { ORCHESTRA_ITEMS } from '@shared/orchestra'
import { detectPitch } from '@shared/pitch'
import { createSong, createTrack, frequencyOf } from '@shared/song'
import { readWav, toMono, writeWav } from '@shared/wav'
import { note } from '../songs'
import { Harness } from './harness'

const RATE = 44100

/** 배음이 있는 고른 소리 */
function tone(frequency: number, seconds: number): Uint8Array {
  const samples = Float32Array.from({ length: Math.round(RATE * seconds) }, (_, index) => {
    const time = index / RATE
    const fade = Math.min(1, time / 0.02, (seconds - time) / 0.02)
    return fade * [1, 0.5, 0.3, 0.2].reduce((sum, level, order) => sum + level * 0.3 * Math.sin(2 * Math.PI * frequency * (order + 1) * time), 0)
  })
  return writeWav({ rate: RATE, channels: [samples] })
}

/** 진짜 저장소와 같은 모양으로 목록과 작은 샘플을 주는 서버 */
function sampleServer(): Promise<{ server: Server; url: string; broken: { value: boolean } }> {
  const broken = { value: false }
  const files = new Map<string, Uint8Array>([['shared/A3.wav', tone(220, 0.8)], ['shared/A4.wav', tone(440, 0.8)]])
  const sfz = '<global>ampeg_attack=0.01\nampeg_release=0.3\n<region>sample=shared\\A3.wav lokey=0 hikey=63 pitch_keycenter=57\n<region>sample=shared\\A4.wav lokey=64 hikey=127 pitch_keycenter=69\n'
  for (const item of ORCHESTRA_ITEMS) for (const part of item.parts) files.set(`${part.sfz}.sfz`, new TextEncoder().encode(sfz))
  const tree = [...files].map(([path, data]) => ({
    path, type: 'blob', size: data.length, sha: createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex'),
  }))
  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url!.slice(1))
    if (path === 'tree.json') return response.end(JSON.stringify({ tree }))
    const data = files.get(path)
    if (!data) return response.writeHead(404).end()
    response.end(broken.value && path.endsWith('A4.wav') ? data.slice().fill(1, 100, 200) : data)
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, broken })))
}

const samples = await sampleServer()
const h = new Harness({ NEMOGRIM_SCORE_SAMPLES_URL: samples.url })
h.install()
test.afterAll(() => samples.server.close())

/** 음마다 1초씩 낸 곡의 음원에서 실제 진동수를 재어 목표 음과의 차이(센트)를 구한다. */
function errorsOf(path: string, pitches: number[]): number[] {
  const pcm = readWav(readFileSync(path))
  const mono = toMono(pcm)
  return pitches.map((pitch, index) => {
    const found = detectPitch(mono.subarray(Math.round((index * 2 + 0.15) * pcm.rate), Math.round((index * 2 + 0.9) * pcm.rate)), pcm.rate)
    if (!found) return NaN
    return 1200 * Math.log2((frequencyOf(found.root) * 2 ** (found.cents / 1200)) / frequencyOf(pitch))
  })
}

const PITCHES = [45, 52, 57, 60, 64, 69, 73, 76, 81, 88]

async function openScale(name: string, program: number) {
  const path = join(h.files, `${name}.mid`)
  // 120BPM에서 2박이 1초. 음 사이를 1초씩 띄운다.
  const track = createTrack({ name, program, notes: PITCHES.map((pitch, index) => note(index * 4, 2, pitch, 110)) })
  writeFileSync(path, writeMidiFile(createSong({ tracks: [track] }), name))
  await h.choose(path)
  await h.page.keyboard.press('Control+o')
  await expect(h.page.locator('.song--active')).toContainText(name)
}

test('샘플 하나로 악기를 만들면 음을 알아내고 모든 음을 맞춰 낸다', async () => {
  // 라(440Hz)보다 20센트 높게 녹음된 샘플. 파일 이름에는 단서가 없다.
  const path = join(h.files, 'recording.wav')
  writeFileSync(path, tone(440 * 2 ** (20 / 1200), 0.6))
  await h.page.getByRole('button', { name: '악기', exact: true }).click()
  await h.page.getByRole('button', { name: '새 악기' }).click()
  await h.choose(path)
  await h.page.getByRole('button', { name: '샘플 넣기…' }).click()
  await expect(h.page.getByLabel('원래 음', { exact: true })).toHaveValue('A4')
  const cents = Number(await h.page.getByLabel('음 보정(센트)').inputValue())
  expect(cents).toBeGreaterThan(18)
  expect(cents).toBeLessThan(22)
  await h.page.getByLabel('악기 이름').fill('내 소리')
  await h.page.keyboard.press('Enter')
  await h.page.locator('.instrument__fields select').selectOption('73')

  // 샘플보다 긴 음을 내도록 반복 구간을 정한다.
  await h.page.locator('.samples tbody tr').click()
  await h.page.getByRole('button', { name: '반복 구간 자동 찾기' }).click()
  await expect(h.page.getByText('초를 되풀이합니다')).toBeVisible()
  await h.shot('instrument')
  await h.page.keyboard.press('Escape')

  await openScale('내 소리 음계', 73)
  await expect(h.page.locator('.track__sound')).toHaveText('내 소리')
  const wav = await h.export('WAV 음원', 'scale.wav')
  if (process.env.SCORE_E2E_SHOTS) copyFileSync(wav, join(process.env.SCORE_E2E_SHOTS, 'scale.wav'))
  const errors = errorsOf(wav, PITCHES)
  console.log('샘플 1개, 목표 음과의 차이(센트):', errors.map((value) => value.toFixed(2)).join(' '))
  for (const error of errors) expect(Math.abs(error)).toBeLessThan(5)
})

test('악기가 없으면 합성음도 같은 음을 낸다', async () => {
  await openScale('합성음', 0)
  await expect(h.page.locator('.track__sound')).toContainText('합성음')
  for (const error of errorsOf(await h.export('WAV 음원', 'synth.wav'), PITCHES)) expect(Math.abs(error)).toBeLessThan(5)
})

test('MP3로 저장한다', async () => {
  const data = readFileSync(await h.export('MP3 음원', 'out.mp3'))
  expect(data.length).toBeGreaterThan(300_000)
  expect(data.subarray(0, 3).toString() === 'ID3' || data[0] === 0xff).toBe(true)
})

test('기본 악기의 파일이 깨졌으면 알리고, 다시 받으면 이어서 끝낸다', async () => {
  samples.broken.value = true
  await h.page.getByRole('button', { name: '악기', exact: true }).click()
  await h.page.getByRole('button', { name: '받기', exact: true }).click()
  await expect(h.page.getByText('받은 파일이 올바르지 않습니다')).toBeVisible({ timeout: 20_000 })
  samples.broken.value = false
  await h.page.getByRole('button', { name: '받기', exact: true }).click()
  await expect(h.page.locator('.credit')).toContainText('VSCO 2', { timeout: 30_000 })
  await expect(h.page.locator('.instruments__list li')).toHaveCount(ORCHESTRA_ITEMS.length + 1)
  // 기보음으로 적힌 피콜로는 실음으로 옮긴다.
  const roots = await h.page.evaluate(async () => (await window.api.listInstruments()).find((item) => item.name === '피콜로')!.regions.map((region) => region.root))
  expect(roots).toEqual([69, 81])
  await h.page.keyboard.press('Escape')
})

test('여러 악기로 함께 연주한다', async () => {
  const path = join(h.files, 'orchestra.mid')
  const programs = [40, 41, 42, 73, 68, 71, 60, 56]
  const tracks = programs.map((program, index) => createTrack({ name: `파트 ${index + 1}`, program, notes: Array.from({ length: 8 }, (_, beat) => note(beat, 1, 48 + index * 4 + (beat % 3))) }))
  writeFileSync(path, writeMidiFile(createSong({ tracks }), '관현악'))
  await h.choose(path)
  await h.page.keyboard.press('Control+o')
  await expect(h.page.locator('.track')).toHaveCount(8)
  await expect(h.page.locator('.track__sound').getByText('합성음')).toHaveCount(0)
  await h.page.keyboard.press('Space')
  await expect(h.page.locator('.position span')).toHaveText('2. 1', { timeout: 8000 })
  await h.page.keyboard.press('Space')
  await h.export('WAV 음원', 'orchestra.wav')
})
