import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const h = new Harness()
h.install()

test('재생목록을 두 번 눌러 재생하면 두 창이 같은 상태를 보여준다', async () => {
  await h.open('출근길')
  expect(await h.titles()).toEqual(['새벽 버스', '창가 자리', 'Paper Boats', '여름의 끝', '여름의 끝 (Official Video)', '새벽 버스'])
  await h.row('창가 자리').dblclick()
  await expect.poll(async () => (await h.status()).status).toBe('playing')
  await expect(h.row('창가 자리')).toHaveAttribute('aria-current', 'true')
  await expect(h.player.locator('.player__title')).toContainText('오월의 정원 - 창가 자리')
  await expect.poll(async () => (await h.status()).positionMs).toBeGreaterThan(800)
  await h.shot('playlist')
  await h.shot('player', h.player)

  await h.player.keyboard.press('b')
  await expect(h.row('Paper Boats')).toHaveAttribute('aria-current', 'true')
  await h.player.getByRole('button', { name: '일시정지' }).click()
  await expect.poll(async () => (await h.status()).status).toBe('paused')
  await h.library.locator('.table').focus()
  await h.library.keyboard.press('x')
  await expect.poll(async () => (await h.status()).status).toBe('playing')
})

test('탐색, 음량, 셔플, 반복을 조작한다', async () => {
  const seek = h.player.getByRole('slider', { name: '재생 위치' })
  const box = (await seek.boundingBox())!
  await h.player.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect.poll(async () => (await h.status()).positionMs).toBeGreaterThan(110_000)
  await h.player.getByRole('slider', { name: '음량' }).press('ArrowLeft')
  await expect(h.player.locator('.player__level')).toHaveText('75')
  await h.player.getByRole('button', { name: 'SHUF' }).click()
  await expect(h.player.getByRole('button', { name: 'SHUF' })).toHaveAttribute('aria-pressed', 'true')
  await h.player.getByRole('button', { name: 'SHUF' }).click()
  await h.player.getByRole('button', { name: '반복 안 함' }).click()
  await h.player.getByRole('button', { name: '전체 반복' }).click()
  await h.player.getByRole('button', { name: '한 곡 반복' }).click()
  await expect(h.player.getByRole('button', { name: '반복 안 함' })).toBeVisible()
})

test('통계를 보여주고, 통계로 정렬하고 거른다', async () => {
  // 지난 40일 동안의 재생 기록을 미리 넣는다.
  await h.app.evaluate(async (_electron, path) => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    const db = new DatabaseSync(path)
    const insert = db.prepare(`INSERT OR IGNORE INTO plays (track_id, started_at, listened_ms, counted, skipped, source) VALUES (?, ?, ?, ?, ?, 'app')`)
    const ids = ['s01', 's01', 's03', 's05', 's08', 's03', 's01']
    for (let day = 0; day < 40; day += 1) {
      for (let index = 0; index < (day * 7) % 11; index += 1) {
        const skipped = Number(index === 4)
        insert.run(ids[(day + index) % ids.length], Date.now() - day * 86_400_000 - ((index * 5 + day) % 24) * 3_600_000, skipped ? 4000 : 190_000, 1 - skipped, skipped)
      }
    }
    db.close()
  }, `${h.root.replaceAll('\\', '/')}/data/music.sqlite3`)
  await h.library.reload()
  await h.open('통계')
  await expect(h.library.locator('.rank').first()).toContainText('새벽 버스')
  await h.library.locator('.chart__slot').nth(20).hover()
  await expect(h.library.locator('.tip')).toBeVisible()
  await h.shot('stats')
  await h.library.getByRole('button', { name: '표로 보기' }).click()
  await expect(h.library.getByRole('table')).toBeVisible()

  await h.open('모든 곡')
  await h.library.getByRole('button', { name: '재생(으)로 정렬', exact: true }).click()
  await expect.poll(async () => (await h.titles())[0]).toBe('새벽 버스')
  await h.library.getByRole('button', { name: '조건', exact: true }).click()
  await h.library.getByLabel('값', { exact: true }).fill('60')
  await expect.poll(h.titles).toEqual(['새벽 버스'])
  await h.shot('filter')
})

