import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { writeMidiFile } from '@shared/midi'
import { createSong, createTrack } from '@shared/song'
import { writeWav } from '@shared/wav'
import { note } from '../songs'
import { Harness } from './harness'

const result = join(tmpdir(), `nemogrim-score-fake-${process.pid}.mid`)
// 사장조 음계
const scale = [67, 69, 71, 72, 74, 76, 78, 79]
writeFileSync(result, writeMidiFile(createSong({ tracks: [
  createTrack({ name: 'violin', program: 40, notes: scale.map((pitch, index) => note(index, 1, pitch, 100)) }),
  createTrack({ name: 'flutes', program: 72, notes: scale.map((pitch, index) => note(index, 1, pitch + 12, 100)) }),
  createTrack({ name: 'cello', program: 42, notes: scale.map((pitch, index) => note(index, 1, pitch - 24, 100)) }),
] }), ''))

const h = new Harness({ NEMOGRIM_SCORE_FAKE_WORKER: resolve(import.meta.dirname, 'fakeWorker.mjs'), FAKE_RESULT: result })
h.install()

const dialog = () => h.page.locator('.modal')

test('사용 조건에 동의하지 않았으면 방법을 알려 준다', async () => {
  const audio = join(h.files, '연주.wav')
  writeFileSync(audio, writeWav({ rate: 44100, channels: [Float32Array.from({ length: 44100 * 5 }, (_, index) => 0.3 * Math.sin(index / 16))] }))
  await h.choose(audio)
  await h.page.getByRole('button', { name: '음원에서 추출', exact: true }).click()
  await dialog().getByRole('button', { name: '음원 고르기…' }).click()
  await expect(dialog().getByText('연주.wav')).toBeVisible()
  await expect(dialog().getByLabel('Hugging Face 토큰')).toBeVisible()
  await h.shot('transcribe')
  await dialog().getByLabel('모델').selectOption('medium')
  await dialog().getByRole('button', { name: '추출 시작' }).click()
  await expect(h.page.getByText('사용 조건에 동의했는지')).toBeVisible({ timeout: 30_000 })
  // 창이 남아 있어 바로 다시 할 수 있다.
  await expect(dialog().getByRole('button', { name: '추출 시작' })).toBeEnabled()
})

test('진행 상황을 보여 주고 중단할 수 있다', async () => {
  await dialog().getByLabel('모델').selectOption('small')
  await dialog().getByRole('button', { name: '드럼' }).click()
  await dialog().getByRole('button', { name: '추출 시작' }).click()
  await expect(dialog().getByText('음표 찾는 중 — 25%')).toBeVisible({ timeout: 30_000 })
  await dialog().getByRole('button', { name: '창 닫고 계속하기' }).click()
  await h.page.getByRole('button', { name: '악보 추출 중 25%' }).click()
  await dialog().getByRole('button', { name: '추출 중단' }).click()
  await expect(dialog().getByRole('button', { name: '추출 시작' })).toBeEnabled()
  await expect(h.page.locator('.song')).toHaveCount(0)
})

test('추출한 악보를 원본과 이어 새 곡으로 연다', async () => {
  await dialog().getByRole('button', { name: '추출 시작' }).click()
  await expect(h.page.locator('.song--active')).toContainText('연주', { timeout: 20_000 })
  await expect(h.page.getByText('음표 24개를 찾았습니다')).toBeVisible()
  await expect(dialog()).toHaveCount(0)
  const song = await h.saved()
  expect(song.keys).toEqual([{ tick: 0, fifths: 1, minor: false }])
  expect(song.tracks.map((track) => [track.program, track.name])).toEqual([[40, '바이올린'], [73, '플루트'], [42, '첼로']])
  expect(song.reference).toMatchObject({ name: '연주.wav', offset: 0.25 })
  await h.page.getByRole('radio', { name: '함께' }).click()
  await h.page.keyboard.press('Space')
  await expect(h.page.locator('.position span')).toHaveText('1. 3', { timeout: 8000 })
  await h.shot('transcribed')
  await h.page.keyboard.press('Space')
})
