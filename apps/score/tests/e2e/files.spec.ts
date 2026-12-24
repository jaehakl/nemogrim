import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { unzipSync } from 'fflate'
import { readMidi, writeMidiFile } from '@shared/midi'
import { plain, sampleSong } from '../songs'
import { Harness } from './harness'

const h = new Harness()
h.install()

test('MIDI를 열고 MIDI, MusicXML로 저장한다', async () => {
  const song = sampleSong()
  const source = join(h.files, '연습곡.mid')
  writeFileSync(source, writeMidiFile(song, '연습곡'))
  await h.choose(source)
  await h.page.keyboard.press('Control+o')
  await expect(h.page.locator('.song--active')).toContainText('연습곡')
  await expect(h.page.locator('.track')).toHaveCount(3)
  await h.shot('roll')

  const midi = await h.export('MIDI', 'out.mid')
  const again = readMidi(readFileSync(midi))
  expect(again.song.tracks.map((track) => plain(track.notes))).toEqual(song.tracks.map((track) => plain(track.notes)))

  const xml = readFileSync(await h.export('MusicXML', 'out.musicxml'), 'utf8')
  expect(xml).toContain('<score-partwise version="4.0">')
  const packed = unzipSync(readFileSync(await h.export('압축 MusicXML', 'out.mxl')))
  expect(new TextDecoder().decode(packed[Object.keys(packed).find((name) => name.endsWith('.musicxml') || (name.endsWith('.xml') && !name.startsWith('META')))!])).toContain('<score-partwise')

  await h.choose(join(h.files, 'out.musicxml'))
  await h.page.keyboard.press('Control+o')
  await expect(h.page.locator('.song')).toHaveCount(2)
  await expect(h.page.locator('.track')).toHaveCount(3)
})

test('오선보로 보고 음표를 누르면 피아노 롤에서 열린다', async () => {
  await h.page.getByRole('tab', { name: '오선보' }).click()
  await expect(h.page.locator('.sheet svg g.note').first()).toBeAttached({ timeout: 30_000 })
  await h.shot('score')
  await h.page.keyboard.press('Home')
  await h.page.keyboard.press('Space')
  await expect(h.page.locator('.sheet g.sounding').first()).toBeAttached({ timeout: 10_000 })
  await h.shot('score-playing')
  await h.page.keyboard.press('Space')
  await h.page.locator('.sheet svg g.note').nth(3).locator('.notehead').first().dblclick()
  await expect(h.page.getByRole('application', { name: '피아노 롤' })).toBeVisible()
})

test('총보와 파트보를 PDF로 저장한다', async () => {
  await h.page.getByRole('button', { name: '내보내기' }).click()
  await h.page.getByRole('radio', { name: /^PDF 악보/ }).check()
  await h.shot('export')
  await h.page.getByLabel('담을 악보').selectOption('all')
  await h.page.getByRole('button', { name: '취소', exact: true }).click()
  const pdf = readFileSync(await h.export('PDF 악보', 'out.pdf'))
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  // 총보 1 + 파트 3
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThanOrEqual(4)
  if (process.env.SCORE_E2E_SHOTS) writeFileSync(join(process.env.SCORE_E2E_SHOTS, 'out.pdf'), pdf)
})

test('잘못된 파일은 이유를 알리고 곡을 만들지 않는다', async () => {
  const path = join(h.files, '깨진 파일.mid')
  writeFileSync(path, 'not midi')
  await h.choose(path)
  const before = await h.page.locator('.song').count()
  await h.page.keyboard.press('Control+o')
  await expect(h.page.getByText('깨진 파일.mid:')).toBeVisible()
  expect(await h.page.locator('.song').count()).toBe(before)
})

test('도움말을 열고 닫는다', async () => {
  await h.page.getByRole('button', { name: '도움말' }).click()
  await expect(h.page.getByText('단축키와 사용법')).toBeVisible()
  await h.shot('help')
  await h.page.keyboard.press('Escape')
  await expect(h.page.getByText('단축키와 사용법')).toHaveCount(0)
})
