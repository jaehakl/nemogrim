import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const h = new Harness()
h.install(false)

const toggle = () => h.page.getByRole('button', { name: '보관함', exact: true }).click()
const maximized = () => h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1)

test('플레이어와 보관함은 같은 창에서 위아래로 붙어 있다', async () => {
  expect(h.app.windows()).toHaveLength(1)
  const player = (await h.page.locator('.player').boundingBox())!
  const library = (await h.page.locator('.manager').boundingBox())!
  near(player.width, 420)
  near(player.height, 168)
  near(library.width, player.width)
  near(library.y, player.height)
  await h.shot('default')
})

test('제목 표시줄을 여러 번 끌어도 실제 화면 크기가 유지된다', async () => {
  const start = await h.bounds()
  const size = () => h.page.evaluate(() => [window.innerWidth, window.innerHeight])
  const before = await size()
  for (let i = 0; i < 5; i++) {
    await h.app.evaluate(({ screen }) => { screen.getCursorScreenPoint = () => ({ x: 500, y: 500 }) })
    await h.page.evaluate(() => window.api.dragWindow(true))
    await h.app.evaluate(({ screen }) => { screen.getCursorScreenPoint = () => ({ x: 513, y: 500 }) })
    await expect.poll(async () => (await h.bounds()).x).toBeGreaterThan(start.x + 13 * i + 5)
    await h.page.evaluate(() => window.api.dragWindow(false))
    expect(await size()).toEqual(before)
  }
})

test('보관함을 접으면 편집 단축키가 멈추고 다시 펼치면 선택과 필터가 남는다', async () => {
  await h.resize(900, 700)
  await h.open('출근길')
  await h.page.getByLabel('목록 거르기').fill('Paper')
  await h.row('Paper Boats').click()
  const before = await h.bounds()
  await toggle()
  await expect(h.page.locator('.manager')).toBeHidden()
  near((await h.bounds()).width, 420)
  near((await h.bounds()).height, 168)
  await h.shot('compact')
  await h.page.keyboard.press('Delete')
  await h.page.keyboard.press('Escape')
  await expect(h.page.locator('dialog')).toHaveCount(0)
  await toggle()
  await expect(h.page.getByLabel('목록 거르기')).toHaveValue('Paper')
  await expect(h.row('Paper Boats')).toHaveAttribute('aria-selected', 'true')
  for (let i = 0; i < 5; i++) {
    await toggle()
    await toggle()
  }
  const after = await h.bounds()
  near(after.width, before.width)
  near(after.height, before.height)
  near(after.x, before.x)
  near(after.y, before.y)
  await h.open('검색')
  const search = h.page.getByLabel('유튜브 뮤직 검색')
  await search.fill('Night Shift')
  await toggle()
  await toggle()
  await expect(search).toHaveValue('Night Shift')
})

test('한 줄로 접었다가 펼치면 보관함이 돌아오고 두 배 확대는 플레이어에만 적용된다', async () => {
  await h.page.locator('.player .titlebar h1').dblclick()
  await expect(h.page.locator('.manager')).toBeHidden()
  await h.page.getByRole('button', { name: '한 줄 접기' }).click()
  await expect(h.page.locator('.manager')).toBeVisible()
  await h.page.evaluate(() => window.api.setScale(2))
  await expect.poll(async () => (await h.page.locator('.manager').boundingBox())?.y).toBe(336)
  await expect(h.page.locator('.manager')).toHaveCSS('font-size', '13px')
  await h.shot('expanded-double')
  await h.page.evaluate(() => window.api.setScale(1))
  await expect.poll(async () => (await h.page.locator('.manager').boundingBox())?.y).toBe(168)
})

test('최대화에서 접으면 소형 창이 되고 다시 펼치면 최대화로 돌아간다', async () => {
  const maximize = h.page.getByRole('button', { name: '최대화' })
  await maximize.click()
  await expect.poll(maximized).toBe(true)
  await toggle()
  await expect.poll(maximized).toBe(false)
  near((await h.bounds()).height, 168)
  await toggle()
  await expect.poll(maximized).toBe(true)
  await h.close()
  await h.launch(false)
  await expect.poll(maximized).toBe(true)
  await h.page.getByRole('button', { name: '최대화' }).click()
  await expect.poll(maximized).toBe(false)
  near((await h.bounds()).width, 900)
})

test('접힌 채 다시 실행해도 항상 위와 펼쳤을 때의 크기를 기억한다', async () => {
  await h.page.evaluate(() => window.api.setAlwaysOnTop(true))
  await toggle()
  await h.close()
  await h.launch(false)
  await expect(h.page.locator('.manager')).toBeHidden()
  expect(await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop())).toBe(true)
  await h.page.evaluate(() => window.api.setAlwaysOnTop(false))
  await toggle()
  near((await h.bounds()).width, 900)
  near((await h.bounds()).height, 700)
  expect(h.app.windows()).toHaveLength(1)
})

test('곡과 폴더가 많아도 창 안에서 스크롤된다', async () => {
  await h.page.evaluate(async () => {
    const id = await window.api.createPlaylist('긴 목록', [])
    await window.api.addToPlaylist(id, Array.from({ length: 300 }, (_, index) => `s0${(index % 8) + 1}`), true)
    for (let index = 0; index < 40; index += 1) await window.api.createFolder(`폴더 ${index}`)
  })
  await h.open('긴 목록')
  for (const [name, width] of [['long-narrow', 421], ['long-wide', 900]] as const) {
    await h.resize(width, 768)
    await expect(h.page.locator('.row').first()).toBeVisible()
    await h.shot(name)
    const inside = await h.page.evaluate(() => {
      const bottom = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().bottom <= window.innerHeight
      const scrolls = (selector: string) => {
        const element = document.querySelector(selector)!
        return element.scrollHeight > element.clientHeight + 100
      }
      return { foot: bottom('.tracks__foot'), side: bottom('.side'), page: document.documentElement.scrollHeight <= window.innerHeight, table: scrolls('.table'), list: scrolls('.side') }
    })
    expect(inside, name).toEqual({ foot: true, side: true, page: true, table: true, list: true })
  }
  const table = h.page.locator('.table')
  await table.evaluate((element) => { element.scrollTop = 800 })
  await expect.poll(() => table.evaluate((element) => element.scrollTop)).toBe(800)
  await toggle()
  await toggle()
  await expect.poll(() => table.evaluate((element) => element.scrollTop)).toBe(800)
})
