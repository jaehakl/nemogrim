import { expect, test } from '@playwright/test'
import { PPQ } from '@shared/song'
import { plain } from '../songs'
import { Harness } from './harness'

const h = new Harness()
h.install()

const KEYS = 76
const TOP = 46
const roll = () => h.page.getByRole('application', { name: '피아노 롤' })

/** 피아노 롤에서 (박, 음)에 해당하는 자리. 스크롤한 만큼 뺀다. */
async function at(beat: number, pitch: number) {
  const box = (await h.page.locator('.roll').boundingBox())!
  const scroll = await roll().evaluate((element) => ({ x: element.scrollLeft, y: element.scrollTop }))
  const { zoomX, zoomY } = await h.page.evaluate(() => JSON.parse(localStorage.getItem('score.view') ?? '{}') as { zoomX?: number; zoomY?: number })
  return { x: box.x + KEYS + beat * PPQ * (zoomX ?? 0.1) - scroll.x, y: box.y + TOP + (127 - pitch + 0.5) * (zoomY ?? 14) - scroll.y }
}

async function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
  await h.page.mouse.move(from.x, from.y)
  await h.page.mouse.down()
  await h.page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2)
  await h.page.mouse.move(to.x, to.y)
  await h.page.mouse.up()
}

const shape = async () => plain(await h.notes()).map((note) => [note.tick, note.duration, note.pitch])

test('새 곡에 음표를 그리고 옮기고 되돌린다', async () => {
  await h.shot('welcome')
  await h.page.getByRole('button', { name: '새 곡 빈 피아노 롤에서 작곡합니다' }).click()
  await expect(roll()).toBeVisible()
  await h.page.getByRole('radio', { name: '그리기 도구' }).click()

  // 도(4분음표), 미(2분음표)
  await drag(await at(0.05, 60), await at(0.95, 60))
  await drag(await at(1.05, 64), await at(2.95, 64))
  await expect.poll(shape).toEqual([[0, 480, 60], [480, 960, 64]])

  // 가운데를 끌면 옮기고, 끝을 끌면 길이가 바뀐다.
  await drag(await at(2, 64), await at(3, 67))
  await expect.poll(shape).toEqual([[0, 480, 60], [960, 960, 67]])
  const end = await at(4, 67)
  await drag({ x: end.x - 2, y: end.y }, await at(5, 67))
  await expect.poll(shape).toEqual([[0, 480, 60], [960, 1440, 67]])

  await h.page.keyboard.press('Control+z')
  await h.page.keyboard.press('Control+z')
  await expect.poll(shape).toEqual([[0, 480, 60], [480, 960, 64]])
  await h.page.keyboard.press('Control+y')
  await expect.poll(shape).toEqual([[0, 480, 60], [960, 960, 67]])
})

test('단축키로 고르고 복제하고 옮기고 나눈다', async () => {
  await h.page.keyboard.press('Control+a')
  await h.page.keyboard.press('Control+d')
  await expect.poll(async () => (await shape()).length).toBe(4)
  await h.page.keyboard.press('Shift+ArrowUp')
  await expect.poll(async () => (await shape()).map((note) => note[2]).sort()).toEqual([60, 67, 72, 79])
  await h.page.keyboard.press('Delete')
  await expect.poll(shape).toEqual([[0, 480, 60], [960, 960, 67]])

  await h.page.keyboard.press('Control+a')
  await h.page.keyboard.press('Control+c')
  const ruler = (await h.page.locator('.roll__ruler').boundingBox())!
  await h.page.mouse.click((await at(8, 60)).x, ruler.y + 8)
  await h.page.keyboard.press('Control+v')
  await expect.poll(shape).toEqual([[0, 480, 60], [960, 960, 67], [3840, 480, 60], [4800, 960, 67]])
  await h.page.keyboard.press('Control+z')

  await h.page.mouse.click((await at(3, 60)).x, ruler.y + 8)
  await h.page.keyboard.press('Control+a')
  await h.page.keyboard.press('s')
  await expect.poll(shape).toEqual([[0, 480, 60], [960, 480, 67], [1440, 480, 67]])
  await h.page.keyboard.press('Control+z')
  await expect.poll(async () => (await shape()).length).toBe(2)
})

test('재생하면 위치가 나아가고 끝에서 멈춘다', async () => {
  await h.page.keyboard.press('Home')
  await expect(h.page.locator('.position span')).toHaveText('1. 1')
  await h.page.keyboard.press('Space')
  await expect(h.page.getByRole('button', { name: '일시정지' })).toBeVisible()
  await expect(h.page.locator('.position span')).toHaveText('1. 3', { timeout: 5000 })
  await expect(h.page.getByRole('button', { name: '재생', exact: true })).toBeVisible({ timeout: 10_000 })
})

test('템포, 박자, 조를 바꾼다', async () => {
  const flags = (await h.page.locator('.roll__flags').boundingBox())!
  await h.page.mouse.click(flags.x + 20, flags.y + 10)
  await h.page.getByLabel('1분에 4분음표 몇 번 (BPM)').fill('90')
  await h.page.getByRole('button', { name: '적용' }).click()
  await h.page.mouse.click((await at(9, 60)).x, flags.y + 10)
  await h.page.getByRole('menuitem', { name: '이 마디부터 조 바꾸기…' }).click()
  await h.page.locator('.modal select').selectOption('2,false')
  await h.page.getByRole('button', { name: '적용' }).click()
  await expect.poll(async () => {
    const { tempos, keys } = await h.saved()
    return { tempos, keys }
  }).toEqual({ tempos: [{ tick: 0, bpm: 90 }], keys: [{ tick: 0, fifths: 0, minor: false }, { tick: 3840, fifths: 2, minor: false }] })
})

test('트랙을 추가하고 이름과 음량을 바꾼다', async () => {
  await h.page.getByRole('button', { name: '트랙 추가' }).click()
  await h.page.getByRole('menuitem', { name: '드럼 트랙' }).click()
  await h.page.getByRole('slider', { name: '드럼 음량' }).fill('0.5')
  await h.page.locator('.track__name').getByText('드럼').dblclick()
  await h.page.getByRole('textbox', { name: '트랙 이름' }).fill('북')
  await h.page.keyboard.press('Enter')
  await h.page.getByRole('button', { name: '북 음소거' }).click()
  await expect.poll(async () => (await h.saved()).tracks.map(({ name, drums, volume, mute }) => ({ name, drums, volume, mute })).at(-1))
    .toEqual({ name: '북', drums: true, volume: 0.5, mute: true })
})

test('다시 켜도 그대로 남는다', async () => {
  // 고치자마자 닫아도 저장된다.
  await h.page.getByRole('button', { name: '북 음소거' }).click()
  await h.relaunch()
  await expect(roll()).toBeVisible()
  const song = await h.saved()
  expect(song.tracks.map((track) => track.mute)).toEqual([false, false])
  expect(song.tempos[0].bpm).toBe(90)
  expect(await shape()).toEqual([[0, 480, 60], [960, 960, 67]])
})