test('관리 창을 닫아도 재생이 이어지고, 접기와 두 배 크기가 동작한다', async () => {
  const size = () => h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('player.html'))!.getBounds())
  await h.player.getByRole('button', { name: '재생', exact: true }).click()
  await h.library.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(h.player.getByRole('button', { name: '보관함 창' })).toHaveAttribute('aria-pressed', 'false')
  const before = await h.status()
  expect(before.status).toBe('playing')
  await expect.poll(async () => (await h.status()).positionMs).toBeGreaterThan(before.positionMs)
  await h.player.getByRole('button', { name: '접기' }).click()
  // Windows의 최소 창 높이는 화면 배율에 따라 조금 다르다.
  await expect.poll(async () => (await size()).height).toBeLessThan(42)
  await h.shot('shaded', h.player)
  await h.player.getByRole('button', { name: '접기' }).click()
  await h.player.getByRole('button', { name: '메뉴' }).click()
  await h.player.getByRole('menuitemradio', { name: '두 배 크기' }).click()
  await expect.poll(async () => Math.abs((await size()).width - 840)).toBeLessThan(3)
  await h.shot('double', h.player)
  await h.player.getByRole('button', { name: '보관함 창' }).click()
  await expect(h.player.getByRole('button', { name: '보관함 창' })).toHaveAttribute('aria-pressed', 'true')
})

test('보관함 창을 플레이어와 같은 폭으로 맞추고, 좁은 창에서도 쓸 수 있다', async () => {
  const matched = async () => {
    const { player, library } = await h.bounds()
    return Math.abs(player.width - library.width) <= 1
  }
  await h.player.evaluate(() => window.api.setScale(1))
  const { player } = await h.bounds()
  await h.app.evaluate(({ BrowserWindow }, position) => {
    BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('manager.html'))!.setPosition(position.x, position.y)
  }, { x: player.x, y: player.y + 168 })
  await h.resizeLibrary(460, 600)
  expect(await matched()).toBe(false)
  await h.resizeLibrary(429, 600, 'right')
  await expect.poll(matched).toBe(true)

  const overflow = () => h.library.evaluate(() => [...document.querySelectorAll('.manager, .tracks, .tracks__head, .tracks__foot, .table, .stats, .stats__body, .tracks__filter, .modal')]
    .filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => element.className))
  await h.open('출근길')
  await h.row('Paper Boats').click()
  await h.shot('narrow')
  expect(await overflow()).toEqual([])
  await h.library.getByRole('button', { name: '조건', exact: true }).click()
  await h.shot('narrow-filter')
  expect(await overflow()).toEqual([])
  await h.library.getByRole('button', { name: '조건', exact: true }).click()
  await h.open('통계')
  await expect(h.library.locator('.tiles')).toBeVisible()
  await h.shot('narrow-stats')
  expect(await overflow()).toEqual([])
  await h.side('검색').click()
  await h.shot('narrow-search')
  expect(await overflow()).toEqual([])
  await h.open('출근길')
  await h.menu('제거', /^중복 정리/)
  await h.shot('narrow-duplicates')
  expect(await overflow()).toEqual([])
  await h.library.keyboard.press('Escape')

  // 맞춘 폭은 두 배 크기로 바꿔도 이어진다.
  await h.player.evaluate(() => window.api.setScale(2))
  await expect.poll(async () => (await h.bounds()).library.width).toBeGreaterThan(835)
  expect(await matched()).toBe(true)
  await h.player.evaluate(() => window.api.setScale(1))
  await expect.poll(async () => (await h.bounds()).library.width).toBeLessThan(430)
  expect(await matched()).toBe(true)
})

test('재생하는 도중에 여러 번 꺼도 오류가 나지 않는다', async () => {
  for (let count = 0; count < 5; count++) {
    if ((await h.status()).status !== 'playing') await h.player.getByRole('button', { name: '재생', exact: true }).click()
    await expect.poll(async () => (await h.status()).status).toBe('playing')
    await h.close()
    await h.launch()
  }
  await h.player.getByRole('button', { name: '재생', exact: true }).click()
  await expect.poll(async () => (await h.status()).status).toBe('playing')
})

test('다시 켜도 대기열, 음량, 창 상태가 남는다', async () => {
  const { queue, title, status } = await h.status()
  expect(status).toBe('playing')
  await h.close()
  await h.launch()
  expect(await h.status()).toMatchObject({ status: 'stopped', queue, title })
  await expect(h.player.locator('.player__level')).toHaveText('75')
})
