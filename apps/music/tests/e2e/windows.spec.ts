import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'
import { depths, dragLibraryEdge, visibleEdges } from './native'

const h = new Harness()
h.install(false)

/** 커서를 옮기며 제목 표시줄을 끈 것처럼 한다. */
async function drag(page: 'player' | 'library', dx: number, dy: number) {
  const cursor = (x: number, y: number) => h.app.evaluate(({ screen }, point) => { screen.getCursorScreenPoint = () => point }, { x, y })
  await cursor(500, 500)
  await h[page].evaluate(() => window.api.dragWindow(true))
  await cursor(500 + dx, 500 + dy)
  await h[page].waitForTimeout(60)
  await h[page].evaluate(() => window.api.dragWindow(false))
}

test('처음 켜면 보관함이 플레이어와 같은 폭으로 바로 아래에 붙는다', async () => {
  const { player, library } = await h.bounds()
  expect(library.x).toBe(player.x)
  expect(Math.abs(library.width - player.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(library.y - player.y - player.height)).toBeLessThanOrEqual(1)
  await h.shot('default')
})

test('여러 번 옮기고 크기를 바꾸고 다시 켜도 창이 커지거나 떨어지지 않는다', async () => {
  const before = await h.bounds()
  const same = (after: typeof before) => {
    for (const name of ['player', 'library'] as const) {
      expect(Math.abs(after[name].width - before[name].width)).toBeLessThanOrEqual(1)
      expect(Math.abs(after[name].height - before[name].height)).toBeLessThanOrEqual(1)
    }
    expect(after.library.x).toBe(after.player.x)
    expect(Math.abs(after.library.y - after.player.y - after.player.height)).toBeLessThanOrEqual(1)
  }
  for (let count = 0; count < 10; count += 1) await drag('player', 21, count % 2 ? 23 : -23)
  const moved = await h.bounds()
  expect(moved.player.x - before.player.x).toBeGreaterThan(190)
  same(moved)

  for (let count = 0; count < 6; count += 1) {
    const { library } = await h.bounds()
    await h.resizeLibrary(library.width + (count % 2 ? -100 : 100), library.height, 'right')
  }
  same(await h.bounds())

  for (let count = 0; count < 3; count += 1) {
    await h.close()
    await h.launch(false)
  }
  same(await h.bounds())
})

test('변을 끌어 플레이어에 맞춰도 반대쪽 변은 움직이지 않는다', async () => {
  test.skip(process.platform !== 'win32')
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1)
  const right = (rect: { x: number; width: number }) => rect.x + rect.width
  const start = await h.bounds()

  await dragLibraryEdge(h, 'right', [20, 60, 90])
  const wide = (await h.bounds()).library
  near(wide.x, start.library.x)
  near(wide.width, start.library.width + 90)
  // 붙는 거리 안에서 여러 번 흔들어도 플레이어 끝에 가만히 붙어 있어야 한다.
  await dragLibraryEdge(h, 'right', [-40, -78, -82, -86, -88, -90, -92, -95, -99, -90])
  const matched = await h.bounds()
  near(matched.library.x, matched.player.x)
  near(right(matched.library), right(matched.player))
  near(matched.library.height, start.library.height)

  await dragLibraryEdge(h, 'left', [-30, -70])
  near(right((await h.bounds()).library), right(matched.player))
  await dragLibraryEdge(h, 'left', [30, 58, 62, 66, 69, 70, 72, 76, 80, 70])
  const again = await h.bounds()
  near(again.library.x, again.player.x)
  near(right(again.library), right(again.player))
  near(again.library.height, start.library.height)

  // 최소 폭보다 더 줄이려 해도 눈에 보이는 폭이 플레이어와 같다.
  await dragLibraryEdge(h, 'right', [60, 30, -40, -120, -200])
  const { player, library } = await visibleEdges(h)
  expect(player[1] - player[0]).toBeGreaterThan(400)
  near(library[0], player[0])
  near(library[1], player[1])

  // 모서리를 끌면 폭은 붙어 있고 높이는 커서만큼만 바뀐다.
  await dragLibraryEdge(h, 'corner', [2, 4, 3, 5, 4, 6, 5, 7, 6, 8, 7, 9, 8])
  const corner = await h.bounds()
  near(corner.library.x, again.library.x)
  near(corner.library.width, again.library.width)
  near(corner.library.height, start.library.height + 8)
})

