// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { writeMusicXml } from '@shared/musicxml/write'
import { limitKeys } from '../../src/renderer/notation/drumKeys'
import { sampleSong } from '../songs'

test('곡 중간의 조표를 드럼 보표에는 그리지 않는다', async () => {
  const { default: create } = await import('verovio/wasm')
  const { VerovioToolkit } = await import('verovio/esm')
  const toolkit = new VerovioToolkit(await create())
  const song = sampleSong()
  toolkit.setOptions({ pageWidth: 4000, pageHeight: 3000, header: 'auto' })
  toolkit.loadData(writeMusicXml(song, '제목'))
  toolkit.loadData(limitKeys(toolkit.getMEI({}), [false, false, false, true]))
  const page = new DOMParser().parseFromString(toolkit.renderToSVG(1), 'text/html')
  const accidentals = [...page.querySelectorAll('g.measure')].map((measure) => [...measure.querySelectorAll('g.staff')].map((staff) => staff.querySelectorAll('g.keyAccid').length))
  expect(accidentals.slice(0, 3)).toEqual([[1, 1, 1, 0], [0, 0, 0, 0], [4, 4, 4, 0]])
  expect(page.body.textContent).toContain('제목')
  for (const track of song.tracks) for (const item of track.notes) expect(page.getElementById(item.id)).not.toBeNull()
})