test('버튼을 누르면 어디에 있든 플레이어 폭으로 줄어 바로 아래에 붙는다', async () => {
  const place = (x: number, y: number) => h.app.evaluate(({ BrowserWindow }, position) => {
    BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('player.html'))!.setBounds({ ...position, width: 420, height: 168 })
  }, { x, y })
  const fit = () => h.library.getByRole('button', { name: '플레이어 폭에 맞추기' }).click()
  const room = await h.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1)

  await place(room.x + 200, room.y + 40)
  await h.resizeLibrary(1000, 500)
  await drag('library', 60, 70)
  await fit()
  await expect.poll(async () => (await h.bounds()).library.width).toBeLessThan(425)
  const { player, library } = await h.bounds()
  near(library.x, player.x)
  near(library.width, player.width)
  near(library.y, player.y + 168)
  near(library.height, 500)
  await h.shot('fit')

  await h.library.getByRole('button', { name: '최대화' }).click()
  await expect.poll(async () => (await h.bounds()).library.width).toBeGreaterThan(1000)
  await fit()
  await expect.poll(async () => (await h.bounds()).library.width).toBeLessThan(425)
  near((await h.bounds()).library.x, player.x)

  // 아래에 자리가 없으면 위에 붙인다.
  await place(room.x + 200, room.y + room.height - 180)
  await fit()
  await expect.poll(async () => { const now = await h.bounds(); return Math.abs(now.library.y + now.library.height - now.player.y) }).toBeLessThanOrEqual(2)
  await place(room.x + 200, room.y + 40)
  await fit()
})

test('가려진 두 창은 하나를 꺼내면 함께 앞으로 나온다', async () => {
  test.skip(process.platform !== 'win32')
  const pages = ['player.html', 'manager.html', 'about:blank']
  const act = (page: string, action: 'focus' | 'minimize' | 'restore') => h.app.evaluate(({ BrowserWindow }, [name, method]) => {
    BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes(name))![method as 'focus']()
  }, [page, action])
  await h.app.evaluate(async ({ BrowserWindow }) => {
    const cover = new BrowserWindow({ width: 900, height: 700, title: 'cover' })
    await cover.loadURL('about:blank')
  })
  const covered = async () => {
    await act('about:blank', 'focus')
    await expect.poll(async () => { const [player, library, cover] = await depths(h, pages); return cover < player && cover < library }).toBe(true)
  }
  const raised = (front: 'player' | 'library') => expect.poll(async () => {
    const [player, library, cover] = await depths(h, pages)
    return player < cover && library < cover && (front === 'player' ? player < library : library < player)
  }).toBe(true)
  await covered()
  await act('player.html', 'focus')
  await raised('player')
  await covered()
  await act('manager.html', 'focus')
  await raised('library')
  await act('player.html', 'minimize')
  await act('about:blank', 'focus')
  await act('player.html', 'restore')
  await raised('player')
  await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL() === 'about:blank')!.destroy())
})

test('화면보다 크게 저장된 창은 화면 안으로 되돌린다', async () => {
  await h.close()
  const db = new DatabaseSync(join(h.root, 'data/music.sqlite3'))
  const read = () => JSON.parse((db.prepare("SELECT value FROM settings WHERE key = 'windows'").get() as { value: string }).value)
  const saved = read()
  db.prepare("UPDATE settings SET value = ? WHERE key = 'windows'").run(JSON.stringify({ ...saved, player: { x: 300, y: 35 }, library: { x: 300, y: 203, width: 434, height: 4722 }, docked: false }))
  db.close()
  await h.launch(false)
  const { library } = await h.bounds()
  const room = await h.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
  expect(library.y).toBe(203)
  // 플레이어와 조금 어긋나게 저장된 폭도 맞춘다.
  expect(Math.abs(library.width - (await h.bounds()).player.width)).toBeLessThanOrEqual(1)
  expect(library.y + library.height).toBeLessThanOrEqual(room.y + room.height + 1)
})

test('곡과 폴더가 많아도 창 안에서 스크롤된다', async () => {
  await h.library.evaluate(async () => {
    const id = await window.api.createPlaylist('긴 목록', [])
    await window.api.addToPlaylist(id, Array.from({ length: 300 }, (_, index) => `s0${(index % 8) + 1}`), true)
    for (let index = 0; index < 40; index += 1) await window.api.createFolder(`폴더 ${index}`)
  })
  await h.open('긴 목록')
  for (const [name, width] of [['long-narrow', 421], ['long-wide', 900]] as const) {
    await h.resizeLibrary(width, 600)
    await expect(h.library.locator('.row').first()).toBeVisible()
    await h.shot(name)
    const inside = await h.library.evaluate(() => {
      const bottom = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().bottom <= window.innerHeight
      const scrolls = (selector: string) => {
        const element = document.querySelector(selector)!
        return element.scrollHeight > element.clientHeight + 100
      }
      return { foot: bottom('.tracks__foot'), side: bottom('.side'), page: document.documentElement.scrollHeight <= window.innerHeight, table: scrolls('.table'), list: scrolls('.side') }
    })
    expect(inside, name).toEqual({ foot: true, side: true, page: true, table: true, list: true })
  }
})
